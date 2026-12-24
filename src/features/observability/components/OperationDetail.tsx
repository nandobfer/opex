"use client"

import { useEffect, useRef } from "react"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import type { TelemetryInteraction } from "@nandobfer/integracoes/telemetria/browser"
import { SearchX } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import type { ReadFilters } from "../filters"
import { useObservabilityRead } from "../hooks/useObservability"
import type { ObservabilityOptionsDto } from "../types"
import { AssociationList } from "./AssociationList"
import { EvidenceTable } from "./EvidenceTab"
import { DeliveryLink } from "./links"
import { NoFullHour, lacksFullHour } from "./NoFullHour"
import { ReadView } from "./ReadView"
import { SeriesCharts, SeriesChartsSkeleton } from "./SeriesCharts"
import { StatsKpis, StatsKpisSkeleton } from "./StatsKpis"

const EVIDENCE_PREVIEW = 10

/** Mede o clique até os indicadores aparecerem. Fechar antes conta como cancelamento. */
function useDetailTelemetry(state: "pending" | "success" | "error", error: unknown) {
    const telemetry = useTelemetry()
    const interaction = useRef<TelemetryInteraction | null>(null)
    useEffect(() => {
        const started = telemetry.start("observability.detail.open")
        interaction.current = started
        return () => started.cancel()
    }, [telemetry])
    useEffect(() => {
        if (state === "success") interaction.current?.ok()
        if (state === "error") interaction.current?.error(error)
    }, [state, error])
}

interface OperationDetailProps {
    project: string
    archived: boolean
    operation: string
    filters: ReadFilters
    onRange: (from: string, to: string) => void
}

function DetailBody({ project, archived, operation, filters, onRange }: OperationDetailProps) {
    const scoped: ReadFilters = { ...filters, features: undefined, operations: [operation] }
    const stats = useObservabilityRead("operations", scoped)
    const series = useObservabilityRead("series", scoped)
    const evidence = useObservabilityRead("evidence", scoped)
    // Todas as entregas da operação, mesmo com um filtro de tarefa ativo.
    const associations = useObservabilityRead("associations", { project, environment: filters.environment, period: filters.period, from: filters.from, to: filters.to, operations: [operation] })
    useDetailTelemetry(stats.status, stats.error)
    const links = associations.data?.data.items ?? []
    const linkTotal = associations.data?.data.total ?? 0
    const occurrences = evidence.data?.data.items.slice(0, EVIDENCE_PREVIEW) ?? []
    const failed = [series, evidence, associations].some(({ isError, data }) => isError && !data)

    return (
        <ReadView
            query={stats}
            skeleton={
                <div className="space-y-4" aria-label="Carregando o detalhe">
                    <Skeleton className="h-4 w-72" />
                    <StatsKpisSkeleton />
                    <SeriesChartsSkeleton />
                </div>
            }
        >
            {({ items: [item] }, envelope) => (
                <>
                    {item ? <StatsKpis stats={item} /> : lacksFullHour(envelope) ? <NoFullHour /> : <EmptyState icon={SearchX} title="Sem medições nestes filtros" description="A operação existe, mas não foi medida neste período, versão ou entrega." />}
                    {item && (series.data ? <SeriesCharts points={series.data.data.layers.find(({ layer }) => layer === item.layer)?.points ?? []} resolution={series.data.window.resolution} onRange={onRange} /> : !series.isError && <SeriesChartsSkeleton />)}
                    {failed && <p className="text-xs text-muted-foreground">Parte do detalhe não carregou. Feche e abra de novo para tentar outra vez.</p>}
                    <section className="space-y-1">
                        <h3 className="text-sm font-semibold">Entregas</h3>
                        {links.length > 0 ? (
                            <>
                                <AssociationList project={project} readOnly={archived} items={links} title={({ task }) => <DeliveryLink code={task.code} title={task.title} />} />
                                {linkTotal > links.length && (
                                    <p className="text-xs text-muted-foreground">
                                        Mostrando {links.length} de {linkTotal}. As demais estão na aba Associações, com o filtro desta operação.
                                    </p>
                                )}
                            </>
                        ) : associations.isPending ? (
                            <Skeleton className="h-16 w-full" />
                        ) : (
                            <p className="text-sm text-muted-foreground">Nenhuma entrega ligada a esta operação.</p>
                        )}
                    </section>
                    <section className="space-y-2">
                        <h3 className="text-sm font-semibold">Ocorrências recentes</h3>
                        {occurrences.length > 0 ? <EvidenceTable items={occurrences} /> : evidence.isPending ? <Skeleton className="h-24 w-full" /> : <p className="text-sm text-muted-foreground">Nenhum erro ou lentidão guardado neste período.</p>}
                    </section>
                </>
            )}
        </ReadView>
    )
}

interface OperationDetailDialogProps extends Omit<OperationDetailProps, "operation"> {
    operation: string | null
    options: ObservabilityOptionsDto | undefined
    onClose: () => void
}

/** Detalhe de uma operação com os filtros da página. Aberto pela URL: o Voltar do navegador fecha. */
export function OperationDetailDialog({ operation, options, onClose, ...props }: OperationDetailDialogProps) {
    return (
        <Dialog open={operation !== null} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-h-[90dvh] max-w-5xl grid-cols-1 overflow-y-auto">
                <DialogHeader className="pr-6">
                    <DialogTitle>{options?.operations.find(({ value }) => value === operation)?.label ?? operation}</DialogTitle>
                    <DialogDescription className="break-all font-mono text-xs">{operation}</DialogDescription>
                </DialogHeader>
                {operation && <DetailBody key={operation} operation={operation} {...props} />}
            </DialogContent>
        </Dialog>
    )
}
