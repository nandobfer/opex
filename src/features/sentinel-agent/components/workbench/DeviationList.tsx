"use client"

import { AnimatePresence } from "framer-motion"
import { AlertTriangle, ShieldCheck } from "lucide-react"
import { DEVIATION_MODE_LABELS, REVIEW_OUTCOME_LABELS } from "../../constants"
import { hunkLines } from "../../diff"
import { deviationCounts, deviationsOf, reviewCoverageNote } from "../../progress"
import type { SentinelReviewDto } from "../../types"
import { useAnswerDeviation } from "../../hooks/useSentinel"
import { Skeleton } from "@/components/ui/skeleton"
import { CoverageNotice, ModelSwitchesNote, SentinelProgress } from "./DecisionList"
import { DEVIATION_CARD_CLASS, DeviationCard } from "./DeviationCard"
import { DEVIATION_EXPLANATION_CLASS } from "./DeviationExplanation"
import { EvaluationMeta } from "./EvaluationMeta"

/** Skeleton com a estrutura da lista de desvios: topo e cards com a explicação, "Ver código" e as opções (OPE-238). */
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
                    <Skeleton className="h-3 w-20" />
                    <Skeleton className="h-9 w-full" />
                </div>
            ))}
        </div>
    )
}

/**
 * Desvios de uma conferência (OPE-232): topo com "N de M decididos", os cards dos desvios e os trechos só
 * sinalizados (previstos no plano, de nota alta). Interativa só na conferência vigente com a mesa em "Desvios
 * para decidir".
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
                {deviations.map((hunk) => (
                    <DeviationCard
                        key={hunk.id}
                        hunk={hunk}
                        threshold={review.threshold}
                        interactive={interactive}
                        pending={answer.isPending}
                        onAnswer={(value) => answer.mutate({ reviewId: review.id, deviationId: hunk.id, answer: value })}
                    />
                ))}
            </AnimatePresence>
            {(unscored.length > 0 || review.coverage.unreadableFiles.length > 0) && (
                <div className="space-y-1 rounded-lg border border-amber-500/40 p-3">
                    <p className="text-xs font-medium">Não avaliados: confira você mesmo</p>
                    <ul className="space-y-0.5 text-xs text-muted-foreground">
                        {unscored.map((hunk) => (
                            <li key={hunk.id}>
                                <span className="font-mono">{hunk.file}</span> · {hunkLines(hunk)} · sem nota
                            </li>
                        ))}
                        {review.coverage.unreadableFiles.map((file) => (
                            <li key={`unreadable-${file}`}>
                                <span className="font-mono">{file}</span> · diff não lido
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {flagged.length > 0 && (
                <div className="space-y-1 rounded-lg border p-3">
                    <p className="text-xs font-medium">Previstos no plano, com nota alta (Revisão humana)</p>
                    <ul className="space-y-0.5 text-xs text-muted-foreground">
                        {flagged.map((hunk) => (
                            <li key={hunk.id}>
                                <span className="font-mono">{hunk.file}</span> · {hunkLines(hunk)} · {hunk.score}%{hunk.reason ? ` · ${hunk.reason}` : ""}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </section>
    )
}
