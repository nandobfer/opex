import type { DecisionCounts, DeviationCounts, PlanDecision, PlanItem, ReviewHunk } from "./types"

/**
 * Progresso das decisões e dos desvios (OPE-232), a mesma regra na tela e na guarda do servidor. Módulo puro.
 *
 * D8 (dono, 01/12/2026): a recomendada pré-selecionada JÁ conta como decidida; só ficam pendentes as decisões
 * sem recomendada (resposta livre) que o dono ainda não respondeu.
 * D7 (dono, 01/12/2026): Implementar só com todas respondidas e iguais ao que o plano adotou.
 */

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value) => b.includes(value))

/** A resposta difere do que o plano adotou (vai ao planejador por "Aplicar decisões e revisar o plano"). */
export function answerDiffers(decision: PlanDecision): boolean {
    const answer = decision.answer
    if (!answer) return false
    if (answer.otherText || answer.freeText) return true
    return !sameSet(answer.optionIds, decision.recommendedIds)
}

export function isDecided(decision: PlanDecision): boolean {
    return decision.answer !== null
}

/** Decisões que contam (as reaproveitadas de outra versão não voltam a ser perguntadas nem aplicadas). */
export const openDecisions = (items: readonly PlanItem[]): PlanDecision[] => items.flatMap((item) => (item.decision && item.decision.status !== "reused" ? [item.decision] : []))

export function decisionCounts(items: readonly PlanItem[]): DecisionCounts {
    const decisions = openDecisions(items)
    const decided = decisions.filter(isDecided).length
    return { total: decisions.length, decided, pending: decisions.length - decided, differs: decisions.filter(answerDiffers).length }
}

/** Motivo pelo qual não dá para implementar (`null` = pode). Sem triagem concluída, nada bloqueia. */
export function implementBlock(counts: DecisionCounts | null): { code: "SENTINEL_DECISIONS_PENDING" | "SENTINEL_DECISIONS_CHANGED"; message: string } | null {
    if (!counts) return null
    if (counts.pending > 0) return { code: "SENTINEL_DECISIONS_PENDING", message: `O Agente Sentinela pede ${counts.pending} decisão(ões) no plano: responda antes de implementar` }
    if (counts.differs > 0) return { code: "SENTINEL_DECISIONS_CHANGED", message: `${counts.differs} resposta(s) mudam o plano: use "Aplicar decisões e revisar o plano"` }
    return null
}

export const canImplement = (counts: DecisionCounts | null) => implementBlock(counts) === null
/** "Aplicar decisões e revisar o plano": todas respondidas e ao menos uma diferente. */
export const canApply = (counts: DecisionCounts | null) => Boolean(counts && counts.pending === 0 && counts.differs > 0)

export const deviationsOf = (hunks: readonly ReviewHunk[]) => hunks.filter((hunk) => hunk.cls === "deviation")

export function deviationCounts(hunks: readonly ReviewHunk[]): DeviationCounts {
    const deviations = deviationsOf(hunks)
    return {
        hunks: hunks.length,
        deviations: deviations.length,
        flagged: hunks.filter((hunk) => hunk.cls === "flag").length,
        pending: deviations.filter((hunk) => !hunk.answer).length,
        kept: deviations.filter((hunk) => hunk.answer?.answer === "keep").length,
        changed: deviations.filter((hunk) => hunk.answer && hunk.answer.answer !== "keep").length,
    }
}

/**
 * D10 (dono, 01/12/2026): "Aprovar e seguir" só quando nenhum desvio pede mudança (os pendentes viram "Manter"
 * ao aprovar todos); "Enviar decisões ao planejador" quando todos estão respondidos e algum pede mudança.
 */
export const canApproveDeviations = (counts: DeviationCounts) => counts.changed === 0
export const canReplanDeviations = (counts: DeviationCounts) => counts.pending === 0 && counts.changed > 0
