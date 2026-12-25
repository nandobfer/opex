import { dbConnect } from "@/lib/db"
import { AgenticBuildJob, AgenticWorkbench } from "@/lib/db/models/Agentic"
import { logger } from "@/lib/logger"
import { releasePreviewBuild } from "./preview-build"

/**
 * Limpeza dos jobs de build da prévia no host. Cada job encerrado tem um registro próprio (`agentic_build_jobs`), que só
 * sai depois de o host confirmar que apagou a pasta: reinício, host fora do ar e exclusão da mesa ou da central não perdem
 * a pendência, retomada pela rotina `agentic-queue-pump`. Apagar é idempotente e não toca no build nem na etapa da mesa.
 */

/** Folga antes de a rotina assumir: até lá, a leitura da versão da prévia (10 s) ainda pode precisar do job. */
export const BUILD_JOB_GRACE_MS = 60_000
/** Espera depois de uma tentativa: o job vai para o fim da fila, e um que sempre falha não segura os outros. */
export const BUILD_JOB_RETRY_MS = 10 * 60_000

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Registra o job a limpar. Chamado ANTES de a mesa deixar de apontar para ele; repetir só renova a folga. */
export async function holdBuildJob(workbenchId: string, jobId: string): Promise<void> {
    await AgenticBuildJob.updateOne({ _id: jobId }, { $set: { workbenchId, nextAttemptAt: new Date(Date.now() + BUILD_JOB_GRACE_MS) } }, { upsert: true })
}

/** Apaga o job no host e, só com a confirmação, o registro dele. Nunca lança. */
export async function releaseBuildJob(workbenchId: string, jobId: string): Promise<boolean> {
    try {
        // Antes da tentativa: vale também se ela falhar ou o app cair no meio.
        await AgenticBuildJob.updateOne({ _id: jobId }, { $set: { nextAttemptAt: new Date(Date.now() + BUILD_JOB_RETRY_MS) } })
        // O app caiu entre o registro e a gravação do fim do build: a retomada da mesa ainda precisa do resultado no host.
        if (await AgenticWorkbench.exists({ _id: workbenchId, "previewBuild.job": jobId })) return false
        if (!(await releasePreviewBuild(jobId))) throw new Error("o host não confirmou")
        await AgenticBuildJob.deleteOne({ _id: jobId })
        return true
    } catch (error) {
        logger.warn({ jobId, err: errorText(error) }, "[agentic-build-job] Limpeza não confirmada; ficou pendente")
        return false
    }
}

/** Retoma as limpezas vencidas, da mais antiga para a mais nova (rotina `agentic-queue-pump`). Nunca lança; devolve quantos jobs foram apagados. */
export async function processPendingBuildJobs(limit = 5): Promise<number> {
    try {
        await dbConnect()
        const due = await AgenticBuildJob.find({ nextAttemptAt: { $lte: new Date(Date.now()) } })
            .sort({ nextAttemptAt: 1 })
            .limit(limit)
            .lean()
        // Em paralelo: com o host fora do ar, a espera é a de uma tentativa só.
        const released = await Promise.all(due.map((job) => releaseBuildJob(job.workbenchId, job._id)))
        return released.filter(Boolean).length
    } catch (error) {
        logger.warn({ err: errorText(error) }, "[agentic-build-job] Falha ao retomar as limpezas pendentes")
        return 0
    }
}
