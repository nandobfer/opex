import { urlFilterCodecs, type UrlFilterSchema } from "@/hooks/useUrlFilters"
import { dayCodec, dayRangeParams } from "@/lib/list/day-filter"
import { centralIdList } from "@/features/adversarial-agent/filters"
import { EVALUATION_KIND_LABELS, EVALUATION_KINDS, REVIEW_OUTCOME_LABELS, REVIEW_OUTCOMES, TRIAGE_OUTCOME_LABELS, TRIAGE_OUTCOMES, type EvaluationKind, type ReviewOutcome, type TriageOutcome } from "./constants"

/**
 * Filtros da aba Avaliações de `/agente-sentinela`: busca, tipo, desfecho, central e período. Tudo vive na URL
 * (`useUrlFilters`) e vai à API, que faz o recorte. Módulo puro.
 */

type Outcome = TriageOutcome | ReviewOutcome
const OUTCOMES = [...new Set<Outcome>([...TRIAGE_OUTCOMES, ...REVIEW_OUTCOMES])]

export interface EvaluationFilters {
    q: string
    kinds: EvaluationKind[]
    outcomes: Outcome[]
    centrals: string[]
    from: string
    to: string
}

export type EvaluationListParams = Partial<Record<"q" | "kinds" | "outcomes" | "centrals" | "from" | "to" | "limit", string>>

export const DEFAULT_EVALUATION_FILTERS: EvaluationFilters = { q: "", kinds: [], outcomes: [], centrals: [], from: "", to: "" }

export const EVALUATION_FILTER_SCHEMA: UrlFilterSchema<EvaluationFilters> = {
    q: urlFilterCodecs.string(),
    kinds: urlFilterCodecs.strings<EvaluationKind>(EVALUATION_KINDS),
    outcomes: urlFilterCodecs.strings<Outcome>(OUTCOMES),
    centrals: centralIdList,
    from: dayCodec,
    to: dayCodec,
}

const OUTCOME_LABELS: Record<Outcome, string> = { ...TRIAGE_OUTCOME_LABELS, ...REVIEW_OUTCOME_LABELS }
export const outcomeLabel = (outcome: Outcome | null) => (outcome ? OUTCOME_LABELS[outcome] : "Avaliando")
export const EVALUATION_KIND_OPTIONS = EVALUATION_KINDS.map((value) => ({ value, label: EVALUATION_KIND_LABELS[value] }))
export const EVALUATION_OUTCOME_OPTIONS = OUTCOMES.map((value) => ({ value, label: OUTCOME_LABELS[value] }))

export function hasEvaluationFilters(filters: EvaluationFilters): boolean {
    return Boolean(filters.q.trim() || filters.from || filters.to) || [filters.kinds, filters.outcomes, filters.centrals].some((list) => list.length > 0)
}

export function toEvaluationListParams(filters: EvaluationFilters): EvaluationListParams {
    const params: EvaluationListParams = {}
    const q = filters.q.trim()
    if (q) params.q = q
    if (filters.kinds.length) params.kinds = filters.kinds.join(",")
    if (filters.outcomes.length) params.outcomes = filters.outcomes.join(",")
    if (filters.centrals.length) params.centrals = filters.centrals.join(",")
    return { ...params, ...dayRangeParams(filters.from, filters.to) }
}
