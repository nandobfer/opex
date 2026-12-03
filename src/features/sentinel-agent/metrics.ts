import { decisionCounts, deviationCounts } from "./progress"
import type { PlanItem, ReviewHunk } from "./types"

/**
 * Resumo das métricas do Agente Sentinela (OPE-232, Visão geral de `/agente-sentinela`). Módulo puro: o
 * servidor só lê as triagens e conferências do período.
 */

/** Modelos e limiar que uma avaliação usou (OPE-248: mostrados por execução na Visão geral). */
export interface EvaluationRunInfo {
    writer?: string | null
    scorer?: string | null
    threshold?: number | null
    costUsd?: number
}

export interface TriageFact extends EvaluationRunInfo {
    at: number
    ok: boolean
    autoApproved: boolean
    items: readonly PlanItem[]
}

export interface ReviewFact extends EvaluationRunInfo {
    at: number
    ok: boolean
    blocked: boolean
    hunks: readonly ReviewHunk[]
}

/** Modelos que responderam numa avaliação, por parte (OPE-248, F6); `null` nas avaliações anteriores ao registro. */
export type ModelsUsed = { writer: string[]; scorer: string[] } | null

/**
 * Modelo de uma parte para exibição (F6): o usado de fato, distinguindo do configurado e da ausência de chamada.
 * - sem registro (avaliação antiga): o configurado;
 * - nenhuma chamada da parte: "X (sem chamada)";
 * - só o configurado respondeu: "X";
 * - outro modelo respondeu (fallback): "Y (configurado X)", ou "X → Y (configurado X)" quando os dois responderam.
 */
export function usedModelLabel(configured: string | null, used: readonly string[] | null | undefined): string | null {
    if (!used) return configured
    if (!used.length) return configured ? `${configured} (sem chamada)` : null
    if (used.length === 1 && used[0] === configured) return configured
    return `${used.join(" → ")} (configurado ${configured ?? "—"})`
}

/** Redator e nota efetivos de uma avaliação gravada (configurado + usados). */
export function effectiveModels(doc: { writer?: string | null; scorer?: string | null; modelsUsed?: ModelsUsed }): { writer: string | null; scorer: string | null } {
    return { writer: usedModelLabel(doc.writer ?? null, doc.modelsUsed?.writer), scorer: usedModelLabel(doc.scorer ?? null, doc.modelsUsed?.scorer) }
}

const sumCost = (facts: readonly EvaluationRunInfo[]) => Math.round(facts.reduce((sum, fact) => sum + (fact.costUsd ?? 0), 0) * 10_000) / 10_000

/** A avaliação mais recente do período: os modelos e o limiar em uso naquela execução. */
function latestRun<T extends EvaluationRunInfo & { at: number }>(facts: readonly T[]): { writer: string | null; scorer: string | null; threshold: number | null } | null {
    const latest = [...facts].sort((a, b) => b.at - a.at)[0]
    return latest ? { writer: latest.writer ?? null, scorer: latest.scorer ?? null, threshold: latest.threshold ?? null } : null
}

/** Texto "redator X · nota Y · limiar N%" da avaliação mais recente (descrição do grupo de KPIs). */
export function runInfoLabel(info: { writer: string | null; scorer: string | null; threshold: number | null } | null): string {
    if (!info) return "sem avaliações no período"
    return [info.writer ? `redator ${info.writer}` : null, info.scorer ? `nota ${info.scorer}` : null, info.threshold !== null ? `limiar ${info.threshold}%` : null].filter(Boolean).join(" · ") || "modelos não registrados"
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
        triageFailures: triages.length - doneTriages.length,
        reviewFailures: reviews.length - doneReviews.length,
        triageCostUsd: sumCost(triages),
        reviewCostUsd: sumCost(reviews),
        latestTriage: latestRun(triages),
        latestReview: latestRun(reviews),
        decisionsPerPlan: doneTriages.length ? Math.round((totalDecisions / doneTriages.length) * 100) / 100 : null,
        plansWithDecisions: pct(decisions.filter((counts) => counts.total > 0).length, doneTriages.length),
        autoApproved: doneTriages.filter((triage) => triage.autoApproved).length,
        deviationsFound: deviations.reduce((sum, counts) => sum + counts.deviations, 0),
        deviationsKept: pct(keptDeviations, decidedDeviations),
        reviewsBlocked: pct(doneReviews.filter((review) => review.blocked).length, doneReviews.length),
    }
}
