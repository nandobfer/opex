import { answerDiffers } from "./progress"
import type { PlanDecision, PlanItem } from "./types"

/**
 * Reaproveitamento das respostas entre versões do plano (OPE-232): a versão revisada passa de novo pela
 * triagem, que não pergunta outra vez o que o dono já decidiu. Módulo puro.
 *
 * - Item com o MESMO trecho (hash) de uma decisão já respondida igual ao plano → `reused` (não conta nem volta
 *   ao planejador).
 * - Mesmo trecho com uma resposta que mudava o plano (o planejador não aplicou) → a resposta vem preenchida e a
 *   decisão continua aberta (o dono vê de novo).
 * - O redator aponta que o item APLICA uma decisão anterior (`previousDecisionId`) → `decidedIn` e sem card.
 */

export interface PriorDecision {
    triageId: string
    planVersion: number
    itemHash: string
    decision: PlanDecision
}

export function reuseDecisions(items: PlanItem[], prior: readonly PriorDecision[], previousDecisionIds: ReadonlyMap<string, string | null> = new Map()): PlanItem[] {
    const answered = prior.filter((entry) => entry.decision.answer)
    const byHash = new Map<string, PriorDecision>()
    // A mais recente vence (a lista vem da mais antiga para a mais nova).
    for (const entry of answered) byHash.set(entry.itemHash, entry)
    const byId = new Map(answered.map((entry) => [entry.decision.id, entry]))
    return items.map((item) => {
        const linked = previousDecisionIds.get(item.id)
        const applied = linked ? byId.get(linked) : undefined
        if (applied && !byHash.has(item.hash)) return { ...item, decision: null, decidedIn: applied.planVersion, decidedFrom: { triageId: applied.triageId, decisionId: applied.decision.id } }
        const same = byHash.get(item.hash)
        if (!same || !item.decision) return item
        const reusedFrom = { triageId: same.triageId, planVersion: same.planVersion }
        const previous = same.decision
        if (!answerDiffers(previous)) {
            // Pergunta e opções da decisão de origem (OPE-248): os ids da resposta são dela, e o card novo pode numerar
            // as opções em outra ordem.
            return { ...item, decision: { ...previous, id: item.decision.id, answer: { ...previous.answer!, source: "reused" }, status: "reused", reusedFrom } }
        }
        // Mantém as opções da decisão anterior para a resposta continuar válida.
        return { ...item, decision: { ...previous, id: item.decision.id, answer: { ...previous.answer!, source: "reused" }, status: "answered", reusedFrom } }
    })
}
