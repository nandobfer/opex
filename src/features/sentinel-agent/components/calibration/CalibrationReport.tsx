"use client"

import { motion } from "framer-motion"
import { CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { CalibrationDto } from "../../types"

const pct = (value: number | null) => (value === null ? "—" : `${Math.round(value * 100)}%`)

/** Relatório de uma calibração: tabela por limiar, limiar sugerido com o motivo e "Usar como limiar padrão". */
export function CalibrationReportView({ calibration, pending, onApply }: { calibration: CalibrationDto; pending: boolean; onApply: (threshold: number) => void }) {
    const report = calibration.report!
    const suggested = report.suggestedThreshold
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
                            <tr key={row.threshold} className={cn("border-t", row.threshold === suggested && "bg-primary/10")}>
                                <td className="px-2 py-1.5 font-medium">
                                    {row.threshold}%{row.threshold === suggested && <span className="ml-1 text-primary">· sugerido</span>}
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
            <p className="text-xs text-muted-foreground">{report.reason}</p>
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                {report.notes.map((note) => (
                    <li key={note}>{note}</li>
                ))}
            </ul>
            {suggested !== null && (
                <div className="flex items-center justify-end gap-2">
                    {calibration.appliedThreshold !== null && (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-300">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Limiar de {calibration.appliedThreshold}% aplicado
                        </span>
                    )}
                    <Button type="button" size="sm" disabled={pending} onClick={() => onApply(suggested)}>
                        Usar {suggested}% como limiar padrão
                    </Button>
                </div>
            )}
        </motion.section>
    )
}
