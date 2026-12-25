import type { OpencodeClient } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client"
import { shellQuote } from "@/features/agentic/preview-backup"
import { issueObservabilityGrant } from "@/features/observability/server/grants"
import { runAgentTurn, type TurnResult } from "@/lib/ai/opencode-run"
import { previewBaseUrl } from "@/lib/instance"
import { loggerFor } from "@/lib/logger"
import { DAY_MS, PROGNOSTIC_AGENT_NAME, PROGNOSTIC_MCP_PATH, PROGNOSTIC_MCP_PREFIX, PROGNOSTIC_ORIGIN } from "../../constants"
import { limitReached } from "../../logic/budget"
import { hostToolName, isOwnTool, PERMISSION_REJECT_MESSAGE, samePermissions, sessionPermissions } from "../../permission-policy"
import { errorForLog } from "../log"
import { HOST_ROOT, sessionMetadata } from "../resources"
import { toolNames } from "../tools"
import { StopError, type EngineInput, type EngineSession } from "./types"

/**
 * Motor OpenCode no host. A sessão abre numa pasta vazia, nega tudo e só enxerga o MCP desta análise. O isolamento é conferido
 * na sessão criada antes da primeira mensagem e vigiado durante o turno: qualquer diferença encerra a análise.
 */

const log = loggerFor({ feature: "prognostic-agent" })
const INSTRUCTIONS_KEY = "opex-prognostico"
const CONNECT_TIMEOUT_MS = 30_000
const CONNECT_POLL_MS = 500
const TOOL_TIMEOUT_MS = 120_000
const REQUEST_TIMEOUT_MS = 30_000

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Motivo curto: o texto do host ou do provedor pode repetir credencial ou conteúdo da análise. */
function hostFailure(error: unknown): string {
    const { errorKind, status } = errorForLog(error)
    return `OpenCode no host indisponível (${status ? `HTTP ${status}` : errorKind}). Confira o serviço em Integrações › OpenCode e tente de novo.`
}

function turnFailure({ limited, failure }: Pick<TurnResult, "limited" | "failure">): string {
    if (limited) return "O provedor do modelo chegou ao limite de uso no OpenCode. Espere a renovação ou escolha outro modelo."
    if (failure === "model") return "O modelo encerrou a análise com erro no OpenCode. Tente de novo ou escolha outro modelo."
    return "O OpenCode encerrou a análise antes do fim. Tente de novo."
}

async function createDirectory(runId: string): Promise<string> {
    const { openHost, runOrFail } = await import("@/features/opencode-resources/server/host")
    const host = await openHost()
    const directory = `${host.home.replace(/\/+$/, "")}/${HOST_ROOT}/${runId}`
    await runOrFail(host, `mkdir -p ${shellQuote(directory)} && test -z "$(ls -A ${shellQuote(directory)})"`, "Não foi possível criar a pasta vazia da análise no host do OpenCode")
    return directory
}

async function waitConnected(client: OpencodeClient, server: string, directory: string, signal: AbortSignal): Promise<void> {
    const deadline = Date.now() + CONNECT_TIMEOUT_MS
    for (;;) {
        signal.throwIfAborted()
        const status = (await client.mcp.list({ location: { directory } }, { signal })).data.find(({ name }) => name === server)?.status
        if (status?.status === "connected") return
        if (status && status.status !== "pending") throw new StopError("engine", "O OpenCode não conseguiu se conectar ao Opex para ler as medições. Confira a URL pública do Opex em Integrações › Engramind › Conexão.")
        if (Date.now() >= deadline) throw new StopError("engine", "O OpenCode demorou demais para se conectar às leituras da análise.")
        await wait(CONNECT_POLL_MS)
    }
}

async function prepareSession(input: EngineInput, client: OpencodeClient) {
    const { runId, context, config, signal, saveResources } = input
    const { opexPublicBaseUrl } = await import("@/features/ai/server/self-memory/mcp")
    const base = previewBaseUrl() ?? (await opexPublicBaseUrl())
    if (!base) throw new StopError("engine", "Configure a URL pública do Opex em Integrações › Engramind › Conexão para usar o OpenCode no host.")

    const directory = await createDirectory(runId)
    await saveResources({ directory })
    signal.throwIfAborted()

    const { projects, environments, from, to } = context.scope
    const grant = await issueObservabilityGrant({ projects: [...projects], environments: [...environments], from: new Date(from).toISOString(), to: new Date(to).toISOString(), ttlMinutes: Math.min(DAY_MS / 60_000, config.settings.limits.maxMinutes + 5), issuedBy: `prognostic:${runId}` })
    const server = `${PROGNOSTIC_MCP_PREFIX}${runId}`
    await saveResources({ grantId: grant.id, mcpName: server })
    signal.throwIfAborted()
    await client.mcp.add(
        {
            server,
            location: { directory },
            // Sem o Code Mode, cada leitura é uma ferramenta própria: é o nome dela que a permissão libera.
            config: { type: "remote", url: `${base}${PROGNOSTIC_MCP_PATH}/${runId}`, headers: { Authorization: `Bearer ${grant.token}` }, oauth: false, codemode: false, timeout: { execution: TOOL_TIMEOUT_MS } },
        },
        { signal },
    )
    await waitConnected(client, server, directory, signal)

    const permissions = sessionPermissions(server, toolNames(context.readCode))
    // O pedido fica gravado antes: se a resposta se perder, a limpeza encontra a sessão pela pasta e pela metadata.
    await saveResources({ sessionRequestedAt: new Date().toISOString() })
    signal.throwIfAborted()
    const { id: sessionId } = await client.session.create({ title: `${PROGNOSTIC_AGENT_NAME} · ${input.code}`.slice(0, 120), location: { directory }, metadata: sessionMetadata(runId), permissions }, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    await saveResources({ sessionId, sessionRequestedAt: null })
    signal.throwIfAborted()
    const created = await client.session.get({ sessionID: sessionId }, { signal })
    if (!samePermissions(permissions, created.permissions) || created.location.directory !== directory) throw new StopError("isolation", "O OpenCode não confirmou o isolamento da sessão. Nenhuma mensagem foi enviada; use o motor Opex.")
    await client.session.instructions.entry.put({ sessionID: sessionId, key: INSTRUCTIONS_KEY, value: input.instructions((tool) => hostToolName(server, tool)) }, { signal })
    return { server, sessionId }
}

export async function openOpencodeEngine(input: EngineInput): Promise<EngineSession> {
    const { runId, context, config, signal, spent, stop } = input
    const { limits } = config.settings
    // O disparo já recusa; a conferência aqui protege uma configuração gravada antes.
    if (limits.maxCostUsd !== null) throw new StopError("limit", "O OpenCode no host não permite garantir um teto em dólares.")
    let client: OpencodeClient
    let session: Awaited<ReturnType<typeof prepareSession>>
    try {
        const { getOpencodeClient } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client")
        client = await getOpencodeClient()
        session = await prepareSession(input, client)
    } catch (error) {
        signal.throwIfAborted()
        if (error instanceof StopError) throw error
        log.warn({ ...errorForLog(error), runId }, "[prognostic] falha ao preparar a sessão no host")
        throw new StopError("engine", hostFailure(error))
    }
    const { server, sessionId } = session
    const names = toolNames(context.readCode)

    return {
        ask: async (text) => {
            const room = limitReached(spent, limits)
            if (room) throw new StopError("limit", room)
            const turn = new AbortController()
            const halt = (reason: StopError) => {
                if (!turn.signal.aborted) turn.abort(reason)
            }
            await input.beginCall()
            const result = await runAgentTurn(
                client,
                {
                    id: `prognostic:${runId}`,
                    sessionId,
                    stage: "prognostic",
                    title: PROGNOSTIC_AGENT_NAME,
                    agent: { agent: null, model: config.model, variant: config.variant },
                    text,
                    timeoutMs: limits.maxMinutes * 60_000,
                    signal: AbortSignal.any([signal, turn.signal]),
                    consumption: { origin: PROGNOSTIC_ORIGIN, subject: runId },
                },
                {
                    publish: (event) => {
                        if (event.type !== "tool" || isOwnTool(event.name, server, names)) return
                        halt(new StopError("isolation", `A sessão tentou usar uma ferramenta de fora da análise (${event.name}). A análise foi interrompida.`))
                    },
                    onPermission: async ({ id }) => {
                        await client.permission.reply({ sessionID: sessionId, requestID: id, decision: "reject", message: PERMISSION_REJECT_MESSAGE }).catch(() => undefined)
                    },
                    onForm: async ({ id }) => {
                        await client.session.form.cancel({ sessionID: sessionId, formID: id }).catch(() => undefined)
                    },
                    onStep: async ({ costUsd, tokens }) => {
                        const cachedTokens = tokens.cacheRead ?? 0
                        const inputTokens = tokens.input + cachedTokens + (tokens.cacheWrite ?? 0)
                        await input.onUsage({ inputTokens, outputTokens: tokens.output, cachedTokens, reasoningTokens: tokens.reasoning, totalTokens: inputTokens + tokens.output + tokens.reasoning, reportedUsd: costUsd })
                        const reached = limitReached(spent, limits)
                        // Se este foi o último passo, o turno termina com sucesso e o relatório ainda vale.
                        if (reached) halt(new StopError("limit", reached))
                    },
                },
            )
            // Só um turno que terminou por conta própria informou todos os passos.
            if (result.outcome === "succeeded") await input.endCall()
            signal.throwIfAborted()
            const reason = turn.signal.reason as StopError | undefined
            if (reason?.kind === "isolation") {
                stop(reason)
                throw reason
            }
            if (result.outcome === "succeeded") return result.text
            throw reason ?? new StopError("engine", turnFailure(result))
        },
        // Sessão, MCP, concessão e pasta saem por `releaseResources`, que também cobre uma queda do servidor.
        close: async () => undefined,
    }
}
