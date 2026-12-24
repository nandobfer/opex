import { MIN_SAMPLE_P50, MIN_SAMPLE_P95 } from "../constants"
import { errorTypeLabel } from "../metric-types"
import type { OperationDto, OperationRow, StatsDto } from "../types"
import { percentile } from "./percentiles"

type Counters = Omit<OperationRow, "operation" | "feature" | "featureLabel" | "label" | "layer">

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

/** Soma contadores. As faixas só se somam com os mesmos limites; sem histograma em todas as medições, não há percentil. */
export function sumCounters(rows: readonly Counters[]): Counters {
    const errors: Record<string, number> = {}
    for (const row of rows) for (const [type, count] of Object.entries(row.errors)) errors[type] = (errors[type] ?? 0) + count
    const measured = rows.filter(({ count }) => count > 0)
    const limits = measured[0]?.limits ?? null
    const comparable = limits !== null && measured.every((row) => row.buckets !== null && row.limits?.join() === limits.join())
    return {
        count: sum(rows.map(({ count }) => count)),
        estimated: sum(rows.map(({ estimated }) => estimated)),
        ok: sum(rows.map(({ ok }) => ok)),
        cancelled: sum(rows.map(({ cancelled }) => cancelled)),
        errors,
        timed: sum(rows.map(({ timed }) => timed)),
        totalMs: sum(rows.map(({ totalMs }) => totalMs)),
        limits: comparable ? limits : null,
        buckets: comparable ? limits.concat(0).map((_, index) => sum(measured.map((row) => row.buckets?.[index] ?? 0))) : null,
    }
}

/** Uma linha por operação. */
export function groupByOperation(rows: readonly OperationRow[]): OperationRow[] {
    const groups = new Map<string, OperationRow[]>()
    for (const row of rows) {
        const group = groups.get(row.operation)
        if (group) group.push(row)
        else groups.set(row.operation, [row])
    }
    return [...groups.values()].map((group) => {
        const { operation, feature, featureLabel, label, layer } = group[group.length - 1]
        return { operation, feature, featureLabel, label, layer, ...sumCounters(group) }
    })
}

export function statsOf(rows: readonly Counters[]): StatsDto {
    const total = sumCounters(rows)
    const errorCount = sum(Object.values(total.errors))
    const attempts = total.ok + errorCount
    const unclassified = Math.round(total.count - attempts - total.cancelled)
    return {
        count: Math.round(total.count),
        estimated: Math.round(total.estimated),
        ok: Math.round(total.ok),
        errors: Math.round(errorCount),
        cancelled: Math.round(total.cancelled),
        unclassified: Math.max(0, unclassified),
        attempts: Math.round(attempts),
        errorRate: Math.round(attempts) > 0 ? Math.min(1, errorCount / attempts) : null,
        errorTypes: Object.entries(total.errors)
            .map(([type, count]) => ({ type, label: errorTypeLabel(type), count: Math.round(count) }))
            .filter(({ count }) => count > 0)
            .sort((a, b) => b.count - a.count),
        averageMs: Math.round(total.timed) > 0 ? Math.round(total.totalMs / total.timed) : null,
        p50: percentile(total.buckets, total.limits, 0.5, MIN_SAMPLE_P50),
        p95: percentile(total.buckets, total.limits, 0.95, MIN_SAMPLE_P95),
        sampling: total.estimated > 0 ? Math.min(1, total.count / total.estimated) : null,
    }
}

export const operationDto = (row: OperationRow): OperationDto => ({ operation: row.operation, label: row.label, feature: row.feature, featureLabel: row.featureLabel, layer: row.layer, ...statsOf([row]) })
