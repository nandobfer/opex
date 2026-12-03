import { IN_PLAN_NO, IN_PLAN_YES, SENSITIVE_CATEGORIES, type HunkClass, type SentinelCategory } from "./constants"
import type { ForcedBy } from "./types"

/**
 * Tabela de decisão do Sentinela (OPE-232): o modelo dá a nota, o CÓDIGO decide. Módulo puro.
 *
 * Plano: nota ≥ limiar ou tema/caminho "sempre exige o dono" → decisão do dono.
 * Diff:
 *   - nota < limiar → segue (`ok`);
 *   - nota ≥ limiar e previsto no plano (> 0,7) → só sinaliza (`flag`, Revisão humana);
 *   - nota ≥ limiar e não coberto (< 0,3) → desvio;
 *   - nota ≥ limiar e cobertura incerta (0,3 a 0,7): com categoria sensível → desvio; sem categoria → só sinaliza
 *     (D5 da OPE-248, dono em 03/12/2026: não estar escrito no plano não para a mesa);
 *   - tema/caminho obrigatório → sempre desvio, mesmo previsto (D9, decisão do dono em 01/12/2026);
 *   - trecho (hash) já aprovado nesta mesa → `carried` (não volta a parar enquanto não mudar).
 */

export function isPlanDecision(input: { score: number | null; forcedBy: ForcedBy }, threshold: number): boolean {
    if (input.forcedBy) return true
    return input.score !== null && input.score >= threshold
}

export function classifyHunk(input: { score: number | null; inPlan: number | null; forcedBy: ForcedBy; approved: boolean; categories?: readonly SentinelCategory[] }, threshold: number): HunkClass {
    if (input.approved) return "carried"
    // D9: tema ou caminho obrigatório para sempre, mesmo previsto no plano.
    if (input.forcedBy) return "deviation"
    if (input.score === null || input.score < threshold) return "ok"
    if (input.inPlan !== null && input.inPlan > IN_PLAN_YES) return "flag"
    // D5 (OPE-248): cobertura incerta sem categoria sensível não para a mesa (vai para a Revisão humana).
    if (input.inPlan !== null && input.inPlan >= IN_PLAN_NO && !(input.categories ?? []).some((category) => SENSITIVE_CATEGORIES.includes(category))) return "flag"
    return "deviation"
}

/** Rótulo da previsão no plano (card e Revisão humana). */
export function inPlanLabel(inPlan: number | null): string {
    if (inPlan === null) return "Cobertura desconhecida"
    if (inPlan > IN_PLAN_YES) return "Coberto pelo plano ou pelas decisões"
    if (inPlan < IN_PLAN_NO) return "Não decidido pelo dono"
    return "Cobertura incerta"
}

/** Tema/caminho obrigatório que o item ou trecho toca (tema tem prioridade no rótulo). */
export function forcedByOf(input: { topics: readonly string[]; pathMatch: string | null }): ForcedBy {
    if (input.topics.length) return "topic"
    if (input.pathMatch) return "path"
    return null
}
