import type { EpicExecutionMode, IEpicHoldEvent } from "@/lib/db/models/Epic"
import { EpicExecutionMetric, type EpicMetricKey } from "@/lib/db/models/EpicExecution"
import { isPreviewInstance } from "@/lib/instance"
import { logger } from "@/lib/logger"
import { currentRelease, releaseLabel } from "@/lib/telemetry/release"
import type { DispatchEndReason, EpicMetricEvent, ObservedHold } from "../../execution/constants"

const HOUR_MS = 3_600_000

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
export async function applyHoldEvent({ id, metric, durationMs }: IEpicHoldEvent): Promise<void> {
    const { _id, ...fields } = metric
    // O documento nasce antes, só pela chave: com o recibo no filtro, um upsert concorrente falharia sem somar.
    await EpicExecutionMetric.updateOne({ _id }, { $setOnInsert: fields }, { upsert: true })
    await EpicExecutionMetric.updateOne({ _id, receipts: { $ne: id } }, { $inc: amount(durationMs), $push: { receipts: id } })
}
