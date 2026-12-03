"use client"

import type { ReactNode } from "react"
import { motion } from "framer-motion"
import { AlertTriangle, ArrowRight, Eye, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { REVIEW_OUTCOME_LABELS } from "../../constants"
import { deviationSummary } from "../../progress"
import type { HumanReviewItem, SentinelReviewDto } from "../../types"
import { SentinelProgress } from "./DecisionList"
import { useSentinelNav } from "./SentinelNav"

/**
 * Card curto do Agente Sentinela na Saída da IA (OPE-249, dono em 03/12/2026): altura FIXA (não cresce com a
 * quantidade de trechos), só o resumo e "Ver no Sentinela". Os trechos, em linguagem natural, ficam só na aba
 * Sentinela. O skeleton usa a mesma classe.
 */
export const SENTINEL_SUMMARY_CARD_CLASS = "flex h-28 shrink-0 flex-col justify-between gap-1.5 overflow-hidden rounded-lg border bg-card p-3"

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

function OpenButton({ kind, id }: { kind: "triage" | "review"; id: string | null }) {
    const open = useSentinelNav()?.openSentinel
    if (!open || !id) return null
    return (
        <Button type="button" size="sm" variant="outline" className="h-7 shrink-0 gap-1.5 px-2 text-xs" onClick={() => open({ kind, id })}>
            Ver no Sentinela <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Button>
    )
}

function SummaryShell({ label, title, action, children, testId }: { label: string; title: ReactNode; action: ReactNode; children: ReactNode; testId: string }) {
    return (
        <motion.section initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} aria-label={label} data-testid={testId} className={SENTINEL_SUMMARY_CARD_CLASS}>
            <div className="flex min-w-0 items-center justify-between gap-2">
                <p className="flex min-w-0 items-center gap-1.5 truncate text-sm font-medium">{title}</p>
                {action}
            </div>
            {children}
        </motion.section>
    )
}

/** Card de resumo em carregamento: a mesma altura do card pronto (critério 7 da OPE-249). */
export function SentinelSummarySkeleton({ label = "Agente Sentinela avaliando" }: { label?: string }) {
    return (
        <div className={SENTINEL_SUMMARY_CARD_CLASS} aria-label={label} aria-busy data-testid="sentinel-summary-skeleton">
            <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-4 w-56" />
                <Skeleton className="h-7 w-28" />
            </div>
            <Skeleton className="h-3 w-3/4" />
            <Skeleton className="h-1.5 w-full" />
        </div>
    )
}

/** Resumo de uma conferência de desvios (`review` ausente = ainda carregando). `round` = posição na mesa (1, 2…). */
export function DeviationSummaryCard({ review, round }: { review: SentinelReviewDto | null; round: number | null }) {
    if (!review || review.state === "running") return <SentinelSummarySkeleton label="Agente Sentinela conferindo os desvios" />
    const roundLabel = `conferência${round ? ` #${round}` : ""}${review.scope === "fix" ? " (correção)" : ""}`
    const title = (
        <>
            <ShieldCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden />
            <span className="truncate">Agente Sentinela · {roundLabel}</span>
            {review.outcome && <span className="shrink-0 text-xs font-normal text-muted-foreground">· {REVIEW_OUTCOME_LABELS[review.outcome]}</span>}
        </>
    )
    const action = <OpenButton kind="review" id={review.id} />
    if (review.state === "failed")
        return (
            <SummaryShell label="Resumo do Agente Sentinela" title={title} action={action} testId="sentinel-summary">
                <p className="flex items-center gap-1.5 truncate text-xs text-amber-300" role="alert">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden /> Não conseguiu conferir os desvios. A mesa seguiu sem a conferência.
                </p>
                <span aria-hidden />
            </SummaryShell>
        )
    const summary = deviationSummary(review.hunks)
    const parts = [
        plural(summary.evaluated, "trecho avaliado", "trechos avaliados"),
        plural(summary.approved, "aprovado", "aprovados"),
        summary.changed ? plural(summary.changed, "pede mudança", "pedem mudança") : null,
        `${summary.pending} para decidir`,
        summary.topScore !== null ? `maior nota ${summary.topScore}%` : null,
    ].filter(Boolean)
    return (
        <SummaryShell label="Resumo do Agente Sentinela" title={title} action={action} testId="sentinel-summary">
            <p className="truncate text-xs text-muted-foreground" title={parts.join(" · ")}>
                {parts.join(" · ")}
            </p>
            {summary.deviations > 0 ? (
                <SentinelProgress done={summary.deviations - summary.pending} total={summary.deviations} label="desvios decididos" />
            ) : (
                <p className="truncate text-xs text-muted-foreground">Nenhum desvio do plano aprovado.</p>
            )}
        </SummaryShell>
    )
}

/**
 * "Revisão humana" na mesa (OPE-232, D5) em versão curta (OPE-249, P1): quantos trechos o Sentinela marcou para o
 * dono ler, sem arquivo/linha; a lista completa fica na aba Sentinela.
 */
export function HumanReviewSummaryCard({ items, reviewId, className }: { items: readonly HumanReviewItem[]; reviewId: string | null; className?: string }) {
    if (!items.length) return null
    const deviations = items.filter((item) => item.deviation).length
    const topScore = Math.max(...items.map((item) => item.score))
    const parts = [plural(items.length, "trecho marcado para você ler", "trechos marcados para você ler"), deviations ? plural(deviations, "desvio aprovado", "desvios aprovados") : null, `maior nota ${topScore}%`].filter(Boolean)
    return (
        <div className={cn("shrink-0", className)}>
            <SummaryShell
                label="Revisão humana"
                testId="human-review-summary"
                title={
                    <>
                        <Eye className="h-4 w-4 shrink-0 text-primary" aria-hidden /> <span className="truncate">Revisão humana</span>
                    </>
                }
                action={<OpenButton kind="review" id={reviewId} />}
            >
                <p className="truncate text-xs text-muted-foreground" title={parts.join(" · ")}>
                    {parts.join(" · ")}
                </p>
                <p className="truncate text-xs text-muted-foreground">O que o plano previa, o que foi feito e o efeito de cada trecho estão na aba Sentinela.</p>
            </SummaryShell>
        </div>
    )
}
