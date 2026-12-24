import type { EpicExecutionMode, IEpicHoldEvent } from "@/lib/db/models/Epic"
import { EpicExecutionMetric, EpicHoldBatch, type EpicMetricKey } from "@/lib/db/models/EpicExecution"
import { isPreviewInstance } from "@/lib/instance"
import { logger } from "@/lib/logger"
import { currentRelease, releaseLabel } from "@/lib/telemetry/release"
import type { DispatchEndReason, EpicMetricEvent, ObservedHold } from "../../execution/constants"

const HOUR_MS = 3_600_000

/** Esperas a contar guardadas no épico, e em cada lote fora dele. Um documento do MongoDB tem no máximo 16 MiB. */
export const HOLD_EVENTS_MAX = 200
/** Lotes contados por passada da rotina. */
const HOLD_BATCHES_PER_RUN = 20

interface ExecutionMetric {
    mode: EpicExecutionMode
    event: EpicMetricEvent
    reason?: DispatchEndReason | ObservedHold | null
    durationMs?: number
}

/** Contador da hora. Só modo, evento e categoria: nunca id de tarefa, épico ou sessão, nem commit. */
export function executionMetricKey(metric: ExecutionMetric, now = new Date()): EpicMetricKey {
    const environment = isPreviewInstance() ? "preview" : process.env.NODE_ENV === "production" ? "production" : "development"
    // O build separa deploys com a mesma versão no package.json; o commit fica de fora das dimensões.
    const version = releaseLabel({ ...currentRelease(), commit: null })
    const hour = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS)
    const fields = { hour, environment, version, mode: metric.mode, event: metric.event, reason: metric.reason ?? "none" } as const
    return { _id: [hour.toISOString(), environment, version ?? "-", fields.mode, fields.event, fields.reason].join("|"), ...fields }
}

const amount = (durationMs = 0) => ({ count: 1, totalMs: Math.max(0, Math.round(durationMs)) })

/** Soma uma decisão de orquestração nos contadores da hora. Nunca lança. */
export async function recordExecutionMetric(metric: ExecutionMetric, now = new Date()): Promise<void> {
    try {
        const { _id, ...fields } = executionMetricKey(metric, now)
        await EpicExecutionMetric.updateOne({ _id }, { $setOnInsert: fields, $inc: amount(metric.durationMs) }, { upsert: true })
    } catch (error) {
        logger.warn({ err: error, event: metric.event }, "[epicos] Contador da execução não gravado")
    }
}

/** Soma uma espera uma única vez, mesmo repetida ou em dois processos. Lança se não gravar: o evento continua pendente. */
async function applyHoldEvent({ id, metric, durationMs }: IEpicHoldEvent): Promise<void> {
    const { _id, ...fields } = metric
    // O documento nasce antes, só pela chave: com o recibo no filtro, um upsert concorrente falharia sem somar.
    await EpicExecutionMetric.updateOne({ _id }, { $setOnInsert: fields }, { upsert: true })
    await EpicExecutionMetric.updateOne({ _id, receipts: { $ne: id } }, { $inc: amount(durationMs), $push: { receipts: id } })
}

/** Soma as esperas e devolve as que entraram. Um contador que recusa não segura os outros: só as esperas dele ficam pendentes. */
export async function applyHoldEvents(events: readonly IEpicHoldEvent[]): Promise<Set<string>> {
    const done = new Set<string>()
    const refused = new Map<string, unknown>()
    for (const event of events) {
        if (refused.has(event.metric._id)) continue
        try {
            await applyHoldEvent(event)
            done.add(event.id)
        } catch (error) {
            refused.set(event.metric._id, error)
        }
    }
    if (refused.size) logger.warn({ err: [...refused.values()][0], pending: events.length - done.size }, "[epicos] Esperas não contadas; a próxima passada tenta de novo")
    return done
}

/** Tira do épico as esperas que já não cabem nele, em lotes. Se o Opex cair antes de limpar o épico, os recibos evitam contar duas vezes. */
export async function storeHoldBatches(events: readonly IEpicHoldEvent[]): Promise<void> {
    for (let start = 0; start < events.length; start += HOLD_EVENTS_MAX) {
        const batch = events.slice(start, start + HOLD_EVENTS_MAX)
        // A lista só cresce no fim: as pontas e o tamanho identificam o conteúdo.
        const _id = [batch[0]!.id, batch.at(-1)!.id, batch.length].join("|")
        const now = new Date()
        await EpicHoldBatch.updateOne({ _id }, { $setOnInsert: { events: batch, createdAt: now, triedAt: now } }, { upsert: true })
    }
}

/** Conta os lotes guardados fora dos épicos. Cada um só sai depois de somado inteiro. Nunca lança. */
export async function deliverHoldBatches(): Promise<void> {
    try {
        for (const { _id, events } of await EpicHoldBatch.find({}).sort({ triedAt: 1 }).limit(HOLD_BATCHES_PER_RUN).lean()) {
            if ((await applyHoldEvents(events)).size === events.length) await EpicHoldBatch.deleteOne({ _id })
            else await EpicHoldBatch.updateOne({ _id }, { $set: { triedAt: new Date() } })
        }
    } catch (error) {
        logger.warn({ err: error }, "[epicos] Lotes de esperas não contados; a próxima passada tenta de novo")
    }
}
