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
import { useSentinelNav } from "./SentinelNav"

/**
 * Card curto do Agente Sentinela na Saída da IA (OPE-249, dono em 03/12/2026): altura FIXA (não cresce com a
 * quantidade de trechos), só o resumo e "Ver no Sentinela". Os trechos, em linguagem natural, ficam só na aba
 * Sentinela. O skeleton usa a mesma classe. É um contêiner (`@container`): os indicadores ficam em células de uma
 * grade que muda de colunas pela largura do card, sem cortar nenhum número no celular.
 */
export const SENTINEL_SUMMARY_CARD_CLASS = "@container flex h-32 shrink-0 flex-col justify-between gap-1.5 overflow-hidden rounded-lg border bg-card p-3"

/** Grade dos indicadores: 2 colunas no card estreito, 3 a partir de 28rem e todas numa linha a partir de 42rem. */
export const SENTINEL_SUMMARY_GRID_CLASS = "grid grid-cols-2 gap-x-3 gap-y-0.5 @md:grid-cols-3 @2xl:grid-cols-5"

interface Indicator {
    label: string
    value: string
}

const pct = (score: number | null) => (score === null ? "—" : `${score}%`)

function OpenButton({ kind, id }: { kind: "triage" | "review"; id: string | null }) {
    const open = useSentinelNav()?.openSentinel
    if (!open || !id) return null
    return (
        <Button type="button" size="sm" variant="outline" className="h-7 shrink-0 gap-1.5 px-2 text-xs" onClick={() => open({ kind, id })}>
            Ver no Sentinela <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Button>
    )
}

function Indicators({ items }: { items: readonly Indicator[] }) {
    return (
        <dl className={SENTINEL_SUMMARY_GRID_CLASS}>
            {items.map((item) => (
                <div key={item.label} className="flex min-w-0 items-baseline gap-1 text-xs" data-indicator={item.label}>
                    <dt className="text-muted-foreground">{item.label}</dt>
                    <dd className="font-medium tabular-nums text-foreground">{item.value}</dd>
                </div>
            ))}
        </dl>
    )
}

function ProgressBar({ done, total }: { done: number; total: number }) {
    const ratio = total ? done / total : 1
    return (
        <div className="h-1.5 shrink-0 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`${done} de ${total} desvios decididos`} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
            <motion.div className="h-full rounded-full bg-primary" initial={false} animate={{ width: `${Math.round(ratio * 100)}%` }} transition={{ duration: 0.25 }} />
        </div>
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

/** Card de resumo em carregamento: a mesma altura e a mesma grade do card pronto (critério 7 da OPE-249). */
export function SentinelSummarySkeleton({ label = "Agente Sentinela avaliando" }: { label?: string }) {
    return (
        <div className={SENTINEL_SUMMARY_CARD_CLASS} aria-label={label} aria-busy data-testid="sentinel-summary-skeleton">
            <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-4 w-48 max-w-[60%]" />
                <Skeleton className="h-7 w-28" />
            </div>
            <div className={SENTINEL_SUMMARY_GRID_CLASS}>
                {[0, 1, 2, 3, 4].map((index) => (
                    <Skeleton key={index} className="my-0.5 h-3 w-20" />
                ))}
            </div>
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
                <p className="line-clamp-2 flex items-start gap-1.5 text-xs text-amber-300" role="alert">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> Não conseguiu conferir os desvios. A mesa seguiu sem a conferência.
                </p>
                <span aria-hidden />
            </SummaryShell>
        )
    const summary = deviationSummary(review.hunks)
    // Todas as células sempre presentes (mesmo com zero): o leiaute não muda com a quantidade de desvios.
    const indicators: Indicator[] = [
        { label: "Avaliados", value: String(summary.evaluated) },
        { label: "Aprovados", value: String(summary.approved) },
        { label: "Pedem mudança", value: String(summary.changed) },
        { label: "Para decidir", value: String(summary.pending) },
        { label: "Maior nota", value: pct(summary.topScore) },
    ]
    return (
        <SummaryShell label="Resumo do Agente Sentinela" title={title} action={action} testId="sentinel-summary">
            <Indicators items={indicators} />
            {summary.deviations > 0 ? <ProgressBar done={summary.deviations - summary.pending} total={summary.deviations} /> : <p className="truncate text-xs text-muted-foreground">Nenhum desvio do plano aprovado.</p>}
        </SummaryShell>
    )
}

/**
 * "Revisão humana" na mesa (OPE-232, D5) em versão curta (OPE-249, P1): quantos trechos o Sentinela marcou para o
 * dono ler, sem arquivo/linha; a lista completa fica na aba Sentinela. Aprovado só o desvio que o dono manteve ou que
 * veio de uma aprovação anterior; o resto foi só sinalizado (ex.: modo Só sinalizar).
 */
export function HumanReviewSummaryCard({ items, reviewId, className }: { items: readonly HumanReviewItem[]; reviewId: string | null; className?: string }) {
    if (!items.length) return null
    const approved = items.filter((item) => item.deviation && item.approved).length
    const flagged = items.filter((item) => item.deviation && !item.approved).length
    const indicators: Indicator[] = [
        { label: "Trechos para ler", value: String(items.length) },
        { label: "Desvios aprovados", value: String(approved) },
        { label: "Desvios sinalizados", value: String(flagged) },
        { label: "Maior nota", value: pct(Math.max(...items.map((item) => item.score))) },
    ]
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
                <Indicators items={indicators} />
                <p className="truncate text-xs text-muted-foreground">O que o plano previa, o que foi feito e o efeito de cada trecho estão na aba Sentinela.</p>
            </SummaryShell>
        </div>
    )
}
