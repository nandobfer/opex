"use client"

import { AnimatePresence } from "framer-motion"
import { AlertTriangle, ShieldCheck } from "lucide-react"
import { DEVIATION_MODE_LABELS, REVIEW_OUTCOME_LABELS } from "../../constants"
import { deviationCounts, deviationsOf, ownerFacingReason, reviewCoverageNote, unreviewedSentence } from "../../progress"
import type { SentinelReviewDto } from "../../types"
import { useAnswerDeviation } from "../../hooks/useSentinel"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { CoverageNotice, ModelSwitchesNote, SentinelProgress } from "./DecisionList"
import { DEVIATION_CARD_CLASS, DeviationCard } from "./DeviationCard"
import { DEVIATION_EXPLANATION_CLASS } from "./DeviationExplanation"
import { EvaluationMeta } from "./EvaluationMeta"
import { scoreTone } from "./SentinelBadges"

/** Skeleton com a estrutura da lista de desvios: topo e cards com a explicação e as opções (OPE-238; sem código desde a OPE-249). */
export function DeviationListSkeleton() {
    return (
        <div className="space-y-3" data-testid="sentinel-deviations-skeleton">
            <div className="space-y-2 rounded-lg border p-3">
                <Skeleton className="h-4 w-56" />
                <Skeleton className="h-3 w-64" />
                <Skeleton className="h-1.5 w-full" />
            </div>
            {[0, 1].map((index) => (
                <div key={index} className={DEVIATION_CARD_CLASS}>
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-4 w-1/3" />
                    <Skeleton className="h-3 w-1/2" />
                    <div className={DEVIATION_EXPLANATION_CLASS}>
                        <div className="space-y-2">
                            {[0, 1, 2].map((line) => (
                                <div key={line} className="space-y-1">
                                    <Skeleton className="h-3 w-24" />
                                    <Skeleton className="h-4 w-full" />
                                </div>
                            ))}
                        </div>
                    </div>
                    <Skeleton className="h-9 w-full" />
                </div>
            ))}
        </div>
    )
}

/**
 * Desvios de uma conferência (OPE-232): topo com "N de M decididos", os cards dos desvios e os trechos só
 * sinalizados (previstos no plano, de nota alta). Interativa só na conferência vigente com a mesa em "Desvios
 * para decidir". Desde a OPE-249 vive só na aba Sentinela e sem arquivo/linha: o dono lê a linguagem natural.
 */
export function DeviationList({ workbenchId, review, interactive }: { workbenchId: string; review: SentinelReviewDto; interactive: boolean }) {
    const answer = useAnswerDeviation(workbenchId)
    if (review.state === "running") return <DeviationListSkeleton />
    if (review.state === "failed")
        return (
            <p className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-amber-300" role="alert">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> O Agente Sentinela não conseguiu conferir os desvios{review.error ? ` (${review.error})` : ""}. A mesa seguiu sem a conferência.
            </p>
        )
    const counts = deviationCounts(review.hunks)
    const deviations = deviationsOf(review.hunks)
    const flagged = review.hunks.filter((hunk) => hunk.cls === "flag")
    const unscored = review.hunks.filter((hunk) => hunk.score === null && hunk.cls !== "deviation")
    const unreviewed = unreviewedSentence(unscored.length, review.coverage.unreadableFiles.length)
    // Todos os arquivos da rodada: o motivo de um trecho pode citar outro arquivo do diff (OPE-249).
    const files = [...new Set([...review.hunks.map((hunk) => hunk.file), ...review.coverage.unreadableFiles])]
    return (
        <section className="space-y-3" aria-label="Desvios do que o dono decidiu">
            <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <ShieldCheck className="h-4 w-4 text-primary" aria-hidden /> Agente Sentinela · {review.scope === "fix" ? "correção" : "implementação"}
                    {review.outcome && <span className="text-xs font-normal text-muted-foreground">· {REVIEW_OUTCOME_LABELS[review.outcome]}</span>}
                    <span className="text-xs font-normal text-muted-foreground">· modo {DEVIATION_MODE_LABELS[review.mode].label}</span>
                </p>
                <EvaluationMeta execution="review" evaluation={review} />
                {counts.deviations > 0 ? (
                    <SentinelProgress done={counts.deviations - counts.pending} total={counts.deviations} label="decididos" />
                ) : (
                    <p className="text-xs text-muted-foreground">Nenhum desvio do que você decidiu ({counts.hunks} trecho(s) avaliado(s){review.truncated ? ", diff grande agrupado por arquivo" : ""}).</p>
                )}
                <CoverageNotice note={reviewCoverageNote(review.coverage, review.truncated)} />
                <ModelSwitchesNote switches={review.modelSwitches ?? []} />
            </div>
            <AnimatePresence initial={false}>
                {deviations.map((hunk, index) => (
                    <DeviationCard
                        key={hunk.id}
                        hunk={hunk}
                        position={{ index: index + 1, total: deviations.length }}
                        files={files}
                        threshold={review.threshold}
                        interactive={interactive}
                        pending={answer.isPending}
                        onAnswer={(value) => answer.mutate({ reviewId: review.id, deviationId: hunk.id, answer: value })}
                    />
                ))}
            </AnimatePresence>
            {unreviewed && (
                <div className="space-y-1 rounded-lg border border-amber-500/40 p-3">
                    <p className="text-xs font-medium">Não avaliados: confira você mesmo</p>
                    <p className="text-xs text-muted-foreground">{unreviewed}</p>
                </div>
            )}
            {flagged.length > 0 && (
                <div className="space-y-1 rounded-lg border p-3">
                    <p className="text-xs font-medium">Previstos no plano, com nota alta (Revisão humana)</p>
                    <ul className="space-y-1 text-xs text-muted-foreground">
                        {flagged.map((hunk) => (
                            <li key={hunk.id} className="flex items-start gap-2">
                                <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 font-medium", scoreTone(hunk.score, review.threshold))}>{hunk.score}%</span>
                                <span>{ownerFacingReason(hunk.reason, files) ?? "O Agente Sentinela não registrou o motivo."}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </section>
    )
}
