"use client"

import { useWorkbenchSentinel } from "../../hooks/useSentinel"
import type { SentinelReviewDto } from "../../types"
import { HumanReviewSummaryCard } from "./SentinelSummaryCard"

/**
 * Rodada de origem da Revisão humana: a conferência CONCLUÍDA mais recente (a lista vem só de conferências concluídas,
 * `humanReviewFor`). Uma tentativa posterior que falhou ou ainda roda não é o alvo do atalho (OPE-249).
 */
export function humanReviewSourceId(reviews: readonly Pick<SentinelReviewDto, "id" | "state">[]): string | null {
    return reviews.findLast((review) => review.state === "done")?.id ?? null
}

/**
 * "Revisão humana" buscada pela mesa (OPE-232, D5): renderizada só em "Prévia pronta" e com o PR aberto, para a
 * consulta existir apenas onde há o que mostrar. Desde a OPE-249 (P1, dono em 03/12/2026) é o card curto de altura
 * fixa, só com a aba Saída da IA aberta; a lista completa fica na aba Sentinela.
 */
export function HumanReviewGate({ workbenchId, className }: { workbenchId: string; className?: string }) {
    const query = useWorkbenchSentinel(workbenchId)
    const items = query.data?.humanReview ?? []
    return <HumanReviewSummaryCard items={items} reviewId={humanReviewSourceId(query.data?.reviews ?? [])} className={className} />
}
