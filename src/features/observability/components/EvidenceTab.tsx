"use client"

import { ShieldCheck } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { CadastroTableCard } from "@/components/list/CadastroTableCard"
import { CadastroTableSkeleton } from "@/components/list/CadastroTableSkeleton"
import { Badge } from "@/components/ui/badge"
import { CopyButton } from "@/components/ui/copy-button"
import { OptionTabs } from "@/components/ui/option-tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { EVIDENCE_HOURLY_LIMIT, EVIDENCE_RETENTION_DAYS } from "../constants"
import { EMPTY, formatMs, formatPreciseMoment } from "../format"
import { useObservabilityRead } from "../hooks/useObservability"
import type { EvidenceItemDto } from "../types"
import { OperationLink } from "./links"
import { Pager } from "./Pager"
import { ReadView } from "./ReadView"
import type { ProjectTabProps } from "./tab"

const KINDS = [
    { value: "todas", label: "Todas" },
    { value: "error", label: "Erros" },
    { value: "slow", label: "Lentas" },
] as const

export function EvidenceTable({ items, onOpen }: { items: readonly EvidenceItemDto[]; onOpen?: (operation: string) => void }) {
    return (
        <Table>
            <TableHeader>
                <TableRow>
                    <TableHead>Quando</TableHead>
                    {onOpen && <TableHead>Operação</TableHead>}
                    <TableHead>Ocorrência</TableHead>
                    <TableHead className="text-right">Tempo</TableHead>
                    <TableHead>Versão</TableHead>
                    <TableHead>Referência no log</TableHead>
                </TableRow>
            </TableHeader>
            <TableBody>
                {items.map(({ id, at, operation, label, kind, errorLabel, status, durationMs, releaseLabel, ref }) => (
                    <TableRow key={id}>
                        <TableCell className="whitespace-nowrap tabular-nums">{formatPreciseMoment(at)}</TableCell>
                        {onOpen && (
                            <TableCell>
                                <OperationLink operation={operation} label={label} onOpen={onOpen} />
                            </TableCell>
                        )}
                        <TableCell>
                            <Badge variant="outline" className="whitespace-nowrap">
                                {kind === "error" ? (errorLabel ?? "Erro") : "Lenta"}
                                {status !== null && ` · ${status}`}
                            </Badge>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">{formatMs(durationMs)}</TableCell>
                        <TableCell className="font-mono text-xs">{releaseLabel ?? EMPTY}</TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs">{ref ? <span className="inline-flex items-center gap-1">{ref} <CopyButton value={ref} label="Copiar referência" successMessage="Referência copiada." /></span> : EMPTY}</TableCell>
                    </TableRow>
                ))}
            </TableBody>
        </Table>
    )
}

export function EvidenceTab({ filters, view, onView, onOpen }: ProjectTabProps) {
    const query = useObservabilityRead("evidence", { ...filters, kind: view.tipo === "todas" ? undefined : view.tipo, page: Number(view.pagina) })
    return (
        <div className="space-y-4">
            <OptionTabs aria-label="Tipo de ocorrência" options={KINDS} value={view.tipo} onChange={(tipo) => onView({ tipo, pagina: "1" })} />
            <ReadView
                query={query}
                skeleton={
                    <CadastroTableCard>
                        <CadastroTableSkeleton columns={6} />
                    </CadastroTableCard>
                }
            >
                {({ items, total, page, pageSize }) => (
                    <>
                        {items.length > 0 ? (
                            <CadastroTableCard>
                                <EvidenceTable items={items} onOpen={onOpen} />
                                <Pager page={page} pageSize={pageSize} total={total} onPage={(next) => onView({ pagina: String(next) })} />
                            </CadastroTableCard>
                        ) : (
                            <EmptyState icon={ShieldCheck} title="Nenhuma ocorrência registrada" description="Nenhum erro ou operação lenta foi guardado com estes filtros." />
                        )}
                        <p className="text-xs text-muted-foreground">
                            Guardadas por {EVIDENCE_RETENTION_DAYS} dias, até {EVIDENCE_HOURLY_LIMIT} por hora. Não é a lista completa: para contar, use a aba Operações.
                        </p>
                    </>
                )}
            </ReadView>
        </div>
    )
}
