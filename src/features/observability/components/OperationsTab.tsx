"use client"

import { useMemo } from "react"
import { SearchX } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { CadastroTableCard } from "@/components/list/CadastroTableCard"
import { CadastroTableSkeleton } from "@/components/list/CadastroTableSkeleton"
import { OptionTabs } from "@/components/ui/option-tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PAGE_SIZE } from "../constants"
import type { OperationOrder } from "../filters"
import { formatCount, formatErrors, formatMs, formatPercentile, formatRate } from "../format"
import { useObservabilityRead } from "../hooks/useObservability"
import type { OperationDto } from "../types"
import { activeLayer, LayerTabs } from "./LayerTabs"
import { OperationLink } from "./links"
import { NoFullHour, lacksFullHour } from "./NoFullHour"
import { Pager } from "./Pager"
import { ReadView } from "./ReadView"
import type { ProjectTabProps } from "./tab"

const ORDERS: { value: OperationOrder; label: string }[] = [
    { value: "uso", label: "Mais usadas" },
    { value: "erro", label: "Mais erros" },
    { value: "tempo", label: "Mais lentas" },
]
const RANK: Record<OperationOrder, (item: OperationDto) => number> = { uso: ({ count }) => count, erro: ({ errorRate }) => errorRate ?? -1, tempo: ({ averageMs }) => averageMs ?? -1 }

function OperationsTable({ items, onOpen }: { items: readonly OperationDto[]; onOpen: (operation: string) => void }) {
    return (
        <Table>
            <TableHeader>
                <TableRow>
                    <TableHead>Operação</TableHead>
                    <TableHead>Funcionalidade</TableHead>
                    <TableHead className="text-right">Medições</TableHead>
                    <TableHead className="text-right">Taxa de erro</TableHead>
                    <TableHead className="text-right">Tempo médio</TableHead>
                    <TableHead className="text-right">p50</TableHead>
                    <TableHead className="text-right">p95</TableHead>
                </TableRow>
            </TableHeader>
            <TableBody>
                {items.map((item) => (
                    <TableRow key={item.operation}>
                        <TableCell>
                            <OperationLink operation={item.operation} label={item.label} onOpen={onOpen} />
                            <span className="block font-mono text-[11px] text-muted-foreground">{item.operation}</span>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{item.featureLabel}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatCount(item.count)}</TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">
                            {formatRate(item.errorRate)}
                            <span className="block text-xs text-muted-foreground">{formatErrors(item)}</span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">{formatMs(item.averageMs)}</TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">{formatPercentile(item.p50)}</TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">{formatPercentile(item.p95)}</TableCell>
                    </TableRow>
                ))}
            </TableBody>
        </Table>
    )
}

export function OperationsTab({ filters, filtering, view, onView, onOpen }: ProjectTabProps) {
    const query = useObservabilityRead("operations", filters)
    const all = query.data?.data.items
    const layer = all && activeLayer(all, view.camada)?.layer
    const items = useMemo(() => {
        const rank = RANK[view.ordem]
        return (all ?? []).filter((item) => item.layer === layer).sort((a, b) => rank(b) - rank(a) || b.count - a.count)
    }, [all, layer, view.ordem])
    const page = Math.min(Number(view.pagina), Math.max(1, Math.ceil(items.length / PAGE_SIZE)))
    return (
        <ReadView
            query={query}
            skeleton={
                <CadastroTableCard>
                    <CadastroTableSkeleton columns={7} />
                </CadastroTableCard>
            }
        >
            {({ items: found }, envelope) =>
                layer ? (
                    <>
                        <div className="grid gap-3 md:grid-cols-2">
                            <LayerTabs layers={(["operation", "request"] as const).filter((value) => found.some((item) => item.layer === value))} value={layer} onChange={(camada) => onView({ camada, pagina: "1" })} />
                            <OptionTabs aria-label="Ordem" options={ORDERS} value={view.ordem} onChange={(ordem) => onView({ ordem, pagina: "1" })} />
                        </div>
                        <CadastroTableCard>
                            <OperationsTable items={items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)} onOpen={onOpen} />
                            <Pager page={page} pageSize={PAGE_SIZE} total={items.length} onPage={(next) => onView({ pagina: String(next) })} />
                        </CadastroTableCard>
                    </>
                ) : lacksFullHour(envelope) ? (
                    <NoFullHour />
                ) : (
                    <EmptyState icon={SearchX} title="Nenhuma operação medida" description={filtering ? "Nada no período com estes filtros." : "Escolha um período maior ou use o projeto."} />
                )
            }
        </ReadView>
    )
}
