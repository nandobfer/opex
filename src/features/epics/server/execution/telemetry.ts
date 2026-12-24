import type { EpicExecutionMode } from "@/lib/db/models/Epic"
import { EpicExecutionMetric, type EpicMetricKey, type IEpicHoldCount } from "@/lib/db/models/EpicExecution"
import { isPreviewInstance } from "@/lib/instance"
import { logger } from "@/lib/logger"
import { currentRelease, releaseLabel } from "@/lib/telemetry/release"
import type { DispatchEndReason, EpicMetricEvent, ObservedHold } from "../../execution/constants"
import { createRotation } from "./budget"

const HOUR_MS = 3_600_000

interface ExecutionMetric {
    mode: EpicExecutionMode
    event: EpicMetricEvent
    reason?: DispatchEndReason | ObservedHold | null
    durationMs?: number
}

/** Ambiente e build deste processo. */
export function metricOrigin(): Pick<EpicMetricKey, "environment" | "version"> {
    const environment = isPreviewInstance() ? "preview" : process.env.NODE_ENV === "production" ? "production" : "development"
    // O build separa deploys com a mesma versão no package.json; o commit fica de fora das dimensões.
    return { environment, version: releaseLabel({ ...currentRelease(), commit: null }) }
}

/** Contador da hora. Só modo, evento e categoria: nunca id de tarefa, épico ou sessão, nem commit. */
export function executionMetricKey(metric: ExecutionMetric, now = new Date(), { environment, version } = metricOrigin()): EpicMetricKey {
    const hour = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS)
    const fields = { hour, environment, version, mode: metric.mode, event: metric.event, reason: metric.reason ?? "none" } as const
    return { _id: [hour.toISOString(), environment, version ?? "-", fields.mode, fields.event, fields.reason].join("|"), ...fields }
}

/** Soma uma decisão de orquestração nos contadores da hora, em segundo plano: quem decide não espera a medição. Nunca lança. */
export function recordExecutionMetric(metric: ExecutionMetric, now = new Date()): void {
    const { _id, ...fields } = executionMetricKey(metric, now)
    void (async () => EpicExecutionMetric.updateOne({ _id }, { $setOnInsert: fields, $inc: { count: 1, totalMs: Math.max(0, Math.round(metric.durationMs ?? 0)) } }, { upsert: true }))().catch((error: unknown) => logger.warn({ err: error, event: metric.event }, "[epicos] Contador da execução não gravado"))
}

/** Soma uma contagem de esperas uma única vez, mesmo repetida ou em dois processos. Lança se não gravar: ela continua pendente. */
async function applyHoldCount({ id, metric, count, durationMs }: IEpicHoldCount): Promise<void> {
    const { _id, ...fields } = metric
    // O documento nasce antes, só pela chave: com o recibo no filtro, um upsert concorrente falharia sem somar.
    await EpicExecutionMetric.updateOne({ _id }, { $setOnInsert: fields }, { upsert: true })
    // Sem piso em zero: a correção de uma observação atrasada subtrai o que já foi somado.
    await EpicExecutionMetric.updateOne({ _id, receipts: { $ne: id } }, { $inc: { count, totalMs: Math.round(durationMs) }, $push: { receipts: id } })
}

const rotation = createRotation()

/** Soma as contagens até o prazo e devolve as que entraram. O contador que recusa ou demora cede a vez: na próxima passada, vai por último. */
export async function applyHoldCounts(counts: readonly IEpicHoldCount[], until: number): Promise<string[]> {
    const done: string[] = []
    let refused: unknown = null
    for (const item of rotation.order(counts, ({ id }) => id)) {
        if (Date.now() >= until) break
        rotation.mark(item.id)
        try {
            await applyHoldCount(item)
            rotation.forget(item.id)
            done.push(item.id)
        } catch (error) {
            refused = error
        }
    }
    if (refused) logger.warn({ err: refused, pending: counts.length - done.length }, "[epicos] Esperas não contadas; a próxima passada tenta de novo")
    return done
}
