"use client"

import { BarsChart } from "@/components/metrics/charts/BarsChart"
import { ChartCard } from "@/components/metrics/charts/ChartCard"
import { SEMANTIC_COLORS } from "@/components/metrics/charts/palette"
import { formatCount } from "../format"
import type { BehaviorDto } from "../types"
import { CHART_HEIGHT } from "./layout"

const SERIES = [{ key: "count", label: "Páginas vistas", color: SEMANTIC_COLORS.pink }]
const CONFIG = { count: { label: "Páginas vistas", color: SEMANTIC_COLORS.pink } }

/** Uso medido pelo Umami: páginas e eventos do site, sem relação com versão ou operação. */
export function BehaviorCard({ behavior }: { behavior: BehaviorDto }) {
    const { pageviews, previousPageviews, series, events } = behavior
    return (
        <ChartCard title="Comportamento no site" description={`${formatCount(pageviews)} páginas vistas${previousPageviews === null ? "" : `; ${formatCount(previousPageviews)} no período anterior`}. Fonte: Umami.`}>
            <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
                <BarsChart data={series} xKey="bucket" series={SERIES} config={CONFIG} height={CHART_HEIGHT} valueFormatter={formatCount} ariaLabel="Páginas vistas no período" table={{ columns: [{ key: "bucket", label: "Momento" }, { key: "count", label: "Páginas vistas" }], rows: series }} />
                <div className="space-y-2 text-sm">
                    <p className="text-xs text-muted-foreground">Eventos</p>
                    {events.length === 0 && <p className="text-xs text-muted-foreground">Nenhum evento no período.</p>}
                    <ul className="space-y-1">
                        {events.map(({ name, count }) => (
                            <li key={name} className="flex justify-between gap-3">
                                <span className="truncate font-mono text-xs">{name}</span>
                                <span className="tabular-nums">{formatCount(count)}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            </div>
        </ChartCard>
    )
}
