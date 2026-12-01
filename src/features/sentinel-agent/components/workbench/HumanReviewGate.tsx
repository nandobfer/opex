"use client"

import { useWorkbenchSentinel } from "../../hooks/useSentinel"
import { HumanReviewCard } from "./HumanReviewCard"

/**
 * "Revisão humana" buscada pela mesa (OPE-232, D5): renderizada só em "Prévia pronta" e com o PR aberto, para a
 * consulta existir apenas onde há o que mostrar (fora da aba Sentinela, que já recebe os dados).
 */
export function HumanReviewGate({ workbenchId, className }: { workbenchId: string; className?: string }) {
    const query = useWorkbenchSentinel(workbenchId)
    const items = query.data?.humanReview ?? []
    return <HumanReviewCard items={items} className={className} />
}
