"use client"

import { ChartNoAxesColumn } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { useObservabilityRead } from "../hooks/useObservability"
import { ReadView } from "./ReadView"
import { BehaviorCard } from "./BehaviorCard"
import { ComparisonTable } from "./ComparisonTable"
import { activeLayer, LayerTabs } from "./LayerTabs"
import { NoFullHour, lacksFullHour } from "./NoFullHour"
import { PanelHealth } from "./PanelHealth"
import { ReleaseChanges } from "./ReleaseChanges"
import { SeriesCharts, SeriesChartsSkeleton } from "./SeriesCharts"
import { StatsKpis, StatsKpisSkeleton } from "./StatsKpis"
import type { ProjectTabProps } from "./tab"

const OverviewSkeleton = () => (
    <div className="space-y-4" aria-label="Carregando a visão geral">
        <Skeleton className="h-4 w-72" />
        <StatsKpisSkeleton />
        <SeriesChartsSkeleton />
        <Skeleton className="h-48 w-full" />
    </div>
)

export function OverviewTab({ project, filters, view, onView, onOpen, onRange }: ProjectTabProps) {
    const overview = useObservabilityRead("overview", filters)
    const series = useObservabilityRead("series", filters)
    return (
        <ReadView query={overview} skeleton={<OverviewSkeleton />}>
            {({ totals, worsened, changes, behavior }, envelope) => {
                const shown = activeLayer(totals, view.camada)
                const points = series.data?.data.layers.find(({ layer }) => layer === shown?.layer)?.points
                return (
                    <>
                        {shown ? (
                            <>
                                <LayerTabs layers={totals.map(({ layer }) => layer)} value={shown.layer} onChange={(camada) => onView({ camada })} />
                                <StatsKpis stats={shown.current} previous={shown.previous} />
                                {points && series.data ? <SeriesCharts points={points} resolution={series.data.window.resolution} until={series.data.window.to} onRange={onRange} /> : !series.isError && <SeriesChartsSkeleton />}
                            </>
                        ) : lacksFullHour(envelope) ? (
                            <NoFullHour />
                        ) : (
                            <EmptyState icon={ChartNoAxesColumn} title="Nenhuma operação medida" description="Este projeto não expõe métricas de operações." />
                        )}
                        {worsened.length > 0 && (
                            <Card>
                                <CardHeader className="pb-2">
                                    <CardTitle className="text-sm">Pioraram neste período</CardTitle>
                                    <CardDescription className="text-xs">Comparação com o período anterior de mesmo tamanho.</CardDescription>
                                </CardHeader>
                                <CardContent className="pt-2">
                                    <ComparisonTable items={worsened} onOpen={onOpen} />
                                </CardContent>
                            </Card>
                        )}
                        {behavior && <BehaviorCard behavior={behavior} />}
                        <div className="grid items-start gap-4 lg:grid-cols-2">
                            <Card>
                                <CardHeader className="pb-2">
                                    <CardTitle className="text-sm">Versões e entregas</CardTitle>
                                    <CardDescription className="text-xs">O que entrou e saiu do ar no período.</CardDescription>
                                </CardHeader>
                                <CardContent className="pt-2">
                                    <ReleaseChanges changes={changes} />
                                </CardContent>
                            </Card>
                            <PanelHealth project={project} />
                        </div>
                    </>
                )
            }}
        </ReadView>
    )
}
