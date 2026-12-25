import { dbConnect } from "@/lib/db"
import { PrognosticRun, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { loggerFor } from "@/lib/logger"
import { ACTIVE_STATUSES, HEARTBEAT_STALE_MS } from "../constants"
import { applyOutcome } from "./outcome"
import { releaseResources } from "./resources"
import { finishRun, publishRun } from "./store"
import { errorForLog } from "./log"

/** Trata o que uma queda do servidor deixou para trás: análises paradas, efeitos não aplicados e recursos temporários. */

const log = loggerFor({ feature: "prognostic-agent" })
const BATCH = 20

/** Efeitos e limpeza de uma análise já encerrada. Uma falha fica para a próxima passada da rotina. */
export async function settleRun(id: string): Promise<void> {
    const run = await PrognosticRun.findById(id).lean<IPrognosticRun | null>()
    if (!run) return
    try {
        if (!run.applied) await applyOutcome(run)
    } catch (error) {
        log.error({ ...errorForLog(error), runId: id }, "[prognostic] falha ao aplicar o resultado; a limpeza tenta de novo")
    }
    await releaseResources(id, run.resources)
    await publishRun(run)
}

/** Encerra as análises sem batimento. Também roda no disparo e nas leituras: na prévia a rotina não existe. */
export async function interruptStale(now = new Date()): Promise<number> {
    const stale = await PrognosticRun.find({ status: { $in: [...ACTIVE_STATUSES] }, heartbeatAt: { $lt: new Date(now.getTime() - HEARTBEAT_STALE_MS) } })
        .limit(BATCH)
        .lean<IPrognosticRun[]>()
    let count = 0
    for (const run of stale) {
        const finished = await finishRun(run, { status: "interrupted", message: "O servidor parou durante a análise. Tente de novo.", staleOnly: true }, now)
        if (!finished) continue
        count++
        void settleRun(String(run._id)).catch((error: unknown) => log.error({ ...errorForLog(error), runId: String(run._id) }, "[prognostic] falha ao limpar a análise interrompida"))
    }
    return count
}

export async function runPrognosticSweep(now = new Date()): Promise<string> {
    await dbConnect()
    const interrupted = await interruptStale(now)
    // Um minuto de folga: quem acabou de encerrar ainda está fazendo a própria limpeza.
    const pending = await PrognosticRun.find({
        finishedAt: { $lt: new Date(now.getTime() - 60_000) },
        $or: [{ applied: false }, ...["grantId", "mcpName", "sessionId", "sessionRequestedAt", "directory"].map((key) => ({ [`resources.${key}`]: { $type: "string" } }))],
    })
        .select({ _id: 1 })
        // Uma sessão que nunca aparece no host pode ficar pendente por dias: quem espera há mais tempo passa na frente.
        .sort({ sweptAt: 1, finishedAt: 1 })
        .limit(BATCH)
        .lean<{ _id: unknown }[]>()
    for (const id of pending.map(({ _id }) => String(_id))) {
        await PrognosticRun.updateOne({ _id: id }, { $set: { sweptAt: now } })
        await settleRun(id)
    }
    return `${interrupted} análise(s) interrompida(s), ${pending.length} limpeza(s) refeita(s)`
}
