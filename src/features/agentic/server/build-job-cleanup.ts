import { dbConnect } from "@/lib/db"
import { AgenticWorkbench } from "@/lib/db/models/Agentic"
import { logger } from "@/lib/logger"
import { releasePreviewBuild } from "./preview-build"

/**
 * Limpeza dos jobs de build da prévia no host. O job entra em `pendingBuildJobs` na mesma gravação que registra o fim do
 * build e só sai depois de o host confirmar que o apagou: reinício ou host fora do ar deixam a pendência para a rotina
 * `agentic-queue-pump`. Apagar é idempotente, por id explícito, e não toca no build nem na etapa da mesa.
 */

/** Folga antes de a rotina assumir: até lá, a leitura da versão da prévia (10 s) ainda pode precisar do job. */
export const BUILD_JOB_GRACE_MS = 60_000

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Apaga o job no host e, só com a confirmação, tira a pendência. Nunca lança. */
export async function releaseBuildJob(workbenchId: string, jobId: string): Promise<boolean> {
    try {
        if (!(await releasePreviewBuild(jobId))) throw new Error("o host não confirmou")
        await AgenticWorkbench.updateOne({ _id: workbenchId }, { $unset: { [`pendingBuildJobs.${jobId}`]: 1 } })
        return true
    } catch (error) {
        logger.warn({ workbenchId, jobId, err: errorText(error) }, "[agentic-build-job] Limpeza não confirmada; ficou pendente")
        return false
    }
}

async function releaseFrom(filter: Record<string, unknown>, graceMs: number, limit: number): Promise<number> {
    const docs = await AgenticWorkbench.find({ ...filter, pendingBuildJobs: { $exists: true, $nin: [{}] } })
        .select({ _id: 1, pendingBuildJobs: 1 })
        .lean()
    const due = docs
        .flatMap((doc) => Object.entries(doc.pendingBuildJobs ?? {}).map(([jobId, at]) => ({ workbenchId: String(doc._id), jobId, at: new Date(at).getTime() })))
        .filter((job) => job.at <= Date.now() - graceMs)
        .slice(0, limit)
    // Em paralelo: com o host fora do ar, a espera é a de uma tentativa só.
    const released = await Promise.all(due.map((job) => releaseBuildJob(job.workbenchId, job.jobId)))
    return released.filter(Boolean).length
}

/** Antes de apagar as mesas do filtro: depois, ninguém mais conhece os jobs delas. Melhor esforço, nunca lança. */
export async function releaseBuildJobsOf(filter: { _id: unknown } | { centralId: string }): Promise<void> {
    await releaseFrom(filter, 0, Number.POSITIVE_INFINITY).catch((error: unknown) => logger.warn({ err: errorText(error) }, "[agentic-build-job] Falha ao limpar os jobs antes da exclusão"))
}

/** Retoma as limpezas pendentes (rotina `agentic-queue-pump`). Nunca lança; devolve quantos jobs foram apagados. */
export async function processPendingBuildJobs(limit = 5): Promise<number> {
    try {
        await dbConnect()
        return await releaseFrom({}, BUILD_JOB_GRACE_MS, limit)
    } catch (error) {
        logger.warn({ err: errorText(error) }, "[agentic-build-job] Falha ao retomar as limpezas pendentes")
        return 0
    }
}
