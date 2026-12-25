import { isSessionNotFoundError } from "@opencode/client"
import { shellQuote } from "@/features/agentic/preview-backup"
import { revokeObservabilityGrant } from "@/features/observability/server/grants"
import { PrognosticRun, type PrognosticResources } from "@/lib/db/models/Prognostic"
import { loggerFor } from "@/lib/logger"
import { errorForLog } from "./log"

/**
 * Recursos temporários de uma análise no host: concessão, MCP, sessão e pasta. Cada um é gravado na análise assim que tem
 * nome, então o que sobrar de uma queda ainda é encontrado e removido.
 */

const log = loggerFor({ feature: "prognostic-agent" })
const TIMEOUT_MS = 15_000
/** Dono da sessão no host: é por aqui que uma sessão sem id gravado é encontrada. */
export const sessionMetadata = (runId: string) => ({ app: "opex", kind: "prognostic-agent", runId })
/** Pasta vazia da análise, relativa à home do host. */
export const HOST_ROOT = "opex-prognostico"

export const emptyResources = (): PrognosticResources => ({ grantId: null, mcpName: null, sessionId: null, sessionRequestedAt: null, sessionServer: null, directory: null })

/** Remove o que ainda existe e esquece só o que saiu: o resto fica para a próxima limpeza. */
export async function releaseResources(runId: string, resources: PrognosticResources): Promise<boolean> {
    const { grantId, mcpName, sessionId, sessionRequestedAt, sessionServer, directory } = resources
    const pending: Partial<Record<keyof PrognosticResources, () => Promise<void>>> = {}
    // A concessão vem primeiro: sem ela o MCP já não responde a ninguém.
    if (grantId) {
        pending.grantId = async () => {
            await revokeObservabilityGrant(grantId, `prognostic:${runId}`)
        }
    }
    if (mcpName || sessionId || sessionRequestedAt) {
        const { getOpencodeClient } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client")
        const signal = () => ({ signal: AbortSignal.timeout(TIMEOUT_MS) })
        const removeSession = async (id: string) => {
            const client = await getOpencodeClient()
            await client.session.interrupt({ sessionID: id }, signal()).catch(() => undefined)
            await client.session.remove({ sessionID: id }, signal()).catch((error: unknown) => {
                if (!isSessionNotFoundError(error)) throw error
            })
        }
        if (sessionId) pending.sessionId = () => removeSession(sessionId)
        if (sessionRequestedAt && directory) {
            pending.sessionRequestedAt = async () => {
                const client = await getOpencodeClient()
                // O processo é lido antes da lista: se ele já mudou, a lista mostra tudo o que o anterior gravou.
                const { pid, hostname } = await client.server.info(signal())
                const server = `${hostname ?? ""}#${pid}`
                // A pasta é só desta análise; a metadata confirma o dono antes de remover.
                const { data } = await client.session.list({ directory, limit: 50 }, signal())
                const own = data.filter(({ metadata }) => metadata?.kind === sessionMetadata(runId).kind && metadata.runId === runId)
                for (const { id } of own) await removeSession(id)
                if (own.length > 0 || (sessionServer && sessionServer !== server)) return
                // Lista vazia não prova nada: o mesmo processo ainda pode terminar a criação, por mais tempo que passe.
                if (!sessionServer) await PrognosticRun.updateOne({ _id: runId }, { $set: { "resources.sessionServer": server } })
                throw new Error("sessão ainda não localizada")
            }
        }
        if (mcpName) {
            pending.mcpName = async () => {
                const client = await getOpencodeClient()
                const location = directory ? { location: { directory } } : {}
                const { data } = await client.mcp.list(location, signal())
                if (data.some(({ name }) => name === mcpName)) await client.mcp.remove({ server: mcpName, ...location }, signal())
            }
        }
    }
    if (directory && new RegExp(`/${HOST_ROOT}/[a-f0-9]{24}$`).test(directory)) {
        pending.directory = async () => {
            const { openHost, runOrFail } = await import("@/features/opencode-resources/server/host")
            // `rmdir` só apaga pasta vazia, que é como ela deve estar.
            await runOrFail(await openHost(), `test ! -d ${shellQuote(directory)} || rmdir ${shellQuote(directory)}`, "Não foi possível remover a pasta da análise")
        }
    }
    let clean = true
    // A pasta por último: a remoção do MCP ainda depende dela.
    for (const key of ["grantId", "sessionId", "sessionRequestedAt", "mcpName", "directory"] as const) {
        const remove = pending[key]
        if (!remove || (key === "directory" && !clean)) continue
        try {
            await remove()
            await PrognosticRun.updateOne({ _id: runId }, { $set: { [`resources.${key}`]: null, ...(key === "sessionRequestedAt" ? { "resources.sessionServer": null } : {}) } })
        } catch (error) {
            clean = false
            log.warn({ ...errorForLog(error), runId, resource: key }, "[prognostic] recurso temporário não removido; a limpeza tenta de novo")
        }
    }
    return clean
}
