"use client"

import { useState } from "react"
import { ShieldCheck } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { OptionTabs } from "@/components/ui/option-tabs"
import type { WorkbenchDto } from "@/features/agentic/types"
import { useSentinelRealtime, useWorkbenchSentinel } from "../../hooks/useSentinel"
import { DecisionList, DecisionListSkeleton } from "./DecisionList"
import { DeviationList } from "./DeviationList"
import { HumanReviewCard } from "./HumanReviewCard"

/** A aba "Sentinela (N)" aparece quando o Sentinela se aplica à mesa ou já avaliou algo nela; N = decisões/desvios pendentes. */
export function useSentinelTab(workbench: WorkbenchDto): { visible: boolean; count: number } {
    const summary = workbench.sentinel
    const visible = Boolean(summary && (summary.applies || summary.triage || summary.review))
    const count = (summary?.triage?.pending ?? 0) + (workbench.stage === "sentinel_blocked" ? (summary?.review?.pending ?? 0) : 0)
    return { visible, count }
}

type Section = "plan" | "deviations"

/**
 * Aba "Sentinela" da mesa (OPE-232, D2): a triagem mais recente (decisões do plano) e as conferências de desvios,
 * com seletor das versões/rodadas anteriores (somente leitura) e a Revisão humana.
 */
export function SentinelTab({ workbench }: { workbench: WorkbenchDto }) {
    // Tempo real só enquanto a aba está aberta (o resumo da mesa já vem por `agentic-updated`).
    useSentinelRealtime()
    const query = useWorkbenchSentinel(workbench.id)
    const [section, setSection] = useState<Section>(workbench.stage === "sentinel_blocked" || workbench.stage === "sentinel_review" ? "deviations" : "plan")
    const [triageId, setTriageId] = useState<string | null>(null)
    const [reviewId, setReviewId] = useState<string | null>(null)
    if (query.isPending) return <div className="min-h-0 flex-1 overflow-y-auto p-4"><DecisionListSkeleton /></div>
    if (query.isError) return <ErrorState title="Não foi possível carregar o Agente Sentinela" onRetry={() => void query.refetch()} />
    const { triages, reviews, humanReview } = query.data
    if (!triages.length && !reviews.length)
        return <EmptyState icon={ShieldCheck} title="O Agente Sentinela ainda não avaliou esta mesa" description="A triagem acontece quando o plano fica pronto, e a conferência de desvios ao fim de cada implementação." />
    const latestTriage = triages.at(-1) ?? null
    const latestReview = reviews.at(-1) ?? null
    const triage = triages.find((entry) => entry.id === triageId) ?? latestTriage
    const review = reviews.find((entry) => entry.id === reviewId) ?? latestReview
    const awaitingPlan = workbench.stage === "plan_review" && workbench.runState !== "running" && !workbench.slotQueue
    const awaitingDeviations = workbench.stage === "sentinel_blocked" && workbench.runState !== "running" && !workbench.slotQueue
    return (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            <OptionTabs<Section>
                aria-label="O que o Agente Sentinela avaliou"
                options={[
                    { value: "plan", label: `Decisões do plano (${triages.length})`, disabled: !triages.length },
                    { value: "deviations", label: `Desvios (${reviews.length})`, disabled: !reviews.length },
                ]}
                value={section === "plan" && !triages.length ? "deviations" : section === "deviations" && !reviews.length ? "plan" : section}
                onChange={setSection}
            />
            {(section === "plan" || !reviews.length) && triage ? (
                <div className="space-y-3">
                    {triages.length > 1 && (
                        <OptionTabs
                            aria-label="Versão do plano"
                            size="xs"
                            options={triages.map((entry) => ({ value: entry.id, label: `v${entry.planVersion}` }))}
                            value={triage.id}
                            onChange={setTriageId}
                        />
                    )}
                    <DecisionList workbenchId={workbench.id} triage={triage} interactive={awaitingPlan && triage.id === latestTriage?.id && triage.outcome !== "applied"} />
                </div>
            ) : review ? (
                <div className="space-y-3">
                    {reviews.length > 1 && (
                        <OptionTabs
                            aria-label="Rodada da conferência"
                            size="xs"
                            options={reviews.map((entry, index) => ({ value: entry.id, label: `#${index + 1}${entry.scope === "fix" ? " (correção)" : ""}` }))}
                            value={review.id}
                            onChange={setReviewId}
                        />
                    )}
                    <DeviationList workbenchId={workbench.id} review={review} interactive={awaitingDeviations && review.id === latestReview?.id && review.outcome === "blocked"} />
                </div>
            ) : null}
            {humanReview.length > 0 && <HumanReviewCard items={humanReview} />}
        </div>
    )
}
