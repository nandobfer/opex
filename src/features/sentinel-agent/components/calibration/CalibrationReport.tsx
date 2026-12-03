"use client"

import { motion } from "framer-motion"
import { CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { SENTINEL_EXECUTION_LABELS, SENTINEL_EXECUTIONS, type SentinelExecution } from "../../constants"
import type { CalibrationDto } from "../../types"

const pct = (value: number | null) => (value === null ? "—" : `${Math.round(value * 100)}%`)

const APPLY_LABELS: Record<SentinelExecution, string> = { triage: "Usar como limiar da triagem", review: "Usar como limiar da conferência" }

/**
 * Relatório de uma calibração: tabela por limiar e, por execução (OPE-248), o limiar sugerido com o motivo e "Usar como
 * limiar da triagem" / "Usar como limiar da conferência", cada um gravando só o seu.
 */
export function CalibrationReportView({ calibration, pending, onApply }: { calibration: CalibrationDto; pending: boolean; onApply: (threshold: number, execution: SentinelExecution) => void }) {
    const report = calibration.report!
    const triageSuggested = report.suggested.triage.threshold
    const reviewSuggested = report.suggested.review.threshold
    return (
        <motion.section key={calibration.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="space-y-3" aria-label="Relatório da calibração">
            <p className="text-sm">
                {report.plans.evaluated} versão(ões) de plano ({report.plans.revised} revisada(s), {report.plans.approved} aprovada(s) sem revisão) e {report.deviations.hunks} trecho(s) de {report.deviations.mesas} PR(s) ({report.deviations.withFindings} com achado bloqueante).
                {report.plans.failed + report.deviations.failed > 0 && <span className="text-muted-foreground"> {report.plans.failed + report.deviations.failed} item(ns) não avaliado(s).</span>}
            </p>
            <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-xs">
                    <thead className="bg-muted/40 text-muted-foreground">
                        <tr>
                            <th className="px-2 py-1.5 text-left font-medium">Limiar</th>
                            <th className="px-2 py-1.5 text-right font-medium">Revisados com decisão</th>
                            <th className="px-2 py-1.5 text-right font-medium">Aprovados com decisão</th>
                            <th className="px-2 py-1.5 text-right font-medium">Decisões por plano</th>
                            <th className="px-2 py-1.5 text-right font-medium">Trechos com achado marcados</th>
                            <th className="px-2 py-1.5 text-right font-medium">Trechos sem achado marcados</th>
                        </tr>
                    </thead>
                    <tbody>
                        {report.rows.map((row) => (
                            <tr key={row.threshold} className={cn("border-t", (row.threshold === triageSuggested || row.threshold === reviewSuggested) && "bg-primary/10")}>
                                <td className="px-2 py-1.5 font-medium">
                                    {row.threshold}%{row.threshold === triageSuggested && <span className="ml-1 text-primary">· triagem</span>}
                                    {row.threshold === reviewSuggested && <span className="ml-1 text-primary">· conferência</span>}
                                </td>
                                <td className="px-2 py-1.5 text-right">{pct(row.planRecall)}</td>
                                <td className="px-2 py-1.5 text-right">{pct(row.planNoise)}</td>
                                <td className="px-2 py-1.5 text-right">{row.decisionsPerPlan ?? "—"}</td>
                                <td className="px-2 py-1.5 text-right">{pct(row.deviationRecall)}</td>
                                <td className="px-2 py-1.5 text-right">{pct(row.deviationNoise)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                {report.notes.map((note) => (
                    <li key={note}>{note}</li>
                ))}
            </ul>
            <div className="space-y-2">
                {SENTINEL_EXECUTIONS.map((execution) => {
                    const suggestion = report.suggested[execution]
                    const applied = calibration.appliedThresholds[execution]
                    return (
                        <div key={execution} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border p-3" data-testid={`calibration-suggestion-${execution}`}>
                            <div className="min-w-0 flex-1 space-y-0.5">
                                <p className="text-sm font-medium">
                                    {SENTINEL_EXECUTION_LABELS[execution]}: {suggestion.threshold !== null ? `limiar sugerido ${suggestion.threshold}%` : "sem sugestão"}
                                </p>
                                <p className="text-xs text-muted-foreground">{suggestion.reason}</p>
                                {applied !== null && (
                                    <span className="inline-flex items-center gap-1 text-xs text-emerald-300">
                                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Limiar de {applied}% aplicado na {SENTINEL_EXECUTION_LABELS[execution].toLowerCase()}
                                    </span>
                                )}
                            </div>
                            {suggestion.threshold !== null && (
                                <Button type="button" size="sm" disabled={pending} onClick={() => onApply(suggestion.threshold!, execution)}>
                                    {APPLY_LABELS[execution]}
                                </Button>
                            )}
                        </div>
                    )
                })}
            </div>
        </motion.section>
    )
}
