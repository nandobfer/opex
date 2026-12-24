"use client"

import { KpiCard } from "@/components/metrics/KpiCard"
import { Skeleton } from "@/components/ui/skeleton"
import { EVIDENCE_SLOW_MS, MIN_SAMPLE_P50, MIN_SAMPLE_P95 } from "../constants"
import { formatCount, formatErrors, formatMs, formatPercentile, formatRate, withoutOutcome } from "../format"
import type { StatsDto } from "../types"
import { STATS_GRID } from "./layout"

const accent = (bad: boolean) => (bad ? "var(--chart-negative-1)" : undefined)
const before = (previous: StatsDto | undefined, text: (stats: StatsDto) => string) => (previous && previous.count > 0 ? `Período anterior: ${text(previous)}` : undefined)

export const StatsKpisSkeleton = () => (
    <div className={STATS_GRID}>
        {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-28 w-full" />
        ))}
    </div>
)

/** Indicadores de uma soma: volume, erro com a base e tempo. Percentil é faixa, nunca média de percentis. */
export function StatsKpis({ stats, previous }: { stats: StatsDto; previous?: StatsDto }) {
    const unknown = withoutOutcome(stats)
    const outcomes = [`${formatCount(stats.ok)} concluídas`, `${formatCount(stats.cancelled)} canceladas`, ...(stats.unclassified > 0 ? [`${formatCount(stats.unclassified)} sem resultado`] : [])].join(", ")
    const sampled = stats.sampling !== null && stats.sampling < 1
    return (
        <div className={STATS_GRID}>
            <KpiCard
                label="Medições"
                value={stats.count}
                formatter={formatCount}
                hint={sampled ? `Cerca de ${formatCount(stats.estimated)} sem a amostragem` : unknown ? "O projeto não informa o resultado" : outcomes}
                footer={before(previous, ({ count }) => formatCount(count))}
            />
            <KpiCard label="Taxa de erro" value={stats.errorRate} formatter={formatRate} hint={unknown ? "O projeto não informa o resultado" : stats.attempts ? `${formatErrors(stats)}, sem contar canceladas` : "Nenhuma tentativa no período"} accentColor={accent(stats.errors > 0)} footer={before(previous, (item) => `${formatRate(item.errorRate)} (${formatErrors(item)})`)} />
            <KpiCard label="Tempo médio" value={stats.averageMs} formatter={formatMs} hint={stats.averageMs === null ? "Sem medição de tempo" : "Média de todas as medições com tempo"} accentColor={accent((stats.averageMs ?? 0) >= EVIDENCE_SLOW_MS)} footer={before(previous, ({ averageMs }) => formatMs(averageMs))} />
            <KpiCard label="Metade das vezes (p50)" value={stats.p50?.ms ?? null} formatter={() => formatPercentile(stats.p50)} hint={stats.p50 ? "Faixa do histograma" : `Precisa de ${MIN_SAMPLE_P50} medições em histograma`} footer={before(previous, ({ p50 }) => formatPercentile(p50))} />
            <KpiCard label="95% das vezes (p95)" value={stats.p95?.ms ?? null} formatter={() => formatPercentile(stats.p95)} hint={stats.p95 ? "Faixa do histograma" : `Precisa de ${MIN_SAMPLE_P95} medições em histograma`} footer={before(previous, ({ p95 }) => formatPercentile(p95))} />
        </div>
    )
}
