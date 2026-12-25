"use client"

import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { VERDICT_LABELS } from "@/features/observability/components/ComparisonTable"
import { formatCount } from "@/features/observability/format"
import { useWithReturn } from "@/features/observability/hooks/useWithReturn"
import { COVERAGE_LABELS } from "@/features/observability/logic/coverage"
import { factPath, formatExactWindow, formatFactValue } from "../../format"
import type { FactDto } from "../../types"

const outOf = (denominator: number | null) => (denominator === null ? "" : ` em ${formatCount(denominator)} medições`)

/** Uma medição usada na análise. O link repete a consulta na observabilidade; `expired` = o original já não está inteiro lá. */
export function FactItem({ fact, code, expired }: { fact: FactDto; code?: string; expired?: "partial" | "full" }) {
    const { id, label, value, unit, denominator, reference, verdict, window, coverage, sampling, approximate, gaps } = fact
    const withReturn = useWithReturn()
    return (
        <div className="space-y-1 py-2.5 text-sm">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-mono text-xs text-muted-foreground">{id}</span>
                <Link href={withReturn(factPath(fact))} className="min-w-0 break-words font-medium hover:underline">
                    {label}
                </Link>
                {verdict && <Badge variant="outline">{VERDICT_LABELS[verdict]}</Badge>}
            </div>
            <p className="tabular-nums">
                {approximate && value !== null && "Cerca de "}
                {value === null ? "Sem medição" : formatFactValue(value, unit)}
                {outOf(denominator)}
                {reference && (
                    <span className="text-muted-foreground">
                        {" · "}
                        {reference.view ? (
                            <Link href={withReturn(factPath({ ...fact, view: reference.view }))} className="hover:underline">
                                {reference.label}
                            </Link>
                        ) : (
                            reference.label
                        )}
                        : {formatFactValue(reference.value, unit)}
                        {outOf(reference.denominator)}
                    </span>
                )}
            </p>
            <p className="break-words text-xs text-muted-foreground">
                {[code ?? "Nível do épico", formatExactWindow(window), COVERAGE_LABELS[coverage.state], sampling !== null && sampling < 1 ? `amostra de ${Math.round(sampling * 100)}%` : null, expired === "full" ? "original expirado: cópia guardada na análise" : null, expired === "partial" ? "original expirado em parte: cópia guardada na análise" : null].filter(Boolean).join(" · ")}
            </p>
            {gaps.map((gap) => (
                <p key={gap} className="text-xs text-(--chart-negative-3)">
                    {gap}
                </p>
            ))}
        </div>
    )
}
