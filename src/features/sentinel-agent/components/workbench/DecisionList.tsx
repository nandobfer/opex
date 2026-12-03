"use client"

import { AnimatePresence, motion } from "framer-motion"
import { AlertTriangle, History, ShieldCheck } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { TRIAGE_OUTCOME_LABELS } from "../../constants"
import { decisionCounts, triageCoverageNote } from "../../progress"
import type { ModelSwitch, SentinelTriageDto } from "../../types"
import { useAnswerDecision } from "../../hooks/useSentinel"
import { DecisionCard } from "./DecisionCard"
import { EvaluationMeta } from "./EvaluationMeta"
import { useSentinelNav } from "./SentinelNav"

/** Barra de progresso animada ("2 de 5 decididas"). */
export function SentinelProgress({ done, total, label }: { done: number; total: number; label: string }) {
    const ratio = total ? done / total : 1
    return (
        <div className="space-y-1">
            <p className="text-xs text-muted-foreground" aria-live="polite">
                {done} de {total} {label}
            </p>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
                <motion.div className="h-full rounded-full bg-primary" initial={false} animate={{ width: `${Math.round(ratio * 100)}%` }} transition={{ duration: 0.25 }} />
            </div>
        </div>
    )
}

/** O que ficou sem avaliar (F4 da revisão adversária): aviso visível no topo da lista, nunca em silêncio. */
export function CoverageNotice({ note }: { note: string | null }) {
    if (!note) return null
    return (
        <p className="flex items-start gap-1.5 text-xs text-amber-300" role="status">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {note}
        </p>
    )
}

/** Trocas de modelo pela corrente de fallback (D12) no topo da avaliação: "Redator: X falhou (motivo); usou Y". */
export function ModelSwitchesNote({ switches }: { switches: readonly ModelSwitch[] }) {
    if (!switches.length) return null
    return (
        <ul className="space-y-0.5 text-xs text-muted-foreground" aria-label="Trocas de modelo">
            {switches.map((change) => (
                <li key={`${change.part}-${change.from}-${change.to}`}>
                    {change.part === "writer" ? "Redator" : "Nota"}: {change.from} falhou ({change.reason}); usou {change.to}
                </li>
            ))}
        </ul>
    )
}

/** Skeleton com a estrutura da lista de decisões (topo + cards). */
export function DecisionListSkeleton() {
    return (
        <div className="space-y-3" data-testid="sentinel-decisions-skeleton">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-64" />
            <Skeleton className="h-1.5 w-full" />
            {[0, 1].map((index) => (
                <div key={index} className="space-y-3 rounded-xl border p-4">
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-4 w-1/3" />
                    <Skeleton className="h-12 w-full" />
                    <div className="grid gap-2 sm:grid-cols-2">
                        <Skeleton className="h-14 w-full" />
                        <Skeleton className="h-14 w-full" />
                    </div>
                </div>
            ))}
        </div>
    )
}

/**
 * Decisões do dono de uma triagem do plano (OPE-232): topo com o progresso e "Pede sua decisão", os cards e o
 * que foi reaproveitado de versões anteriores. Interativa só na triagem vigente com a mesa em "Plano pronto".
 */
export function DecisionList({ workbenchId, triage, interactive, compact = false }: { workbenchId: string; triage: SentinelTriageDto; interactive: boolean; compact?: boolean }) {
    const answer = useAnswerDecision(workbenchId)
    const nav = useSentinelNav()
    if (triage.state === "running") return <DecisionListSkeleton />
    if (triage.state === "failed")
        return (
            <p className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-amber-300" role="alert">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> O Agente Sentinela não conseguiu fazer a triagem do plano v{triage.planVersion}
                {triage.error ? ` (${triage.error})` : ""}. A mesa seguiu sem ela.
            </p>
        )
    const counts = decisionCounts(triage.items)
    const decisions = triage.items.filter((item) => item.decision && item.decision.status !== "reused")
    const reused = triage.items.filter((item) => item.decidedIn !== null || item.decision?.status === "reused")
    return (
        <section className="space-y-3" aria-label={`Decisões do Agente Sentinela no plano v${triage.planVersion}`}>
            <div className={cn("space-y-2 rounded-lg border bg-muted/20 p-3", compact && "p-2.5")}>
                <p className="flex items-center gap-2 text-sm font-medium">
                    <ShieldCheck className="h-4 w-4 text-primary" aria-hidden /> Agente Sentinela · plano v{triage.planVersion}
                    {triage.outcome && <span className="text-xs font-normal text-muted-foreground">· {TRIAGE_OUTCOME_LABELS[triage.outcome]}</span>}
                </p>
                <EvaluationMeta execution="triage" evaluation={triage} />
                {counts.total > 0 ? (
                    <>
                        <p className="text-xs text-muted-foreground">
                            Pede sua decisão: {counts.pending} sem resposta{counts.differs ? ` · ${counts.differs} muda(m) o plano` : ""}
                        </p>
                        <SentinelProgress done={counts.decided} total={counts.total} label="decididas" />
                    </>
                ) : (
                    <p className="text-xs text-muted-foreground">Nada pede sua decisão neste plano ({triage.items.length} item(ns) avaliado(s)).</p>
                )}
                <CoverageNotice note={triageCoverageNote(triage.coverage)} />
                <ModelSwitchesNote switches={triage.modelSwitches ?? []} />
            </div>
            <AnimatePresence initial={false}>
                {decisions.map((item) => (
                    <DecisionCard
                        key={item.decision!.id}
                        item={item}
                        decision={item.decision!}
                        threshold={triage.threshold}
                        interactive={interactive}
                        pending={answer.isPending}
                        onAnswer={(value) => answer.mutate({ triageId: triage.id, decisionId: item.decision!.id, answer: value })}
                        onOpenPlan={nav ? () => nav.openPlan({ version: triage.planVersion, start: item.start, end: item.end }) : null}
                    />
                ))}
            </AnimatePresence>
            {reused.length > 0 && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <History className="h-3.5 w-3.5" aria-hidden /> {reused.length} item(ns) já decidido(s) em versões anteriores do plano (não perguntados de novo).
                </p>
            )}
        </section>
    )
}
