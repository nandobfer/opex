"use client"

import { Badge } from "@/components/ui/badge"
import { InfoTooltip } from "@/components/ui/info-tooltip"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { formatCount, formatErrors, formatMs, formatMsDelta, formatPoints, formatRate, formatRatio } from "../format"
import type { ComparisonDto, ComparisonRowDto, Verdict } from "../types"
import { OperationLink } from "./links"

export const VERDICT_LABELS: Record<Verdict, string> = { worse: "Piorou", better: "Melhorou", inconclusive: "Inconclusivo" }
const VERDICT_TONE: Record<Verdict, string> = { worse: "border-transparent bg-(--chart-negative-1)/15 text-(--chart-negative-1)", better: "border-transparent bg-(--chart-positive-1)/15 text-(--chart-positive-1)", inconclusive: "text-muted-foreground" }

/** Resultado da comparação e os avisos que limitam a leitura. "Inconclusivo" não quer dizer que nada mudou. */
export function VerdictBadge({ verdict, alerts }: Pick<ComparisonDto, "verdict" | "alerts">) {
    const notes = verdict === "inconclusive" && alerts.length === 0 ? ["A diferença cabe na variação esperada para esta quantidade de medições."] : alerts
    return (
        <span className="inline-flex items-center gap-1.5">
            <Badge variant="outline" className={cn("whitespace-nowrap", VERDICT_TONE[verdict])}>
                {VERDICT_LABELS[verdict]}
            </Badge>
            {notes.length > 0 && <InfoTooltip label={`o resultado ${VERDICT_LABELS[verdict].toLowerCase()}`} text={notes.map((note) => <p key={note}>{note}</p>)} />}
        </span>
    )
}

function Cell({ before, after, delta }: { before: string; after: string; delta: string }) {
    return (
        <TableCell className="whitespace-nowrap tabular-nums">
            <span className="text-muted-foreground">{before}</span> → {after}
            <span className="block text-xs text-muted-foreground">{delta}</span>
        </TableCell>
    )
}

/** Antes e depois por operação, sempre com os valores absolutos e a base da taxa. */
export function ComparisonTable({ items, onOpen }: { items: readonly ComparisonRowDto[]; onOpen: (operation: string) => void }) {
    return (
        <Table>
            <TableHeader>
                <TableRow>
                    <TableHead>Operação</TableHead>
                    <TableHead>Medições</TableHead>
                    <TableHead>Taxa de erro</TableHead>
                    <TableHead>Tempo médio</TableHead>
                    <TableHead>Resultado</TableHead>
                </TableRow>
            </TableHeader>
            <TableBody>
                {items.map(({ operation, label, featureLabel, a, b, delta, verdict, alerts }) => (
                    <TableRow key={operation}>
                        <TableCell>
                            <OperationLink operation={operation} label={label} onOpen={onOpen} />
                            <span className="block text-xs text-muted-foreground">{featureLabel}</span>
                        </TableCell>
                        <Cell before={formatCount(a.count)} after={formatCount(b.count)} delta={formatRatio(delta.countRatio)} />
                        <Cell before={formatRate(a.errorRate)} after={formatRate(b.errorRate)} delta={`${formatErrors(a)} → ${formatErrors(b)}`} />
                        <Cell before={formatMs(a.averageMs)} after={formatMs(b.averageMs)} delta={formatMsDelta(delta.averageMs)} />
                        <TableCell>
                            <VerdictBadge verdict={verdict} alerts={alerts} />
                            {delta.errorRate !== null && delta.errorRate !== 0 && <span className="block text-xs text-muted-foreground">Erro: {formatPoints(delta.errorRate)}</span>}
                        </TableCell>
                    </TableRow>
                ))}
            </TableBody>
        </Table>
    )
}
