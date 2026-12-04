import { z } from "zod"
import { MURAL_LAYOUT_HISTORY, MURAL_LAYOUT_LIMITS, MURAL_LAYOUT_PAGE_CHARS, MURAL_READ_MAX_CHARS } from "@/features/routine-agents/murals/limits"
import { muralAgentIdsSchema, muralDescriptionSchema, muralNameSchema, muralOpsSchema } from "@/features/routine-agents/murals/schemas"
import type { MuralActor } from "@/features/routine-agents/server/murals/service"
import { dataRead, layoutRead, muralToolSummary } from "@/features/routine-agents/server/murals/tool-shared"
import { contextSessionId, defineTool, type OpexTool, type OpexToolContext } from "./define"

/**
 * Murais dos agentes rotineiros pelo dono (OPE-256), no Agente Opex e no Maddox (MCP `opex_app`). Chamam o MESMO serviço
 * da tela (`server/murals/service.ts`), com a mesma validação, auditoria e tempo real; o autor é o dono "pelo Agente
 * Opex", "pelo Maddox" ou "por um token". Fora dos agentes rotineiros (`ROUTINE_FORBIDDEN_TOOL_GROUPS`): o rotineiro
 * usa as ferramentas internas dele (`list_murals`…), por isso os nomes aqui levam o prefixo `routine_`.
 *
 * Confirmação (D10): excluir é `destructive`; voltar uma revisão é `confirmByDefault` (como na tela); escrever o layout e
 * mudar o acesso são `write` sem confirmação por padrão — o histórico permite voltar o layout e o acesso é reversível.
 */

const objectId = z.string().trim().regex(/^[a-f0-9]{24}$/, "Id inválido")
const mural = objectId.describe("Id do mural (de list_routine_murals)")
const revisaoEsperada = z.number().int().min(0).optional().describe("Revisão lida antes; diferente da atual → conflito (sem ela, as operações são reaplicadas sobre o estado atual)")
const service = () => import("@/features/routine-agents/server/murals/service")

/** Quem chamou: token de sistema, Maddox ou Agente Opex (pela sessão). */
export async function muralOwnerActor(ctx: OpexToolContext): Promise<MuralActor & { kind: "owner" }> {
    const base = { kind: "owner" as const, userId: ctx.actorId, sessionId: contextSessionId(ctx) }
    if (ctx.origin?.kind === "api-token") return { ...base, via: "token", tokenName: ctx.origin.nome }
    const sessionId = contextSessionId(ctx)
    if (!sessionId) return { ...base, via: "opex" }
    const { OpexSession } = await import("@/lib/db/models/Opex")
    const session = await OpexSession.findById(sessionId)
        .select({ agent: 1 })
        .lean<{ agent?: string } | null>()
        .catch(() => null)
    return { ...base, via: session?.agent === "maddox" ? "maddox" : "opex" }
}

export const routineMuralOwnerTools: OpexTool[] = [
    defineTool({
        name: "list_routine_murals",
        group: "routine-murals",
        label: "Murais dos rotineiros",
        risk: "read",
        description: "Lista os murais dos agentes rotineiros (de um agente, na ordem das abas dele, ou todos): id, nome, descrição, revisão, tamanhos, se o layout está vazio e os agentes com acesso. Cada mural é uma aba em cada agente com acesso.",
        input: z.object({ agenteId: objectId.optional().describe("Só os murais deste agente rotineiro") }),
        execute: async (input) => {
            const svc = await service()
            const murals = input.agenteId ? await svc.listMurals(input.agenteId) : await svc.listAllMurals()
            return { murais: murals.map((item) => muralToolSummary(item)) }
        },
    }),
    defineTool({
        name: "read_routine_mural",
        group: "routine-murals",
        label: "Ler mural",
        risk: "read",
        description: `Lê um mural: nome, descrição, agentes com acesso, quem criou e alterou por último, e o layout (HTML, CSS e JS) em páginas de ${MURAL_LAYOUT_PAGE_CHARS.toLocaleString("pt-BR")} caracteres por parte. Sem \`parte\`, traz o começo de cada uma; siga \`proximoInicio\`.`,
        input: z.object({ mural, parte: z.enum(["html", "css", "js"]).optional(), inicio: z.number().int().min(0).optional() }),
        execute: async (input) => {
            const svc = await service()
            const [summary, layout] = await Promise.all([svc.getMuralSummary(null, input.mural), svc.getMuralLayout(null, input.mural)])
            return {
                ...muralToolSummary(summary),
                criadoPor: summary.createdBy,
                ultimaAlteracao: summary.lastChange,
                ...layoutRead(layout.layout, layout.revision, layout.layoutRevision, input),
            }
        },
    }),
    defineTool({
        name: "read_routine_mural_data",
        group: "routine-murals",
        label: "Ler dados do mural",
        risk: "read",
        description: `Lê os dados de um mural, inteiros ou num caminho (JSON Pointer, com [campo=valor] para achar um item de lista pelo campo). Acima de ${MURAL_READ_MAX_CHARS.toLocaleString("pt-BR")} caracteres volta só o resumo da estrutura: leia por caminho.`,
        input: z.object({ mural, caminho: z.string().max(1_000).optional().describe('Ex.: "/colunas/[id=enviada]/cards"') }),
        execute: async (input) => {
            const { data, revision } = await (await service()).getMuralData(null, input.mural)
            return dataRead(data, revision, input.caminho)
        },
    }),
    defineTool({
        name: "create_routine_mural",
        group: "routine-murals",
        label: "Criar mural",
        risk: "write",
        description:
            "Cria um mural (uma aba em cada agente com acesso) para um ou mais agentes rotineiros, com dados (JSON livre) e, opcionalmente, o layout (HTML, CSS e JS puros, no contrato do layout dos murais). Sem layout, o mural fica vazio e o agente o escreve na próxima execução. O nome é único em cada agente. Todos os agentes com acesso escrevem no mural.",
        input: z.object({
            agentes: muralAgentIdsSchema.describe("Ids dos agentes rotineiros com acesso (ao menos um)"),
            nome: muralNameSchema,
            descricao: muralDescriptionSchema.optional().describe("Para que serve o mural (vai no catálogo das instruções dos agentes)"),
            dados: z.unknown().optional().describe("Dados iniciais (JSON). Padrão: {}"),
            html: z.string().max(MURAL_LAYOUT_LIMITS.html).optional(),
            css: z.string().max(MURAL_LAYOUT_LIMITS.css).optional(),
            js: z.string().max(MURAL_LAYOUT_LIMITS.js).optional(),
        }),
        summarize: (input) => `Criar o mural "${input.nome}" para ${input.agentes.length === 1 ? "1 agente" : `${input.agentes.length} agentes`}`,
        execute: async (input, ctx) => {
            const { agentes, ...rest } = input
            const created = await (await service()).createMuralAsOwner(await muralOwnerActor(ctx), { ...rest, agentIds: agentes })
            return { ...muralToolSummary(created), instrucao: created.layoutEmpty ? "O mural está vazio: escreva o layout com write_routine_mural_layout ou deixe o agente escrever na próxima execução." : "O dono já vê o mural nas abas dos agentes." }
        },
    }),
    defineTool({
        name: "update_routine_mural",
        group: "routine-murals",
        label: "Editar mural",
        risk: "write",
        description:
            "Altera o nome, a descrição ou os agentes com acesso de um mural. `agentes` é a lista COMPLETA (substitui a atual): quem sai perde a aba e o mural sai do catálogo dele a partir da próxima execução (o mural não é excluído); quem entra ganha a aba ao vivo. Qualquer agente pode ser retirado, inclusive o criador, mas o mural mantém ao menos um.",
        input: z.object({ mural, nome: muralNameSchema.optional(), descricao: muralDescriptionSchema.optional(), agentes: muralAgentIdsSchema.optional().describe("Lista completa dos agentes com acesso"), revisaoEsperada }),
        summarize: (input) => `Editar o mural ${input.mural}${input.agentes ? ` (acesso: ${input.agentes.length === 1 ? "1 agente" : `${input.agentes.length} agentes`})` : ""}`,
        execute: async (input, ctx) => {
            const updated = await (await service()).updateMuralAccess(await muralOwnerActor(ctx), input.mural, { nome: input.nome, descricao: input.descricao, agentIds: input.agentes }, input.revisaoEsperada)
            return muralToolSummary(updated)
        },
    }),
    defineTool({
        name: "update_routine_mural_data",
        group: "routine-murals",
        label: "Alterar dados do mural",
        risk: "write",
        description:
            'Altera os dados de um mural por operações JSON Patch (add, remove, replace, move, copy, test), aplicadas juntas (se uma falhar, nada é gravado). No caminho, "-" acrescenta no fim de uma lista e [campo=valor] acha o item pelo campo. Gravações simultâneas dos agentes não se perdem. O dono vê a mudança ao vivo.',
        input: z.object({ mural, operacoes: muralOpsSchema, revisaoEsperada }),
        summarize: (input) => `Alterar os dados do mural ${input.mural} (${input.operacoes.length} ${input.operacoes.length === 1 ? "operação" : "operações"})`,
        execute: async (input, ctx) => {
            const result = await (await service()).updateMuralData(await muralOwnerActor(ctx), input.mural, input.operacoes as never, input.revisaoEsperada)
            return { revisao: result.revision, aplicadas: result.applied }
        },
    }),
    defineTool({
        name: "write_routine_mural_layout",
        group: "routine-murals",
        label: "Escrever layout do mural",
        risk: "write",
        description: `Escreve o layout do mural (HTML, CSS e JS puros; as partes omitidas ficam como estão). O JS tem a sintaxe conferida antes de gravar. As abas recarregam com a versão nova. As ${MURAL_LAYOUT_HISTORY} últimas versões ficam no histórico (restore_routine_mural_revision volta a uma delas).`,
        input: z.object({
            mural,
            html: z.string().max(MURAL_LAYOUT_LIMITS.html).optional(),
            css: z.string().max(MURAL_LAYOUT_LIMITS.css).optional(),
            js: z.string().max(MURAL_LAYOUT_LIMITS.js).optional(),
            revisaoEsperada,
        }),
        summarize: (input) => `Escrever o layout do mural ${input.mural}`,
        execute: async (input, ctx) => {
            const result = await (await service()).writeMuralLayout(await muralOwnerActor(ctx), input.mural, { html: input.html, css: input.css, js: input.js }, input.revisaoEsperada)
            return { revisao: result.revision, tamanhos: { html: result.layout.html.length, css: result.layout.css.length, js: result.layout.js.length }, instrucao: "Erros de execução do layout aparecem em read_routine_mural_errors depois que o dono abrir a aba." }
        },
    }),
    defineTool({
        name: "edit_routine_mural_layout",
        group: "routine-murals",
        label: "Editar layout do mural",
        risk: "write",
        description: "Troca um trecho EXATO de uma parte do layout (html, css ou js) por outro, sem reescrever o resto. O trecho precisa ser único (ou use todas: true).",
        input: z.object({
            mural,
            parte: z.enum(["html", "css", "js"]),
            procurar: z.string().min(1).max(MURAL_LAYOUT_LIMITS.html),
            substituir: z.string().max(MURAL_LAYOUT_LIMITS.html),
            todas: z.boolean().optional(),
        }),
        summarize: (input) => `Editar o ${input.parte.toUpperCase()} do layout do mural ${input.mural}`,
        execute: async (input, ctx) => {
            const { mural: muralId, ...edit } = input
            const result = await (await service()).editMuralLayout(await muralOwnerActor(ctx), muralId, edit)
            return { revisao: result.revision, trocas: result.replaced }
        },
    }),
    defineTool({
        name: "read_routine_mural_errors",
        group: "routine-murals",
        label: "Ler erros do mural",
        risk: "read",
        description: "Lê os erros de JavaScript que o layout atual do mural deu na tela do dono (mensagem, linha, pilha, quantas vezes).",
        input: z.object({ mural, limite: z.number().int().min(1).max(50).optional() }),
        execute: async (input) => (await service()).readMuralErrors(null, input.mural, input.limite ?? 20),
    }),
    defineTool({
        name: "list_routine_mural_revisions",
        group: "routine-murals",
        label: "Histórico do layout do mural",
        risk: "read",
        description: `Lista as ${MURAL_LAYOUT_HISTORY} últimas versões do layout de um mural (número, autor, data, tamanhos, qual é a atual e de qual versão foi restaurada), sem o conteúdo.`,
        input: z.object({ mural }),
        execute: async (input) => ({ revisoes: await (await service()).listMuralRevisions(null, input.mural) }),
    }),
    defineTool({
        name: "restore_routine_mural_revision",
        group: "routine-murals",
        label: "Voltar layout do mural",
        risk: "write",
        // Paridade com a tela, que pede confirmação: troca o layout que todos os agentes e o dono veem.
        confirmByDefault: true,
        description: "Volta o layout de um mural ao de uma versão do histórico, gravado como uma versão NOVA (nada é apagado: dá para voltar de novo). Os dados não mudam.",
        input: z.object({ mural, revisao: z.number().int().min(1).describe("Número da versão (de list_routine_mural_revisions)") }),
        summarize: (input) => `Voltar o layout do mural ${input.mural} à versão ${input.revisao}`,
        execute: async (input, ctx) => {
            const result = await (await service()).restoreMuralRevision(await muralOwnerActor(ctx), input.mural, input.revisao)
            return { revisao: result.revision, restauradaDe: input.revisao }
        },
    }),
    defineTool({
        name: "delete_routine_mural",
        group: "routine-murals",
        label: "Excluir mural",
        risk: "destructive",
        description: "Exclui um mural de TODOS os agentes com acesso: as abas somem, e os dados, os erros e o histórico do layout são apagados. Para tirar o mural de um agente só, use update_routine_mural com a lista de agentes.",
        input: z.object({ mural }),
        summarize: (input) => `Excluir o mural ${input.mural} (as abas somem de todos os agentes com acesso; dados e histórico são apagados)`,
        execute: async (input, ctx) => {
            const result = await (await service()).deleteMural(await muralOwnerActor(ctx), input.mural)
            return { excluido: result.id, nome: result.name, agentesQuePerderam: result.agentIds.length }
        },
    }),
]
