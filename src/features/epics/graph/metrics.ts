import { z } from "zod"

/**
 * Medição do grafo (módulo puro): tempo até ficar interativo, custo de reorganizar e falhas de carregamento. Só faixas e
 * nomes fixos: nunca identificador, título ou commit.
 */

export const GRAPH_METRIC_OPERATIONS = ["epic_graph.load", "epic_graph.relayout"] as const
export type GraphMetricOperation = (typeof GRAPH_METRIC_OPERATIONS)[number]

const bandsOf = (limits: readonly number[]) => (value: number) => {
    const index = limits.findIndex((limit) => value <= limit)
    if (index < 0) return `${limits.at(-1)! + 1}+`
    return `${index === 0 ? 0 : limits[index - 1]! + 1}-${limits[index]}`
}
export const nodeBand = bandsOf([25, 50, 100])
export const edgeBand = bandsOf([25, 50, 100, 200])

export const DURATION_LIMITS_MS = [16, 50, 100, 250, 500, 1000, 2500, 5000, 10_000] as const
export const durationBucket = (duration: number) => `le_${DURATION_LIMITS_MS.find((limit) => duration <= limit) ?? "inf"}`

export const GRAPH_METRICS_BATCH = 20
export const GRAPH_METRICS_FLUSH_MS = 10_000

/** A reorganização é frequente: uma parte basta. Falha de carregamento é sempre enviada. */
export const GRAPH_METRIC_SAMPLING: Record<GraphMetricOperation, number> = { "epic_graph.load": 1, "epic_graph.relayout": 0.25 }

export const graphMetricSchema = z
    .object({
        operation: z.enum(GRAPH_METRIC_OPERATIONS),
        outcome: z.enum(["ok", "error"]),
        durationMs: z.number().finite().min(0).max(120_000),
        nodes: z.number().int().min(0).max(5000),
        edges: z.number().int().min(0).max(20_000),
    })
    .strict()
export type GraphMetric = z.infer<typeof graphMetricSchema>

export const graphMetricsBatchSchema = z.object({ metrics: z.array(graphMetricSchema).min(1).max(GRAPH_METRICS_BATCH) }).strict()

export const shouldSample = (metric: Pick<GraphMetric, "operation" | "outcome">, random: number) => metric.outcome === "error" || random < GRAPH_METRIC_SAMPLING[metric.operation]
