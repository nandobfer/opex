import { MAX_VOLUME_RATIO, MIN_SAMPLE_COMPARE } from "@/features/observability/constants"
import { rateDifference } from "@/features/observability/logic/compare"
import type { StatsDto } from "@/features/observability/types"
import { MAX_SAMPLING_GAP, MIN_EXPOSURE_RATIO, STABLE_DURATION_FACTOR, STABLE_ERROR_MARGIN, type ComparisonResult, type FindingCategory } from "../constants"
import type { ComparedMetric, FactDraft, FindingDto, LevelDto, MeasureComparisonDto, OperationBaseline } from "../types"
import { covered } from "./precheck"

/**
 * A correção funcionou? Calculado pelo Opex, sem IA, entre o nível em que o achado foi feito e o período depois da publicação da
 * correção. O que não dá para provar é inconclusivo; nenhuma regra afirma que a correção foi a causa.
 */

export interface Outcome {
    result: ComparisonResult
    reason: string
}

const outcome = (result: ComparisonResult, reason: string): Outcome => ({ result, reason })

export function levelOf(stats: StatsDto, coverage: LevelDto["coverage"], { from, to }: { from: string; to: string }, hours: number | null): LevelDto {
    return { count: stats.count, attempts: stats.attempts, errors: stats.errors, averageMs: stats.averageMs, p50Ms: percentile(stats.p50), p95Ms: percentile(stats.p95), sampling: stats.sampling, coverage, from, to, hours }
}

/** Acima da última faixa o valor é só um piso: não serve para comparar. */
const percentile = (value: StatsDto["p50"]) => (value === null || value.above ? null : value.ms)

const FIELDS: Record<Exclude<ComparedMetric, "error_rate">, "averageMs" | "p50Ms" | "p95Ms"> = { average: "averageMs", p50: "p50Ms", p95: "p95Ms" }

/** O que impede comparar dois períodos; `null` = podem ser comparados. */
export function incomparable(base: LevelDto, after: LevelDto, metric: ComparedMetric, minSample = MIN_SAMPLE_COMPARE): string | null {
    if (!base.hours || !after.hours) return "O tempo no ar de um dos períodos não é conhecido."
    if (Math.min(base.hours, after.hours) < Math.max(base.hours, after.hours) * MIN_EXPOSURE_RATIO) return `Tempos no ar diferentes: ${base.hours} h antes e ${after.hours} h depois da correção.`
    if (!covered(base.coverage) || !covered(after.coverage)) return "Faltam coletas em um dos períodos."
    if (after.count === 0) return "A operação ficou sem medição depois da correção."
    const [a, b] = metric === "error_rate" ? [base.attempts, after.attempts] : [base.count, after.count]
    if (a < MIN_SAMPLE_COMPARE || b < minSample) return `Poucas medições: ${a} antes e ${b} depois da correção.`
    if (Math.max(a, b) > Math.min(a, b) * MAX_VOLUME_RATIO) return `Volumes muito diferentes: ${a} e ${b}.`
    if (base.sampling !== null && after.sampling !== null && Math.abs(base.sampling - after.sampling) > MAX_SAMPLING_GAP) return "As amostragens são diferentes."
    if (metric !== "error_rate" && (base[FIELDS[metric]] === null || after[FIELDS[metric]] === null)) return "O tempo não foi medido em um dos períodos."
    return null
}

type Change = "worse" | "better" | "same" | "unknown"

function changeOf(base: LevelDto, after: LevelDto, metric: ComparedMetric): Change {
    if (metric === "error_rate") {
        const difference = rateDifference(base, after)
        if (!difference) return "unknown"
        if (difference.low > 0) return "worse"
        if (difference.high < 0) return "better"
        return difference.low >= -STABLE_ERROR_MARGIN && difference.high <= STABLE_ERROR_MARGIN ? "same" : "unknown"
    }
    const from = base[FIELDS[metric]] as number
    const to = after[FIELDS[metric]] as number
    if (to > from * STABLE_DURATION_FACTOR) return "worse"
    return to * STABLE_DURATION_FACTOR < from ? "better" : "same"
}

/** Voltou ao nível de antes do problema? Exige prova: na taxa de erro, o pior caso do intervalo dentro da margem. */
function recovered(before: LevelDto, after: LevelDto, metric: ComparedMetric): boolean {
    if (metric === "error_rate") return (rateDifference(before, after)?.high ?? 1) <= STABLE_ERROR_MARGIN
    return (after[FIELDS[metric]] as number) <= (before[FIELDS[metric]] as number) * STABLE_DURATION_FACTOR
}

const TIME_NOTE = " Tempo é comparado pela variação de 10%, sem intervalo estatístico."

export interface MeasureInput {
    metric: ComparedMetric
    before: LevelDto | null
    problem: LevelDto
    after: LevelDto | null
    /** Nível medido quando o achado foi dado como resolvido. */
    resolved: LevelDto | null
    minSample?: number
}

export function compareMeasure({ metric, before, problem, after, resolved, minSample }: MeasureInput): Outcome {
    if (!after) return outcome("inconclusive", "Sem leitura depois da correção.")
    const note = metric === "error_rate" ? "" : TIME_NOTE
    // Volta de algo já resolvido: a comparação é com o nível em que ele foi dado como resolvido.
    if (resolved && !incomparable(resolved, after, metric, minSample) && changeOf(resolved, after, metric) === "worse") return outcome("regression", `Voltou a piorar depois de resolvido.${note}`)
    const blocked = incomparable(problem, after, metric, minSample)
    if (blocked) return outcome("inconclusive", blocked)
    const change = changeOf(problem, after, metric)
    if (change === "worse") return outcome("regression", `Piorou em relação ao nível do achado.${note}`)
    if (change === "same") return outcome("persistent", `Sem mudança além da margem em relação ao nível do achado.${note}`)
    if (change === "unknown") return outcome("inconclusive", "A diferença ainda não é comprovada pelas medições.")
    // Se o período anterior já tinha o mesmo problema, ele não é o nível de antes dele.
    if (!before || incomparable(before, problem, metric) || changeOf(before, problem, metric) !== "worse") return outcome("partial", `Melhorou, mas o nível anterior ao problema não é conhecido.${note}`)
    if (incomparable(before, after, metric, minSample)) return outcome("partial", `Melhorou, mas não dá para comparar com o nível anterior ao problema.${note}`)
    return recovered(before, after, metric) ? outcome("resolved", `Melhorou e voltou ao nível anterior ao problema.${note}`) : outcome("partial", `Melhorou, sem voltar ao nível anterior ao problema.${note}`)
}

/** Regressão prevalece; "Resolvido" exige todas as medições resolvidas. */
export function joinOutcomes(items: readonly (Outcome & { label: string })[]): Outcome {
    if (items.length === 0) return outcome("inconclusive", "O achado não cita uma taxa de erro nem um tempo de operação que o Opex possa comparar.")
    const of = (result: ComparisonResult) => items.filter((item) => item.result === result)
    const text = (item: Outcome & { label: string }) => (items.length > 1 ? `${item.label}: ${item.reason}` : item.reason)
    const pick = (result: ComparisonResult, from: ComparisonResult = result) => outcome(result, of(from).map(text).join(" "))
    if (of("regression").length) return pick("regression")
    if (of("resolved").length === items.length) return pick("resolved")
    if (of("resolved").length || of("partial").length) return outcome("partial", items.map(text).join(" "))
    return of("inconclusive").length ? pick("inconclusive") : pick("persistent")
}

const BY_CATEGORY: Partial<Record<FindingCategory, ComparedMetric>> = { reliability: "error_rate", performance: "average" }
const COMPARED: readonly string[] = ["error_rate", "average", "p50", "p95"] satisfies ComparedMetric[]

type CitedFact = Pick<FactDraft, "projectId" | "operation" | "label" | "metric" | "value" | "denominator" | "coverage" | "sampling" | "window" | "reference">

/** Medições do achado que podem ser reavaliadas. Uma ocorrência vale pela taxa de erro ou pelo tempo da operação dela. */
export function measuredBy(finding: Pick<FindingDto, "category" | "facts">, facts: ReadonlyMap<string, CitedFact>): { projectId: string; operation: string; metric: ComparedMetric; fact: CitedFact }[] {
    const found = new Map<string, { projectId: string; operation: string; metric: ComparedMetric; fact: CitedFact }>()
    for (const id of finding.facts) {
        const fact = facts.get(id)
        if (!fact?.operation) continue
        const metric = COMPARED.includes(fact.metric) ? (fact.metric as ComparedMetric) : fact.metric === "occurrences" ? BY_CATEGORY[finding.category] : undefined
        const key = `${fact.projectId}|${fact.operation}|${metric}`
        if (metric && !found.has(key)) found.set(key, { projectId: fact.projectId, operation: fact.operation, metric, fact })
    }
    return [...found.values()]
}

/** Análise anterior à linha de base guardada: o que o fato citado permite reconstruir, só para a métrica dele. `hours` = tempo no ar no período do fato. */
export function baselineFromFact(fact: CitedFact, metric: ComparedMetric, hours: number | null): Pick<OperationBaseline, "before" | "after"> | null {
    if (fact.metric !== metric) return null
    const level = (value: number | null, denominator: number | null, coverage: LevelDto["coverage"], { from, to }: { from: string; to: string }, onAir: number | null): LevelDto | null => {
        if (value === null || denominator === null) return null
        const empty = { averageMs: null, p50Ms: null, p95Ms: null }
        const errors = metric === "error_rate" ? Math.round(value * denominator) : 0
        return { count: denominator, attempts: denominator, errors, ...empty, ...(metric === "error_rate" ? {} : { [FIELDS[metric]]: value }), sampling: fact.sampling, coverage, from, to, hours: onAir }
    }
    const after = level(fact.value, fact.denominator, fact.coverage, fact.window, hours)
    if (!after) return null
    // A cobertura da referência não foi guardada: sem ela o nível anterior não prova a volta ao normal.
    return { after, before: fact.reference && level(fact.reference.value, fact.reference.denominator, { state: "unknown", ratio: null }, fact.reference, null) }
}

export const METRIC_LABELS: Record<ComparedMetric, string> = { error_rate: "Taxa de erro", average: "Tempo médio", p50: "Tempo mediano (p50)", p95: "Tempo no p95" }
export const measureLabel = ({ label, metric }: Pick<MeasureComparisonDto, "label" | "metric">) => `${label} · ${METRIC_LABELS[metric]}`
