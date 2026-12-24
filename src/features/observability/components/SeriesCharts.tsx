"use client"

import { useMemo } from "react"
import { toast } from "sonner"
import { BarsChart } from "@/components/metrics/charts/BarsChart"
import { ChartCard } from "@/components/metrics/charts/ChartCard"
import { TrendLineChart } from "@/components/metrics/charts/TrendLineChart"
import { SEMANTIC_COLORS } from "@/components/metrics/charts/palette"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCount, formatMs, formatPoint, formatRate } from "../format"
import { COVERAGE_LABELS } from "../logic/coverage"
import type { CoverageState, SeriesPointDto } from "../types"
import { CHART_CARD_HEIGHT, CHART_GRID, CHART_HEIGHT } from "./layout"

const COUNT_SERIES = [
    { key: "count", label: "Medições", color: SEMANTIC_COLORS.purple },
    { key: "errors", label: "Erros", color: SEMANTIC_COLORS.red },
]
const TIME_SERIES = [
    { key: "averageMs", label: "Tempo médio", color: SEMANTIC_COLORS.blue },
    { key: "p95Ms", label: "p95 (faixa)", color: SEMANTIC_COLORS.orange },
]
const config = (series: readonly { key: string; label: string; color: string }[]) => Object.fromEntries(series.map(({ key, label, color }) => [key, { label, color }]))
const table = (series: readonly { key: string; label: string }[]) => [{ key: "at", label: "Momento" }, ...series, { key: "coverage", label: "Coleta" }]

/** Sem coleta não se sabe se houve uso: o ponto fica vazio, nunca zero. */
const BLIND: readonly CoverageState[] = ["uncollected", "expired", "unknown"]

export const SeriesChartsSkeleton = () => (
    <div className={CHART_GRID}>
        {[0, 1].map((index) => (
            <Skeleton key={index} className="w-full" style={{ height: CHART_CARD_HEIGHT }} />
        ))}
    </div>
)

interface SeriesChartsProps {
    points: readonly SeriesPointDto[]
    resolution: "hour" | "day" | null
    onRange: (from: string, to: string) => void
}

export function SeriesCharts({ points, resolution, onRange }: SeriesChartsProps) {
    const rows = useMemo(
        () =>
            points.map((point) => {
                const blind = point.count === 0 && BLIND.includes(point.coverage)
                return { at: formatPoint(point.at, resolution), count: blind ? null : point.count, errors: blind ? null : point.errors, averageMs: point.averageMs, p95Ms: point.p95Ms, errorRate: point.errorRate, coverage: COVERAGE_LABELS[point.coverage] }
            }),
        [points, resolution],
    )
    const select = (first: number, last: number) => {
        const from = points[first]?.at
        // O ponto termina onde a fonte dele foi lida: um fim adiante traria o que ainda não estava no gráfico.
        const to = points[last]?.until
        if (!from || !to) return
        if (points.slice(first, last + 1).some(({ beyondCut }) => beyondCut)) toast.info("A gravação deste trecho está incompleta: o intervalo não traria o mesmo que o gráfico conta. Escolha um ponto anterior ou aguarde a próxima gravação.")
        else if (Date.parse(to) <= Date.parse(from)) toast.info("Este ponto ainda não tem medições. Escolha um anterior ou aguarde alguns minutos.")
        else onRange(from, to)
    }
    const missing = rows.filter(({ count }) => count === null).length
    const footnote = (payload: readonly { payload?: unknown }[]) => {
        const row = payload[0]?.payload as (typeof rows)[number] | undefined
        return row ? `Taxa de erro: ${formatRate(row.errorRate)} · ${row.coverage}` : null
    }
    return (
        <div className={CHART_GRID}>
            <ChartCard title="Medições e erros" description={`${resolution === "hour" ? "Por hora" : "Por dia"}. Clique num ponto ou arraste para investigar só aquele intervalo.`} footer={missing > 0 ? `${missing} de ${rows.length} pontos sem coleta aparecem vazios.` : undefined}>
                <BarsChart data={rows} xKey="at" series={COUNT_SERIES} config={config(COUNT_SERIES)} height={CHART_HEIGHT} valueFormatter={formatCount} footer={footnote} onSelectRange={select} ariaLabel="Medições e erros ao longo do período" table={{ columns: table(COUNT_SERIES), rows: rows.map((row) => ({ ...row, count: row.count ?? "—", errors: row.errors ?? "—" })) }} />
            </ChartCard>
            <ChartCard title="Tempo de resposta" description="Média e p95; o p95 só aparece com 100 medições no ponto">
                <TrendLineChart data={rows} xKey="at" series={TIME_SERIES} config={config(TIME_SERIES)} height={CHART_HEIGHT} valueFormatter={formatMs} footer={footnote} onSelectRange={select} ariaLabel="Tempo médio e p95 ao longo do período" table={{ columns: table(TIME_SERIES), rows: rows.map((row) => ({ ...row, averageMs: formatMs(row.averageMs), p95Ms: formatMs(row.p95Ms) })) }} />
            </ChartCard>
        </div>
    )
}
