"use client"

import { GitCompareArrows } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { CadastroTableCard } from "@/components/list/CadastroTableCard"
import { CadastroTableSkeleton } from "@/components/list/CadastroTableSkeleton"
import { Card, CardContent } from "@/components/ui/card"
import { OptionTabs } from "@/components/ui/option-tabs"
import { LAYER_LABELS } from "../constants"
import { formatCount, formatErrors, formatMoment, formatMs, formatMsDelta, formatPoints, formatRate, formatRatio } from "../format"
import { useObservabilityRead } from "../hooks/useObservability"
import { COVERAGE_LABELS } from "../logic/coverage"
import type { CompareDto, CompareSideDto } from "../types"
import { ComparisonTable, VerdictBadge } from "./ComparisonTable"
import { FieldPicker } from "./FieldPicker"
import { activeLayer, LayerTabs } from "./LayerTabs"
import { NoFullHour, lacksFullHour } from "./NoFullHour"
import { ReadView } from "./ReadView"
import type { ProjectTabProps } from "./tab"

const MODES = [
    { value: "periodo", label: "Com o período anterior" },
    { value: "versao", label: "Entre duas versões" },
] as const

const Side = ({ name, side }: { name: string; side: CompareSideDto }) => (
    <div className="min-w-0 space-y-0.5">
        <p className="text-xs text-muted-foreground">{name}</p>
        <p className="truncate text-sm font-medium">{side.label}</p>
        <p className="text-xs text-muted-foreground">
            {formatMoment(side.from)} a {formatMoment(side.to)} · {COVERAGE_LABELS[side.coverage.state]}
        </p>
    </div>
)

function Totals({ total }: { total: CompareDto["totals"][number] }) {
    const { a, b, delta, errorRateInterval: interval, verdict, alerts } = total
    const rows = [
        ["Medições", formatCount(a.count), formatCount(b.count), formatRatio(delta.countRatio)],
        ["Taxa de erro", `${formatRate(a.errorRate)} (${formatErrors(a)})`, `${formatRate(b.errorRate)} (${formatErrors(b)})`, formatPoints(delta.errorRate)],
        ["Tempo médio", formatMs(a.averageMs), formatMs(b.averageMs), formatMsDelta(delta.averageMs)],
    ]
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold">{LAYER_LABELS[total.layer]}</h3>
                <VerdictBadge verdict={verdict} alerts={[]} />
            </div>
            <dl className="grid gap-3 md:grid-cols-3">
                {rows.map(([label, before, after, change]) => (
                    <div key={label}>
                        <dt className="text-xs text-muted-foreground">{label}</dt>
                        <dd className="text-sm tabular-nums">
                            {before} → {after}
                            <span className="block text-xs text-muted-foreground">Variação: {change}</span>
                        </dd>
                    </div>
                ))}
            </dl>
            {interval && (
                <p className="text-xs text-muted-foreground">
                    A diferença real da taxa de erro está entre {formatPoints(interval.low)} e {formatPoints(interval.high)} (95% de confiança).
                </p>
            )}
            {alerts.length > 0 && (
                <ul className="list-disc space-y-1 pl-4 text-xs text-(--chart-negative-3)" aria-label="Limites desta comparação">
                    {alerts.map((alert) => (
                        <li key={alert}>{alert}</li>
                    ))}
                </ul>
            )}
        </div>
    )
}

export function CompareTab({ filters, view, onView, options, onOpen }: ProjectTabProps) {
    const byRelease = view.comparar === "versao"
    const ready = !byRelease || Boolean(view.a && view.b && view.a !== view.b)
    // A comparação entre versões já escolhe as versões: o filtro de versão da barra não se aplica.
    const input = byRelease ? { ...filters, releases: undefined, compareBy: "release" as const, a: view.a, b: view.b } : { ...filters, compareBy: "period" as const }
    const query = useObservabilityRead("compare", input, ready)
    const releases = (options?.releases ?? []).map(({ id, label, startedAt }) => ({ value: id, label, description: `Entrou no ar em ${formatMoment(startedAt.at(-1) ?? null)}` }))
    return (
        <div className="space-y-4">
            <Card>
                <CardContent className="space-y-4 pt-6">
                    <OptionTabs aria-label="Comparar" options={MODES} value={view.comparar} onChange={(comparar) => onView({ comparar })} />
                    {byRelease && (
                        <div className="flex flex-col gap-3 md:flex-row">
                            <FieldPicker label="Versão de referência" placeholder="Escolha uma versão" emptyText="Nenhuma versão registrada" value={view.a} options={releases} onPick={(a) => onView({ a })} />
                            <FieldPicker label="Versão comparada" placeholder="Escolha uma versão" emptyText="Nenhuma versão registrada" value={view.b} options={releases} onPick={(b) => onView({ b })} />
                        </div>
                    )}
                </CardContent>
            </Card>
            {ready ? (
                <ReadView
                    query={query}
                    skeleton={
                        <CadastroTableCard>
                            <CadastroTableSkeleton columns={5} />
                        </CadastroTableCard>
                    }
                >
                    {({ a, b, totals, items }, envelope) => {
                        if (lacksFullHour(envelope)) return <NoFullHour />
                        const total = activeLayer(totals, view.camada)
                        const rows = items.filter(({ layer }) => layer === total?.layer)
                        return (
                            <>
                                {total && <LayerTabs layers={totals.map(({ layer }) => layer)} value={total.layer} onChange={(camada) => onView({ camada })} />}
                                <Card>
                                    <CardContent className="space-y-4 pt-6">
                                        <div className="grid gap-3 md:grid-cols-2">
                                            <Side name="Referência" side={a} />
                                            <Side name="Comparado" side={b} />
                                        </div>
                                        {total && <Totals total={total} />}
                                    </CardContent>
                                </Card>
                                {rows.length > 0 ? (
                                    <CadastroTableCard>
                                        <ComparisonTable items={rows} onOpen={onOpen} />
                                    </CadastroTableCard>
                                ) : (
                                    <EmptyState icon={GitCompareArrows} title="Nada para comparar" description="Nenhuma operação foi medida nos dois lados." />
                                )}
                            </>
                        )
                    }}
                </ReadView>
            ) : (
                <EmptyState icon={GitCompareArrows} title="Escolha duas versões diferentes" description={releases.length < 2 ? "Este projeto ainda tem menos de duas versões registradas no Opex." : "Só conta o tempo em que cada uma esteve no ar dentro do período."} />
            )}
        </div>
    )
}
