"use client"

import { useWorkbenchSentinel } from "../../hooks/useSentinel"
import { HumanReviewSummaryCard } from "./SentinelSummaryCard"

/**
 * "Revisão humana" buscada pela mesa (OPE-232, D5): renderizada só em "Prévia pronta" e com o PR aberto, para a
 * consulta existir apenas onde há o que mostrar. Desde a OPE-249 (P1, dono em 03/12/2026) é o card curto de altura
 * fixa, só com a aba Saída da IA aberta; a lista completa fica na aba Sentinela.
 */
export function HumanReviewGate({ workbenchId, reviewId, className }: { workbenchId: string; reviewId: string | null; className?: string }) {
    const query = useWorkbenchSentinel(workbenchId)
    const items = query.data?.humanReview ?? []
    return <HumanReviewSummaryCard items={items} reviewId={reviewId ?? query.data?.reviews.at(-1)?.id ?? null} className={className} />
}
