import { commitRevisionCommand, parseRevision, revisionCommand } from "@/features/delivery-guide/server/revision"
import { withTimeout } from "@/features/architect-agent/server/generate"
import { jobScript } from "@/features/local-docker/detached-commands"
import type { HostRunner } from "@/features/local-docker/server/shell"
import { loggerFor } from "@/lib/logger"

/**
 * Versão do código que a prévia no ar executa (guia da entrega, OPE-285), lida DEPOIS de o build passar, fora do job dele e em
 * segundo plano: não segura o comando nem a mesa, não gasta o prazo nem muda o resultado. Só sai com prova; sem ela, a prévia fica sem versão.
 */

const READ_TIMEOUT_MS = 10_000

/**
 * O que prova o código construído: `jobId`, o build local que passou (nada no worktree pode ter mudado desde o início do job, e
 * então o que o Docker leu é o que está lá); `sha`, o commit que o script do GitHub Action confirmou ter publicado (`null` = ilegível).
 */
export type BuiltFrom = { jobId: string } | { sha: string | null }

export async function readBuiltVersion(code: { worktree: string; baseRef: string }, from: BuiltFrom, signal?: AbortSignal, runner?: HostRunner): Promise<string | null> {
    const command = "jobId" in from ? revisionCommand(code.worktree, code.baseRef, { unchangedSince: jobScript(from.jobId) }) : from.sha ? commitRevisionCommand(code.worktree, code.baseRef, from.sha) : null
    if (!command) return null
    const limit = AbortSignal.any([AbortSignal.timeout(READ_TIMEOUT_MS), ...(signal ? [signal] : [])])
    try {
        const run = runner ?? (await import("@/features/local-docker/server/shell")).runOnHost
        const result = await withTimeout(run(command, READ_TIMEOUT_MS, { quiet: true, signal: limit }), "A leitura da versão da prévia", limit)
        return result.exitCode === 0 ? (parseRevision(result.output)?.fingerprint ?? null) : null
    } catch (error) {
        loggerFor({ module: "agentic" }).warn({ err: error instanceof Error ? error.message : String(error) }, "[prévia] versão do código não identificada")
        return null
    }
}
