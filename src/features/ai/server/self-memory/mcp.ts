import { timingSafeEqual } from "node:crypto"
import { deriveSubkey } from "@/lib/crypto/secretBox"
import { getOpencodeClient, type OpencodeClient } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client"
import { getIntegrationConfig } from "@/lib/integrations/runtime"
import { getLocalUser } from "@/lib/local-user"
import { loggerFor } from "@/lib/logger"
import { JSON_RPC_ERRORS, MCP_UNAUTHORIZED_CODE, OPENCODE_SESSION_META, handleMcpBody, mcpTextResult, type McpCallResult } from "@/features/maddox-agent/mcp-protocol"
import { toolErrorMessage } from "@/features/opex-agent/server/tools/define"
import { compactToolOutput } from "@/features/opex-agent/server/tool-display"
import { AI_AGENT_IDS, MEMORY_CONSUMER_DEFS } from "../../agents"
import { SELF_MEMORY_TOOL_NAMES, isSelfMemoryReadTool, selfMemoryToolConfirms, type SelfMemoryToolName } from "../../self-memory"
import { selfMemoryEnabled } from "./settings"
import type { RemoteMcpRegistration } from "../opencode-mcp"
import { selfMemoryTools, type SelfMemoryContext } from "./tools"

/**
 * MCP "Memória própria" (OPE-104) para os agentes que rodam no OpenCode: Agente Maddox, agente
 * desenvolvedor (mesas e forks) e Agente Adversário. Um servidor só (`opex_memorias`), registrado por
 * diretório; o agente e o turno saem da sessão do OpenCode que chamou (`_meta["ai.opencode/sessionID"]`,
 * subindo até a sessão-mãe quando quem chama é um subagente): uma sessão desconhecida é recusada. A
 * autorização é o segredo derivado da chave das integrações (nada do Engramind passa pelo OpenCode).
 */

const log = loggerFor({ module: "ai", feature: "self-memory-mcp" })

export const AGENT_MEMORY_MCP_SERVER = "opex_memorias"
export const AGENT_MEMORY_MCP_PATH = "/api/agent-memory/mcp"
/** Prefixo dos nomes das ferramentas vistas pelo modelo no OpenCode. */
export const AGENT_MEMORY_MCP_TOOL_PREFIX = `${AGENT_MEMORY_MCP_SERVER}_`
const MAX_PARENT_DEPTH = 3

export function agentMemoryMcpSecret(): string | null {
    return deriveSubkey("agent-memory-mcp:v1")?.toString("base64url") ?? null
}

export function isAgentMemoryMcpAuthorized(authorization: string | null): boolean {
    const secret = agentMemoryMcpSecret()
    const received = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : ""
    if (!secret || !received) return false
    const a = Buffer.from(received)
    const b = Buffer.from(secret)
    return a.length === b.length && timingSafeEqual(a, b)
}

class SessionRefusal extends Error {}

/** Ajustes de confirmação e ferramentas desligadas pelo dono (Integrações › Agente Opex › Ferramentas). */
export async function selfMemoryToolPolicy(): Promise<{ overrides: Record<string, boolean>; disabled: Set<string> }> {
    const { loadOpexSettings } = await import("@/features/opex-agent/server/settings")
    const { settings } = await loadOpexSettings()
    return { overrides: settings.confirmationOverrides, disabled: new Set(settings.disabledTools) }
}

const isSelfMemoryTool = (name: string): name is SelfMemoryToolName => (SELF_MEMORY_TOOL_NAMES as readonly string[]).includes(name)

/**
 * Regras da sessão do Maddox para as ferramentas de memória própria: desligada → `deny`; pede confirmação →
 * `ask` (Confirmar/Cancelar no chat); demais → `allow`.
 */
/**
 * Regras da sessão do OpenCode para as ferramentas do MCP. Com o aprendizado desligado (`write: false`), as
 * de gravação viram `deny`: o catálogo do MCP é único por diretório (não muda por sessão), e assim o Maddox
 * nem as chama nem pede ao dono a confirmação de algo que o servidor recusaria.
 */
export function selfMemorySessionPermissions(policy: { overrides: Readonly<Record<string, boolean>>; disabled: ReadonlySet<string> }, options: { write?: boolean } = {}): { action: string; resource: string; effect: "allow" | "deny" | "ask" }[] {
    const write = options.write !== false
    return [
        { action: `${AGENT_MEMORY_MCP_TOOL_PREFIX}*`, resource: "*", effect: "allow" },
        ...SELF_MEMORY_TOOL_NAMES.map((name) => ({
            action: `${AGENT_MEMORY_MCP_TOOL_PREFIX}${name}`,
            resource: "*",
            effect: policy.disabled.has(name) || (!write && !isSelfMemoryReadTool(name)) ? ("deny" as const) : selfMemoryToolConfirms(name, policy.overrides) ? ("ask" as const) : ("allow" as const),
        })),
    ]
}

type Resolver = (opencodeSessionId: string) => Promise<Omit<SelfMemoryContext, "onChange"> & { notify?: SelfMemoryContext["onChange"] } | null>

/** Sessão do OpenCode → agente e turno. Ordem: mesa, fork, revisão do Adversário, diagrama do Arquiteto, Agente Maddox. */
const resolvers: Resolver[] = [
    async (id) => {
        const { AgenticWorkbench } = await import("@/lib/db/models/Agentic")
        const doc = await AgenticWorkbench.findOne({ sessionId: id }).select({ _id: 1, centralId: 1, taskCode: 1, turnStartedAt: 1 }).lean()
        if (!doc) return null
        const workbenchId = String(doc._id)
        return {
            consumer: "desenvolvedor",
            turn: { kind: "central", centralId: doc.centralId },
            label: `${MEMORY_CONSUMER_DEFS.desenvolvedor.label} · ${doc.taskCode}`,
            turnKey: `wb:${workbenchId}:${doc.turnStartedAt ? new Date(doc.turnStartedAt).getTime() : 0}`,
            actorId: getLocalUser().id,
            auditContext: { mesa: workbenchId, tarefa: doc.taskCode },
            notify: (message, memories) => void import("@/features/agentic/server/hub").then(({ publishWorkbenchEvent }) => publishWorkbenchEvent(workbenchId, { type: "notice", level: "info", message, memories })),
        }
    },
    async (id) => {
        const { AgenticFork } = await import("@/lib/db/models/Agentic")
        const doc = await AgenticFork.findOne({ sessionId: id }).select({ _id: 1, centralId: 1, taskCode: 1, workbenchId: 1, number: 1, updatedAt: 1 }).lean<{ _id: unknown; centralId: string; taskCode: string; workbenchId: string; number: number }>()
        if (!doc) return null
        const forkId = String(doc._id)
        return {
            consumer: "desenvolvedor",
            turn: { kind: "central", centralId: doc.centralId },
            label: `${MEMORY_CONSUMER_DEFS.desenvolvedor.label} · ${doc.taskCode} (fork ${doc.number})`,
            turnKey: `fork:${forkId}:${Math.floor(Date.now() / 600_000)}`,
            actorId: getLocalUser().id,
            auditContext: { mesa: doc.workbenchId, fork: forkId, tarefa: doc.taskCode },
            notify: (message, memories) => void import("@/features/agentic/server/hub").then(({ publishWorkbenchEvent }) => publishWorkbenchEvent(forkId, { type: "notice", level: "info", message, memories })),
        }
    },
    async (id) => {
        const { AdversarialReview } = await import("@/features/adversarial-agent/server/models")
        const doc = await AdversarialReview.findOne({ sessionId: id }).lean<{ _id: unknown; workbenchId: string; taskCode?: string; round?: number }>()
        if (!doc) return null
        const reviewId = String(doc._id)
        return {
            consumer: "adversario",
            turn: { kind: "review" },
            label: `${MEMORY_CONSUMER_DEFS.adversario.label}${doc.taskCode ? ` · ${doc.taskCode}` : ""}`,
            turnKey: `adv:${reviewId}`,
            actorId: getLocalUser().id,
            auditContext: { mesa: doc.workbenchId, revisao: reviewId, ...(doc.taskCode ? { tarefa: doc.taskCode } : {}) },
            notify: (message, memories) => void import("@/features/agentic/server/hub").then(({ publishWorkbenchEvent }) => publishWorkbenchEvent(doc.workbenchId, { type: "notice", level: "info", message, memories })),
        }
    },
    async (id) => {
        const { ArchitectDiagram } = await import("@/features/architect-agent/server/models")
        const doc = await ArchitectDiagram.findOne({ sessionId: id }).lean<{ _id: unknown; workbenchId: string; taskCode?: string; version?: number }>()
        if (!doc) return null
        const diagramId = String(doc._id)
        return {
            consumer: "arquiteto",
            turn: { kind: "review" },
            label: `${MEMORY_CONSUMER_DEFS.arquiteto.label}${doc.taskCode ? ` · ${doc.taskCode}` : ""}`,
            turnKey: `arch:${diagramId}`,
            actorId: getLocalUser().id,
            auditContext: { mesa: doc.workbenchId, arquitetura: diagramId, ...(doc.taskCode ? { tarefa: doc.taskCode } : {}) },
        }
    },
    async (id) => {
        const { OpexSession } = await import("@/lib/db/models/Opex")
        const session = await OpexSession.findOne({ opencodeSessionId: id, agent: "maddox" }).lean()
        if (!session) return null
        const { actorIdOf, sessionScopeOf } = await import("@/features/opex-agent/server/scope")
        const { liveMessageOf } = await import("@/features/opex-agent/server/hub")
        const scope = await sessionScopeOf(session)
        const sessionId = String(session._id)
        return {
            consumer: "maddox",
            turn: scope.kind === "client" ? { kind: "client", clientId: String(scope.actor.client._id) } : { kind: "owner" },
            label: scope.kind === "client" ? `${MEMORY_CONSUMER_DEFS.maddox.label} · ${scope.actor.client.name}` : MEMORY_CONSUMER_DEFS.maddox.label,
            // O id do turno, e não a posição: uma mensagem enviada durante a execução avança `nextSeq` no meio dele (OPE-280).
            turnKey: `maddox:${sessionId}:${liveMessageOf(sessionId)?.id ?? session.nextSeq ?? 0}`,
            actorId: actorIdOf(scope),
            auditContext: { sessao: sessionId },
        }
    },
]

/** Contexto da chamada a partir da sessão do OpenCode (ou da sessão-mãe). */
export async function selfMemoryContextOfSession(opencodeSessionId: string): Promise<SelfMemoryContext | null> {
    const { dbConnect } = await import("@/lib/db")
    await dbConnect()
    let current: string | null = opencodeSessionId
    for (let depth = 0; current && depth <= MAX_PARENT_DEPTH; depth++) {
        for (const resolve of resolvers) {
            const found = await resolve(current)
            if (found) {
                const { notify, ...context } = found
                return { ...context, ...(notify ? { onChange: notify } : {}) }
            }
        }
        const client = await getOpencodeClient()
        const info: { parentID?: string | null } | null = await client.session.get({ sessionID: current }).catch(() => null)
        current = info?.parentID ?? null
    }
    return null
}

/** Descritores do `tools/list` (todas as listas; a validação real é por turno, no `tools/call`). */
function listingTools() {
    return selfMemoryTools({ consumer: "desenvolvedor", turn: { kind: "owner" }, label: "", turnKey: "listing", actorId: "" }, [...AI_AGENT_IDS])
}

/** Recusa da gravação do desenvolvedor quando o Agente Mentor aprende na central (OPE-165). */
export const MENTOR_WRITES_REFUSAL = "Nesta central quem grava as memórias é o Agente Mentor, ao concluir a mesa: use só as ferramentas de leitura (get_hints, get_memory, search_memories)."

export async function callSelfMemoryTool(name: string, args: Record<string, unknown>, meta: Record<string, unknown>): Promise<McpCallResult> {
    const startedAt = Date.now()
    try {
        const sessionId = typeof meta[OPENCODE_SESSION_META] === "string" ? (meta[OPENCODE_SESSION_META] as string) : null
        if (!sessionId) throw new SessionRefusal("Chamada sem a sessão do OpenCode: as memórias só atendem um agente do Opex.")
        const context = await selfMemoryContextOfSession(sessionId)
        if (!context) throw new SessionRefusal("Esta sessão do OpenCode não é de um agente do Opex (mesa, fork, revisão do Adversário ou Agente Maddox).")
        // Leitura (faixa de títulos) vale sempre que o agente recebe contexto; gravar exige o aprendizado autônomo.
        const write = isSelfMemoryReadTool(name) ? true : await selfMemoryEnabled(context.consumer)
        if (!write) throw new SessionRefusal(`O aprendizado autônomo do ${MEMORY_CONSUMER_DEFS[context.consumer].label} está desligado: só as ferramentas de leitura (get_hints, get_memory, search_memories) atendem.`)
        // OPE-165: com o Agente Mentor aprendendo na conclusão da mesa, o desenvolvedor da central só lê.
        if (!isSelfMemoryReadTool(name) && context.consumer === "desenvolvedor" && context.turn.kind === "central" && context.turn.centralId) {
            const { developerReadOnly } = await import("@/features/agentic/server/developer-memories")
            if (await developerReadOnly(context.turn.centralId)) throw new SessionRefusal(MENTOR_WRITES_REFUSAL)
        }
        const tool = selfMemoryTools(context).find((item) => item.name === name)
        if (!tool || !isSelfMemoryTool(name)) return mcpTextResult(`Ferramenta desconhecida: ${name}`, true)
        const policy = await selfMemoryToolPolicy()
        if (policy.disabled.has(name)) throw new SessionRefusal(`A ferramenta ${name} está desligada pelo dono.`)
        // Mesas e revisões não têm chat para Confirmar/Cancelar: com a confirmação ligada, a ação é recusada.
        // (No Maddox, a sessão do OpenCode já pediu a confirmação antes de chegar aqui.)
        if (context.consumer !== "maddox" && selfMemoryToolConfirms(name, policy.overrides)) {
            throw new SessionRefusal(`${name} pede a confirmação do dono e aqui não há chat para confirmar: edite a memória com update_my_memory em vez de inativar/excluir. O dono pode liberar em Integrações › Agentes › Agente Opex › Ferramentas.`)
        }
        const output = await tool.execute(tool.input.parse(args), { sessionId: "", actorId: context.actorId })
        log.info({ tool: name, consumer: context.consumer, durationMs: Date.now() - startedAt, ok: true }, "[ai] memória própria do agente")
        return mcpTextResult(compactToolOutput(output))
    } catch (error) {
        const message = error instanceof SessionRefusal ? error.message : toolErrorMessage(error)
        log.info({ tool: name, durationMs: Date.now() - startedAt, ok: false, err: message }, "[ai] memória própria do agente falhou")
        return mcpTextResult(message, true)
    }
}

const rpcError = (status: number, code: number, message: string) => Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status })

/** POST do transporte MCP (sem estado): autentica pelo segredo derivado e responde JSON. */
export async function handleAgentMemoryMcpRequest(req: Request): Promise<Response> {
    if (!isAgentMemoryMcpAuthorized(req.headers.get("authorization"))) {
        log.warn("[ai] chamada ao MCP de memórias sem autorização")
        return rpcError(401, MCP_UNAUTHORIZED_CODE, "Não autorizado")
    }
    let body: unknown
    try {
        body = await req.json()
    } catch {
        return rpcError(400, JSON_RPC_ERRORS.parse, "JSON inválido")
    }
    const { toolDescriptor } = await import("@/features/maddox-agent/server/mcp-catalog")
    const result = await handleMcpBody(body, {
        listTools: () => listingTools().map(toolDescriptor),
        callTool: (name, args, meta) => callSelfMemoryTool(name, args, meta),
    })
    if (result === null) return new Response(null, { status: 202 })
    return Response.json(result)
}

/** URL que o OpenCode alcança: a pública do Opex da integração Engramind (ou a do MCP do Maddox). */
export async function opexPublicBaseUrl(): Promise<string | null> {
    return mcpBaseUrl()
}

async function mcpBaseUrl(): Promise<string | null> {
    const config = await getIntegrationConfig("engramind").catch(() => null)
    if (config?.opexPublicUrl) return config.opexPublicUrl.replace(/\/+$/, "")
    const { loadMaddoxSettings } = await import("@/features/maddox-agent/server/settings")
    return (await loadMaddoxSettings().catch(() => null))?.settings.mcpBaseUrl ?? null
}

export { isMissingDirectoryError } from "../opencode-mcp"
export type { RemoteMcpRegistration as AgentMemoryMcpRegistration } from "../opencode-mcp"

/**
 * Registra o MCP de memórias no OpenCode para os diretórios da sessão (uma vez por processo e
 * diretório; regras em `ensureRemoteMcp`). `ok: false` quando falta configuração ou nenhum diretório foi
 * registrado. Nunca lança.
 */
export async function ensureAgentMemoryMcp(client: OpencodeClient, directories: readonly (string | null | undefined)[]): Promise<RemoteMcpRegistration> {
    try {
        const base = await mcpBaseUrl()
        if (!base) return { ok: false, error: "configure a URL pública do Opex (integração Engramind › Conexão)", skipped: [] }
        const secret = agentMemoryMcpSecret()
        if (!secret) return { ok: false, error: "defina INTEGRATIONS_ENCRYPTION_KEY", skipped: [] }
        const { ensureRemoteMcp } = await import("../opencode-mcp")
        return await ensureRemoteMcp(client, { server: AGENT_MEMORY_MCP_SERVER, url: `${base}${AGENT_MEMORY_MCP_PATH}`, secret, label: "MCP de memórias" }, directories)
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.warn({ err: message }, "[ai] não foi possível registrar o MCP de memórias no OpenCode")
        return { ok: false, error: message, skipped: [] }
    }
}
