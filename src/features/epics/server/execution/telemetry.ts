import type { EpicExecutionMode } from "@/lib/db/models/Epic"
import { EpicExecutionMetric } from "@/lib/db/models/EpicExecution"
import { isPreviewInstance } from "@/lib/instance"
import { logger } from "@/lib/logger"
import { currentRelease, releaseLabel } from "@/lib/telemetry/release"
import type { DispatchEndReason, EpicMetricEvent, ObservedHold } from "../../execution/constants"

const HOUR_MS = 3_600_000

/**
 * Soma uma decisão de orquestração nos contadores da hora. Só modo, evento e categoria: nunca id de tarefa, épico ou
 * sessão, nem commit. Nunca lança.
 */
export async function recordExecutionMetric(metric: { mode: EpicExecutionMode; event: EpicMetricEvent; reason?: DispatchEndReason | ObservedHold | null; durationMs?: number }, now = new Date()): Promise<void> {
    try {
        const environment = isPreviewInstance() ? "preview" : process.env.NODE_ENV === "production" ? "production" : "development"
        // O build separa deploys com a mesma versão no package.json; o commit fica de fora das dimensões.
        const version = releaseLabel({ ...currentRelease(), commit: null })
        const hour = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS)
        const fields = { hour, environment, version, mode: metric.mode, event: metric.event, reason: metric.reason ?? "none" } as const
        const _id = [hour.toISOString(), environment, version ?? "-", fields.mode, fields.event, fields.reason].join("|")
        await EpicExecutionMetric.updateOne({ _id }, { $setOnInsert: fields, $inc: { count: 1, totalMs: Math.max(0, Math.round(metric.durationMs ?? 0)) } }, { upsert: true })
    } catch (error) {
        logger.warn({ err: error, event: metric.event }, "[epicos] Contador da execução não gravado")
    }
}
