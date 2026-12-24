import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { defineTool, type OpexToolContext, type OpexToolDef } from "./define"
import { ENGRAMIND_OPERATIONS, type EngramindOperation } from "@/features/engramind/operations"
import { TOKEN_REVEAL_TTL_MS } from "@/features/engramind/constants"
import { importInputSchema } from "@/features/engramind/schemas/import"
import { envUpdateSchema } from "@/features/engramind/schemas/env"
import { applyAiSourceToolSchema, resendAiKeySchema } from "@/features/engramind/schemas/ai-source"
import type { IssuedToken } from "@/features/engramind/types"

/**
 * Ferramentas do Agente Opex do dono para o Engramind (só no catálogo do dono; nada no portal). Uma por
 * operação do catálogo `features/engramind/operations.ts`, mais importação, variáveis de ambiente e
 * bootstrap — todas chamam os serviços do Opex (`features/engramind/server/*`), nunca o HTTP do app.
 * Destrutivas (confirmação): excluir canal, memória, app e agente; arquivar canal e memória; revogar
 * token. O token emitido não vai ao modelo: o card mostra "Ver token" (uso único, 10 min).
 */

const runner = () => import("@/features/engramind/server/operations-runner")
const hostEnv = () => import("@/features/engramind/server/host-env")
const bootstrap = () => import("@/features/engramind/server/bootstrap")
const connection = () => import("@/features/engramind/server/connection")
const reveals = () => import("@/features/opex-agent/server/secret-reveals")
const aiSource = () => import("@/features/engramind/server/ai-source")

type AnyTool = OpexToolDef<unknown>
const tool = <I>(def: Omit<OpexToolDef<I>, "group">) => defineTool<I>({ ...def, group: "engramind" }) as unknown as AnyTool

/** Token emitido: o modelo recebe só o prefixo; o segredo fica para o botão "Ver token". */
async function issueToken(input: unknown, actorId: string, operationId: "issue_token" | "rotate_token" = "issue_token"): Promise<unknown> {
    const issued = (await (await runner()).runEngramindOperation(operationId, input, actorId)) as IssuedToken & { savedOwn?: boolean }
    const { token } = issued
    const view = { id: token.id, prefix: token.prefix, kind: token.kind, scopes: token.scopes, app: token.app?.slug ?? null, agent: token.agent?.slug ?? null, label: token.label, expiresAt: token.expires_at }
    if (issued.savedOwn) return { token: view, note: "Token do próprio Opex rotacionado: o novo segredo já foi gravado na integração (o antigo deixou de autenticar)." }
    if (!issued.secret) return { token: view, note: "Emissão repetida: o Engramind não devolve o segredo de novo. Revogue e emita outro se ele se perdeu." }
    let resultAction: Awaited<ReturnType<Awaited<ReturnType<typeof reveals>>["createSecretReveal"]>>
    try {
        resultAction = await (await reveals()).createSecretReveal(issued.secret, { title: `Token ${token.prefix}`, label: "Ver token", ttlMs: TOKEN_REVEAL_TTL_MS })
    } catch (error) {
        // Sem o cofre, o segredo se perderia e o token ficaria ativo e inalcançável: revoga na hora.
        const { engramindLog } = await import("@/features/engramind/server/shared")
        engramindLog.warn({ err: error, tokenId: token.id }, "[engramind] cofre do Ver token falhou; revogando o token recém-emitido")
        try {
            await (await runner()).runEngramindOperation("revoke_token", { token: token.id }, actorId)
        } catch (revokeError) {
            engramindLog.error({ err: revokeError, tokenId: token.id }, "[engramind] não foi possível revogar o token órfão")
            throw new DomainError(502, `O token ${token.prefix} foi emitido, mas o Opex não conseguiu guardar o segredo nem revogá-lo. Revogue ${token.prefix} em Integrações › Engramind › Identidades e emita outro.`, "ENGRAMIND_TOKEN_ORPHAN")
        }
        throw new DomainError(502, `Não foi possível guardar o segredo do token para o botão "Ver token"; o token ${token.prefix} foi revogado. Peça para emitir de novo.`, "ENGRAMIND_TOKEN_REVEAL_FAILED")
    }
    return { token: view, note: "O segredo NÃO está aqui: o dono vê pelo botão \"Ver token\" do card, uma única vez, nos próximos 10 minutos.", resultAction }
}

/**
 * Agente do Opex dono da chamada (`app/agente`): o Agente Maddox (`scope.agent === "maddox"`, sessão dele pelo
 * MCP) é `opex/maddox`; o chat do Agente Opex, `opex/opex`. Chamada por **token de sistema** (`origin`
 * `api-token`: outro sistema ou o dono pelo MCP) não é um agente do Opex (`null`). O consumo ao vivo da rede
 * vem do webhook `memory.consumed` do Engramind (OPE-116): só leituras com o token do agente animam a rede,
 * por isso as dicas e a busca do Agente Opex e do Maddox usam o token do agente (`agentRead`).
 */
export function searchConsumer(context: Pick<OpexToolContext, "origin" | "scope">): "opex/opex" | "opex/maddox" | null {
    if (context.origin?.kind === "api-token") return null
    return context.scope?.agent === "maddox" ? "opex/maddox" : "opex/opex"
}

/**
 * Leituras pelo próprio agente: o Agente Opex e o Maddox do dono pedem as dicas (OPE-117, decisão do dono) e a
 * busca (OPE-116) com o token do agente (`opex/opex`, `opex/maddox`), como os outros agentes. Nas dicas, o
 * Engramind exclui o que já está em texto completo no contexto desse token. Na busca, o `memory.consumed`
 * chega com o agente e a rede pulsa como antes da OPE-116. Sem token do agente, ou por token de sistema,
 * segue pelo admin.
 */
async function agentRead(operationId: "get_hints" | "search_memories", input: unknown, context: OpexToolContext): Promise<unknown | undefined> {
    const agent = searchConsumer(context)
    if (!agent) return undefined
    const { agentTokenFor } = await import("@/features/engramind/server/memory-network")
    const token = await agentTokenFor(agent === "opex/maddox" ? "maddox" : "opex")
    if (!token) return undefined
    const { engramindCall, engramindTarget } = await import("@/features/engramind/server/client")
    const { baseUrl } = await engramindTarget()
    const operation = ENGRAMIND_OPERATIONS.find((item) => item.id === operationId)!
    return engramindCall("POST", operation.request(operation.input.parse(input)), { target: { baseUrl, token } })
}

/** Aviso ao modelo quando a busca rodou só no alcance do agente (os canais que ele assina). */
export const AGENT_REACH_NOTICE =
    "Busca restrita aos canais que este agente assina. Para procurar em outros canais da rede, liste-os (list_engramind_channels) e informe-os em `channels`."

/**
 * Busca pelo agente sem perder o alcance do gestor: o token do agente só enxerga os canais que ele assina, e a
 * resposta diz isso ao modelo (`reach: "agent"` + `notice`). Caem na busca do admin, que alcança a rede
 * inteira (sem pulso, porque o `memory.consumed` vem sem agente): canal pedido fora do alcance (`403`), token
 * do agente recusado (`AUTH_INVALID`: revogado, rotacionado ou vencido; log `warn`) e busca sem canais e sem
 * resultado. Os outros erros sobem.
 */
async function agentSearch(input: unknown, context: OpexToolContext): Promise<unknown | undefined> {
    try {
        const result = (await agentRead("search_memories", input, context)) as { results?: unknown[] } | undefined
        if (result === undefined) return undefined
        const explicit = Array.isArray((input as { channels?: unknown } | null)?.channels) && ((input as { channels: unknown[] }).channels.length > 0)
        if (!explicit && Array.isArray(result?.results) && result.results.length === 0) return undefined
        return explicit ? result : { ...result, reach: "agent", notice: AGENT_REACH_NOTICE }
    } catch (error) {
        if (!(error instanceof DomainError)) throw error
        if (error.status === 403) return undefined
        if (error.code === "ENGRAMIND_AUTH_INVALID") {
            const { engramindLog } = await import("@/features/engramind/server/shared")
            engramindLog.warn({ agent: searchConsumer(context), operation: "search_memories" }, "token do agente recusado na busca; seguindo pelo admin")
            return undefined
        }
        throw error
    }
}

async function runOperation(operation: EngramindOperation, input: unknown, context: OpexToolContext): Promise<unknown> {
    if (operation.id === "get_hints") {
        const own = await agentRead("get_hints", input, context)
        if (own !== undefined) return own
    }
    if (operation.id === "search_memories") {
        const own = await agentSearch(input, context)
        if (own !== undefined) return own
    }
    return (await runner()).runEngramindOperation(operation.id, input, context.actorId)
}

function operationTool(operation: EngramindOperation): AnyTool {
    return tool<unknown>({
        name: operation.tool,
        label: operation.label,
        description: operation.description,
        risk: operation.risk,
        input: operation.input,
        ...(operation.summarize ? { summarize: operation.summarize } : {}),
        ...(operation.redact ? { redact: operation.redact } : {}),
        execute: (input, context) => (operation.id === "issue_token" || operation.id === "rotate_token" ? issueToken(input, context.actorId, operation.id) : runOperation(operation, input, context)),
    })
}

const envToolInput = envUpdateSchema
export const engramindTools: readonly AnyTool[] = [
    ...ENGRAMIND_OPERATIONS.map(operationTool),
    tool({
        name: "get_engramind_connection",
        label: "Conexão com o Engramind",
        description: "Estado da integração Engramind: URL base, URL pública do Opex, Ambiente vinculado, token (app, escopos, se ainda é o de bootstrap) e o webhook. Sem segredos.",
        risk: "read",
        input: z.object({}),
        execute: async () => (await connection()).getConnection(),
    }),
    tool({
        name: "get_engramind_ai_source",
        label: "IA do Opex no Engramind",
        description: "Mostra, para o Redator e o embedding, se a configuração em uso vem do Opex (provedor, modelo, reservas, temperatura, dimensão), o estado do modelo local de embedding ou foi mudada no Engramind, e o estado da cópia da chave. Sem segredos.",
        risk: "read",
        input: z.object({}),
        execute: async () => (await aiSource()).getOpexAiSourceState(),
    }),
    tool({
        name: "apply_engramind_ai_source",
        label: "Usar a IA do Opex no Engramind",
        description: "Aplica no Redator (gemini, anthropic, openai, deepseek, opencode-go ou command-code; modelo, raciocínio opcional em variant, até 5 reservas e temperatura de 0 a 2 — null usa o padrão do modelo e é obrigatório nos que recusam temperature) ou no embedding (local, gemini, openai ou off; modelo e dimensão) um provedor configurado no Opex. A URL vem do provedor; a chave é lida no servidor e copiada ao Engramind (nunca passa por aqui). Trocar o embedding reindexa.",
        risk: "write",
        confirmByDefault: true,
        input: applyAiSourceToolSchema,
        execute: async (input, context) => (await aiSource()).applyOpexAiSource(input, context.actorId),
    }),
    tool({
        name: "resend_engramind_ai_key",
        label: "Reenviar a chave do Opex ao Engramind",
        description: "Reenvia ao Engramind só a chave do provedor do Opex usado pelo Redator ou pelo embedding (quando a cópia falhou).",
        risk: "write",
        input: resendAiKeySchema,
        execute: async (input, context) => (await aiSource()).resendOpexAiKey(input, context.actorId),
    }),
    tool({
        name: "run_engramind_bootstrap",
        label: "Repetir a configuração automática do Engramind",
        description: "Troca o token de bootstrap pelo token próprio do app opex (e só depois revoga o de bootstrap) e registra o webhook do Opex. Seguro para repetir.",
        risk: "write",
        input: z.object({}),
        execute: async (_input, context) => ({ steps: await (await bootstrap()).runBootstrap(context.actorId) }),
    }),
    tool({
        name: "import_engramind_memories",
        label: "Importar memórias no Engramind",
        description: "Importa um lote de memórias num canal ativo (até limits.max_batch). A chave de idempotência sai do canal e do conteúdo: repetir o mesmo lote não duplica. Devolve as criadas e as duplicadas (existing_id).",
        risk: "write",
        input: importInputSchema,
        redact: (input) => ({ channel: input.channel, memories: `${input.memories.length} memória(s)` }),
        execute: async (input, context) => (await runner()).importEngramindMemories(input, context.actorId),
    }),
    tool({
        name: "get_engramind_env",
        label: "Variáveis de ambiente do Engramind",
        description: "Lê o .env do Engramind no host (pelo OpenCode): as editáveis com o valor, as sensíveis só como configurada/não, o hash para gravar e se há alterações pendentes de aplicação.",
        risk: "read",
        input: z.object({}),
        execute: async () => (await hostEnv()).readEngramindEnv(),
    }),
    tool({
        name: "update_engramind_env",
        label: "Gravar variáveis de ambiente do Engramind",
        description: "Grava no .env do Engramind só as chaves alteradas (hash de get_engramind_env; recusa se o arquivo mudou). Não reinicia: depois use apply_engramind_env. litestreamSecret grava a senha do Litestream (vazio mantém).",
        risk: "write",
        input: envToolInput,
        redact: (input) => ({ ...input, litestreamSecret: input.litestreamSecret ? "[segredo omitido]" : undefined }),
        execute: async (input, context) => (await hostEnv()).updateEngramindEnv(input, context.actorId),
    }),
    tool({
        name: "apply_engramind_env",
        label: "Aplicar e reiniciar o Engramind",
        description: "Recria o serviço api do Engramind com o .env gravado (fica fora do ar por um instante) e confere /health/ready. Roda em segundo plano; o resultado aparece em get_engramind_env (apply).",
        risk: "write",
        input: z.object({}),
        execute: async (_input, context) => (await hostEnv()).applyEngramindEnv(context.actorId),
    }),
]
