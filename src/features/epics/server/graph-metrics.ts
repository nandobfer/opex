import { dbConnect } from "@/lib/db"
import { EpicGraphMetric } from "@/lib/db/models/EpicGraphMetric"
import { isPreviewInstance } from "@/lib/instance"
import { currentRelease, releaseLabel } from "@/lib/telemetry/release"
import { durationBucket, edgeBand, nodeBand, type GraphMetric } from "../graph/metrics"

const HOUR_MS = 3_600_000

const environmentName = () => (isPreviewInstance() ? "preview" : process.env.NODE_ENV === "production" ? "production" : "development")

/** Soma o lote do navegador nos contadores da hora. Nada além de faixas e nomes fixos é gravado. */
export async function recordGraphMetrics(metrics: readonly GraphMetric[], now = new Date()): Promise<void> {
    await dbConnect()
    const environment = environmentName()
    const version = releaseLabel(currentRelease())
    const hour = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS)
    await EpicGraphMetric.bulkWrite(
        metrics.map((metric) => {
            const fields = { hour, environment, version, operation: metric.operation, outcome: metric.outcome, nodes: nodeBand(metric.nodes), edges: edgeBand(metric.edges) } as const
            const _id = [hour.toISOString(), environment, version ?? "-", metric.operation, metric.outcome, fields.nodes, fields.edges].join("|")
            return {
                updateOne: {
                    filter: { _id },
                    update: { $setOnInsert: fields, $inc: { count: 1, totalMs: Math.round(metric.durationMs), [`durations.${durationBucket(metric.durationMs)}`]: 1 } },
                    upsert: true,
                },
            }
        }),
        { ordered: false },
    )
}
