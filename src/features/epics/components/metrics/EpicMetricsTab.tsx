"use client"

import { ChartCard } from "@/components/metrics/charts/ChartCard"
import { EmptyChart } from "@/components/metrics/charts/EmptyChart"
import { TrendLineChart } from "@/components/metrics/charts/TrendLineChart"
import { EMPTY_METRIC, formatBucketLabel, formatMetricValue, type MetricValueFormat } from "@/components/metrics/format"
import { KpiCard, KpiGrid } from "@/components/metrics/KpiCard"
import { UsageBar } from "@/components/metrics/UsageBar"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDateTime } from "@/features/tasks/format"
import { apiErrorMessage } from "@/lib/api"
import type { CoveredMetric } from "../../execution/metrics"
import type { EpicMetricsDto } from "../../execution/types"
import { useEpicExecution } from "../../hooks/useEpicExecution"
import { useEpicMetrics } from "../../hooks/useEpicMetrics"

const GRID = "grid-cols-2 md:grid-cols-2 xl:grid-cols-2"
const CARDS = 10
const CHART_HEIGHT = 180
const EVOLUTION = [{ key: "delivered", label: "Entregas", color: "var(--chart-positive-1)" }]
const EVOLUTION_TABLE = [
    { key: "bucket", label: "Dia" },
    { key: "delivered", label: "Entregas" },
]

interface Indicator {
    label: string
    metric: CoveredMetric
    format: MetricValueFormat
    /** O que foi coberto: "com estimativa". */
    basis: string
}

/** O tempo vem em minutos e aparece sempre em horas. */
const inHours = (metric: CoveredMetric): CoveredMetric => ({ ...metric, value: metric.value === null ? null : metric.value / 60 })

const indicatorsOf = (metrics: EpicMetricsDto): Indicator[] => [
    { label: "Horas estimadas", metric: metrics.estimatedHours, format: "hours", basis: "com estimativa" },
    { label: "Progresso em horas", metric: metrics.hoursPercent, format: "percent", basis: "com estimativa" },
    { label: "Horas realizadas", metric: inHours(metrics.workedMinutes), format: "hours", basis: "com horas apontadas" },
    { label: "Tempo dos agentes", metric: inHours(metrics.agenticMinutes), format: "hours", basis: "com mesa apontada" },
    { label: "Tempo por entrega", metric: metrics.averageDeliveryMinutes, format: "duration", basis: "entregues com mesa" },
    { label: "Tokens", metric: metrics.tokens, format: "tokens", basis: "com uso registrado" },
    { label: "Custo de IA", metric: metrics.costUsd, format: "usd", basis: "com custo registrado" },
    { label: "Revisões", metric: metrics.reviews, format: "count", basis: "com execuções" },
]

function MetricsSkeleton() {
    return (
        <div role="status" aria-label="Carregando as métricas" className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
                {Array.from({ length: CARDS }, (_, index) => (
                    <Skeleton key={index} className="h-24 rounded-lg" />
                ))}
            </div>
            <Skeleton className="w-full rounded-lg" style={{ height: CHART_HEIGHT + 96 }} />
        </div>
    )
}

function Cycles({ epicId }: { epicId: string }) {
    const cycles = useEpicExecution(epicId).data?.cycles ?? []
    if (cycles.length < 2) return null
    return (
        <section aria-label="Ciclos de desenvolvimento" className="space-y-2">
            <h3 className="text-sm font-semibold">Ciclos de desenvolvimento</h3>
            <ol className="space-y-2 text-sm">
                {[...cycles].reverse().map((cycle) => (
                    <li key={cycle.number}>
                        <span className="font-medium">Ciclo {cycle.number}</span>
                        <span className="block text-xs text-muted-foreground">
                            {formatDateTime(cycle.startedAt)} até {cycle.endedAt ? formatDateTime(cycle.endedAt) : "agora"}
                            {cycle.reason && `. Motivo: ${cycle.reason}`}
                        </span>
                    </li>
                ))}
            </ol>
        </section>
    )
}

/** Indicadores do épico. Sem dado aparece "—", e cada um diz quantas entregas entraram na conta. */
export function EpicMetricsTab({ epicId }: { epicId: string }) {
    const query = useEpicMetrics(epicId)
    const metrics = query.data
    if (!metrics) return query.isError ? <ErrorState title="Não foi possível carregar as métricas" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} /> : <MetricsSkeleton />
    const { total, concluded, progressPercent, mergedPrs, waves, evolution } = metrics
    return (
        <div className="space-y-4">
            {query.isError && (
                <p role="alert" className="text-xs text-warning">
                    Não foi possível atualizar. Os números podem estar desatualizados.
                </p>
            )}
            <KpiGrid className={GRID}>
                <KpiCard label="Progresso" value={progressPercent} formatter={(value) => formatMetricValue(value, "percent")} hint={`${concluded} de ${total} concluídas`} />
                {indicatorsOf(metrics).map(({ label, metric, format, basis }) => (
                    <KpiCard key={label} label={label} value={metric.value} formatter={(value) => formatMetricValue(value, format)} hint={metric.total ? `${metric.covered} de ${metric.total} ${basis}` : EMPTY_METRIC} />
                ))}
                <KpiCard label="PRs mesclados" value={mergedPrs} formatter={(value) => formatMetricValue(value, "count")} hint="Cada PR conta uma vez" />
            </KpiGrid>
            <ChartCard title="Evolução das entregas" description="Merges comprovados, acumulados por dia">
                {evolution.length ? (
                    <TrendLineChart data={evolution} xKey="bucket" series={EVOLUTION} config={{ delivered: { label: "Entregas", color: EVOLUTION[0]!.color } }} ariaLabel="Evolução das entregas do épico" table={{ columns: EVOLUTION_TABLE, rows: evolution }} height={CHART_HEIGHT} xTickFormatter={formatBucketLabel} showLegend={false} />
                ) : (
                    <EmptyChart message="Ainda não há entrega com merge comprovado." />
                )}
            </ChartCard>
            {waves.length > 0 && (
                <section aria-label="Progresso por onda" className="space-y-3">
                    <h3 className="text-sm font-semibold">Progresso por onda</h3>
                    {waves.map((wave) => (
                        <UsageBar key={wave.number} tone="primary" label={`Onda ${wave.number}`} percent={wave.total ? (wave.delivered / wave.total) * 100 : 0} detail={`${wave.delivered} de ${wave.total}`} ariaLabel={`Progresso da onda ${wave.number}`} />
                    ))}
                </section>
            )}
            <Cycles epicId={epicId} />
        </div>
    )
}
