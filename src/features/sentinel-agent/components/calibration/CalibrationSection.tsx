"use client"

import { useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import { FlaskConical, Loader2, Play, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field } from "@/components/ui/field"
import { FORM_GRID_WIDE } from "@/components/ui/form-grid"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleCard } from "@/components/ui/toggle-card"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { CALIBRATION_SAMPLE_MAX, CALIBRATION_STATE_LABELS } from "../../constants"
import { calibrationStartSchema, DEFAULT_CALIBRATION_START, type CalibrationStartInput } from "../../schemas"
import { useCalibrationAction, useCalibrationEstimate, useCalibrations, useSentinelRealtime } from "../../hooks/useSentinel"
import { SentinelProgress } from "../workbench/DecisionList"
import type { CalibrationDto } from "../../types"
import { CalibrationReportView } from "./CalibrationReport"

const usd = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD", maximumFractionDigits: 2 })

/**
 * Calibração do Agente Sentinela (OPE-232, D4 — na aba de configuração e na página do agente): roda a triagem e a
 * conferência de desvios sobre planos e PRs antigos SEM mexer nas mesas e compara com o que o dono fez. Rodar,
 * progresso, cancelar, histórico e relatório, com um limiar sugerido por execução (OPE-248).
 */

/** Resumo de uma calibração no histórico: sugestões e limiares aplicados de cada execução (OPE-248). */
export function calibrationHistoryLabel(item: Pick<CalibrationDto, "report" | "appliedThresholds">): string {
    const parts: string[] = []
    const suggested = item.report?.suggested
    if (suggested && (suggested.triage.threshold !== null || suggested.review.threshold !== null)) parts.push(`sugerido: triagem ${suggested.triage.threshold ?? "—"}% · conferência ${suggested.review.threshold ?? "—"}%`)
    const applied = [item.appliedThresholds.triage !== null ? `triagem ${item.appliedThresholds.triage}%` : null, item.appliedThresholds.review !== null ? `conferência ${item.appliedThresholds.review}%` : null].filter(Boolean)
    if (applied.length) parts.push(`aplicado: ${applied.join(" · ")}`)
    return parts.join(" · ")
}
export function CalibrationSection() {
    useSentinelRealtime()
    const list = useCalibrations()
    const action = useCalibrationAction()
    const [params, setParams] = useState<CalibrationStartInput>(DEFAULT_CALIBRATION_START)
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const valid = calibrationStartSchema.safeParse(params)
    const estimate = useCalibrationEstimate(params, valid.success)
    if (list.isPending) return <Skeleton className="h-72 w-full" />
    if (list.isError) return <ErrorState title="Não foi possível carregar as calibrações" onRetry={() => void list.refetch()} />
    const items = list.data
    const running = items.find((item) => item.state === "queued" || item.state === "running") ?? null
    const selected = items.find((item) => item.id === selectedId) ?? items.find((item) => item.state === "done") ?? null
    return (
        <div className="space-y-6">
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Rodar uma calibração</CardTitle>
                    <CardDescription>Avalia planos e PRs antigos e compara com o que aconteceu: planos que você pediu para revisar e trechos com achado bloqueante do Adversário. Nenhuma mesa é alterada; só há consumo de IA.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className={FORM_GRID_WIDE}>
                        <Field id="sentinel-calibration-sample" label="Mesas por amostra" error={valid.success ? undefined : valid.error.issues.find((issue) => issue.path[0] === "sampleSize")?.message}>
                            <Input id="sentinel-calibration-sample" type="number" min={1} max={CALIBRATION_SAMPLE_MAX} value={params.sampleSize} onChange={(event) => setParams({ ...params, sampleSize: Number(event.target.value) })} />
                        </Field>
                        <ToggleCard id="sentinel-calibration-plans" checked={params.plans} onCheckedChange={(plans) => setParams({ ...params, plans })} label="Planos" description="As mesas mais recentes com plano (até 4 versões por mesa)." onLabel="Sim" offLabel="Não" />
                        <ToggleCard id="sentinel-calibration-deviations" checked={params.deviations} onCheckedChange={(deviations) => setParams({ ...params, deviations })} label="Desvios" description="As mesas mais recentes com PR mergeado (diff pelo GitHub)." onLabel="Sim" offLabel="Não" />
                    </div>
                    <p className="text-xs text-muted-foreground" aria-live="polite">
                        {estimate.data ? `Estimativa: ${estimate.data.plans} versão(ões) de plano e ${estimate.data.mesas} PR(s), cerca de ${estimate.data.calls} chamada(s) de IA.` : valid.success ? "Calculando a estimativa…" : "Escolha planos, desvios ou os dois."}
                    </p>
                    <div className="flex justify-end gap-2">
                        {running ? (
                            <Button type="button" variant="outline" className="gap-1.5" disabled={action.isPending} onClick={() => action.mutate({ kind: "cancel", id: running.id })}>
                                <Square className="h-4 w-4" aria-hidden /> Cancelar
                            </Button>
                        ) : (
                            <Button type="button" className="gap-1.5" disabled={action.isPending || !valid.success} onClick={() => action.mutate({ kind: "start", input: params })}>
                                {action.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />} Rodar calibração
                            </Button>
                        )}
                    </div>
                    <AnimatePresence initial={false}>
                        {running && (
                            <motion.div key={running.id} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="space-y-1 overflow-hidden">
                                <SentinelProgress done={running.progress.done} total={running.progress.total} label="avaliadas" />
                                <p className="text-xs text-muted-foreground">
                                    {CALIBRATION_STATE_LABELS[running.state]}
                                    {running.progress.step ? ` · ${running.progress.step}` : ""} · {usd.format(running.costUsd)}
                                </p>
                            </motion.div>
                        )}
                    </AnimatePresence>
                </CardContent>
            </Card>
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Histórico</CardTitle>
                    <CardDescription>As 20 calibrações mais recentes. Escolha uma concluída para ver o relatório.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    {!items.length ? (
                        <EmptyState icon={FlaskConical} title="Nenhuma calibração ainda" description="Rode a primeira para descobrir o limiar que separa o que pede o dono do ruído." />
                    ) : (
                        <ul className="divide-y rounded-lg border">
                            {items.map((item) => (
                                <li key={item.id}>
                                    <button type="button" disabled={item.state !== "done"} onClick={() => setSelectedId(item.id)} className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted/40 disabled:cursor-default disabled:hover:bg-transparent" aria-pressed={selected?.id === item.id}>
                                        <span>{format(new Date(item.createdAt), "dd/MM/yyyy HH:mm", { locale: ptBR })}</span>
                                        <span className="text-xs text-muted-foreground">
                                            {CALIBRATION_STATE_LABELS[item.state]}
                                            {calibrationHistoryLabel(item) ? ` · ${calibrationHistoryLabel(item)}` : ""}
                                            {item.error ? ` · ${item.error}` : ""} · {usd.format(item.costUsd)}
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    {selected?.report && <CalibrationReportView calibration={selected} pending={action.isPending} onApply={(threshold, execution) => action.mutate({ kind: "apply", id: selected.id, threshold, execution })} />}
                </CardContent>
            </Card>
        </div>
    )
}
