"use client"

import { TriangleAlert } from "lucide-react"
import { PanelMessage } from "@/components/metrics/PanelMessage"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { QUERY_LABELS } from "../constants"
import { formatCount, formatErrors, formatMoment, formatMs, formatPercentile } from "../format"
import { usePanelHealth } from "../hooks/useObservability"
import type { StatsDto } from "../types"

const speed = (stats: StatsDto) => (stats.count ? `${formatMs(stats.averageMs)} em média, p95 ${formatPercentile(stats.p95)}, erros ${formatErrors(stats)}` : "Sem medições nos últimos 7 dias")

/** Desempenho do próprio painel. Fica fora dos totais dos projetos. */
export function PanelHealth({ project }: { project: string }) {
    const { data, isError, error } = usePanelHealth(project)
    const rows = data && [
        ...(data.reads.length > 0 ? data.reads.map(({ query, stats }) => [`Consulta: ${QUERY_LABELS[query]}`, speed(stats)]) : [["Consultas do painel", "Sem medições nos últimos 7 dias"]]),
        ["Abrir um detalhe", speed(data.detail)],
        ["Salvar um projeto", speed(data.registry.save)],
        ["Conferir um projeto", speed(data.registry.check)],
        ["Operações com entrega confirmada", `${formatCount(data.association.linked)} de ${formatCount(data.association.operations)}`],
        ["Histórico consolidado até", formatMoment(data.consolidatedUntil)],
        ["Última execução da rotina", formatMoment(data.lastRunAt)],
    ]
    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="text-sm">Saúde do painel</CardTitle>
                <CardDescription className="text-xs">O uso da observabilidade não entra nos números do projeto.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 pt-2">
                {data?.lastError && <PanelMessage icon={TriangleAlert} tone="warning" title="A última consolidação falhou" description={data.lastError} />}
                {isError && !data && <PanelMessage icon={TriangleAlert} tone="warning" title="Não foi possível ler a saúde do painel" description={apiErrorMessage(error, "Tente novamente.")} />}
                {!data && !isError && <Skeleton className="h-44 w-full" />}
                {rows && (
                    <dl className="space-y-2 text-sm">
                        {rows.map(([label, value]) => (
                            <div key={label} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5">
                                <dt className="text-muted-foreground">{label}</dt>
                                <dd className="tabular-nums">{value}</dd>
                            </div>
                        ))}
                    </dl>
                )}
            </CardContent>
        </Card>
    )
}
