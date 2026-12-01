import { decisionCounts, deviationCounts } from "./progress"
import type { PlanItem, ReviewHunk } from "./types"

/**
 * Resumo das métricas do Agente Sentinela (OPE-232, Visão geral de `/agente-sentinela`). Módulo puro: o
 * servidor só lê as triagens e conferências do período.
 */

export interface TriageFact {
    at: number
    ok: boolean
    autoApproved: boolean
    items: readonly PlanItem[]
}

export interface ReviewFact {
    at: number
    ok: boolean
    blocked: boolean
    hunks: readonly ReviewHunk[]
}

const pct = (part: number, total: number) => (total ? Math.round((part / total) * 1000) / 10 : null)

export function summarizeSentinel(triages: readonly TriageFact[], reviews: readonly ReviewFact[]) {
    const doneTriages = triages.filter((triage) => triage.ok)
    const doneReviews = reviews.filter((review) => review.ok)
    const decisions = doneTriages.map((triage) => decisionCounts(triage.items))
    const deviations = doneReviews.map((review) => deviationCounts(review.hunks))
    const totalDecisions = decisions.reduce((sum, counts) => sum + counts.total, 0)
    const decidedDeviations = deviations.reduce((sum, counts) => sum + counts.deviations - counts.pending, 0)
    const keptDeviations = deviations.reduce((sum, counts) => sum + counts.kept, 0)
    return {
        triages: triages.length,
        reviews: reviews.length,
        failures: triages.length - doneTriages.length + reviews.length - doneReviews.length,
        decisionsPerPlan: doneTriages.length ? Math.round((totalDecisions / doneTriages.length) * 100) / 100 : null,
        plansWithDecisions: pct(decisions.filter((counts) => counts.total > 0).length, doneTriages.length),
        autoApproved: doneTriages.filter((triage) => triage.autoApproved).length,
        deviationsFound: deviations.reduce((sum, counts) => sum + counts.deviations, 0),
        deviationsKept: pct(keptDeviations, decidedDeviations),
        reviewsBlocked: pct(doneReviews.filter((review) => review.blocked).length, doneReviews.length),
    }
}
