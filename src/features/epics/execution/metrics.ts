import type { EpicWave } from "../graph/waves"

/**
 * Indicadores do épico (módulo PURO). Contam só as filhas que entram no progresso; a raiz, as externas, as canceladas e as
 * arquivadas sem concluir ficam fora. Sem dado o valor é `null` ("—"), nunca zero, e `coverage` diz quantas entregas têm o dado.
 */

export interface MetricDelivery {
    key: string
    taskId: string
    counted: boolean
    concluded: boolean
    delivered: boolean
    estimateHours: number | null
    /** Merge que comprova a entrega. */
    mergedAt: string | null
    /** Início da mesa. */
    startedAt: string | null
}

export interface MetricSources {
    deliveries: readonly MetricDelivery[]
    waves: readonly EpicWave[]
    /** PRs mergeados das entregas (o mesmo PR pode vir de várias). */
    mergedPrs: readonly { taskId: string; repo: string; number: number }[]
    /** Períodos de trabalho, em minutos. */
    periods: readonly { taskId: string; minutes: number; agentic: boolean }[]
    /** Execuções de agentes por tarefa e tipo. */
    runs: readonly { taskId: string; kind: string; count: number; tokens: number | null; costUsd: number | null }[]
}

/** Valor com quantas das entregas têm o dado. */
export interface CoveredMetric {
    value: number | null
    covered: number
    total: number
}

export interface EvolutionPoint {
    /** Dia (`YYYY-MM-DD`, São Paulo). */
    bucket: string
    delivered: number
    percent: number
}

export interface EpicMetrics {
    total: number
    concluded: number
    delivered: number
    progressPercent: number | null
    /** Horas estimadas das entregas concluídas sobre o total estimado. */
    hoursPercent: CoveredMetric
    estimatedHours: CoveredMetric
    workedMinutes: CoveredMetric
    /** Parte de `workedMinutes` em mesas de agente. */
    agenticMinutes: CoveredMetric
    tokens: CoveredMetric
    costUsd: CoveredMetric
    reviews: CoveredMetric
    mergedPrs: number
    /** Média do início da mesa até o merge. */
    averageDeliveryMinutes: CoveredMetric
    waves: { number: number; total: number; delivered: number }[]
    evolution: EvolutionPoint[]
}

/** Execuções que revisam o trabalho: rodada do Adversário e revisão de PR. */
const REVIEW_KINDS: ReadonlySet<string> = new Set(["round", "review"])
const DAY_MS = 86_400_000
/** Depois disso a evolução mostra só os dias com entrega. */
const DAILY_POINTS_MAX = 90

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" })
const dayOf = (at: Date | string) => dayFormat.format(new Date(at))
const percentOf = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null)
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

function evolutionOf(deliveries: readonly MetricDelivery[], now: Date): EvolutionPoint[] {
    const merged = deliveries.flatMap((item) => (item.delivered && item.mergedAt ? [dayOf(item.mergedAt)] : [])).sort()
    if (!merged.length) return []
    const first = Date.parse(`${merged[0]}T00:00:00Z`)
    const last = Math.max(Date.parse(`${dayOf(now)}T00:00:00Z`), Date.parse(`${merged.at(-1)}T00:00:00Z`))
    const span = Math.round((last - first) / DAY_MS) + 1
    const days = span <= DAILY_POINTS_MAX ? Array.from({ length: span }, (_, index) => new Date(first + index * DAY_MS).toISOString().slice(0, 10)) : [...new Set([...merged, dayOf(now)])].sort()
    return days.map((bucket) => {
        const delivered = merged.filter((day) => day <= bucket).length
        return { bucket, delivered, percent: percentOf(delivered, deliveries.length) ?? 0 }
    })
}

export function epicMetrics({ deliveries, waves, mergedPrs, periods, runs }: MetricSources, now = new Date()): EpicMetrics {
    const counted = deliveries.filter((item) => item.counted)
    const total = counted.length
    const own = new Set(counted.map((item) => item.taskId))
    const concluded = counted.filter((item) => item.concluded).length

    /** Soma com a cobertura por entrega; sem nenhuma linha, `null`. */
    const covered = (rows: readonly { taskId: string; value: number | null }[]): CoveredMetric => {
        const known = rows.filter((row): row is { taskId: string; value: number } => own.has(row.taskId) && row.value !== null)
        return { value: known.length ? sum(known.map((row) => row.value)) : null, covered: new Set(known.map((row) => row.taskId)).size, total }
    }

    const estimated = covered(counted.map((item) => ({ taskId: item.taskId, value: item.estimateHours })))
    const doneHours = sum(counted.flatMap((item) => (item.concluded && item.estimateHours !== null ? [item.estimateHours] : [])))
    const spans = counted.flatMap((item) => {
        const elapsed = item.delivered && item.mergedAt && item.startedAt ? Date.parse(item.mergedAt) - Date.parse(item.startedAt) : -1
        return elapsed >= 0 ? [elapsed / 60_000] : []
    })
    const delivered = counted.filter((item) => item.delivered).length
    const byKey = new Map(counted.map((item) => [item.key, item]))
    const tasksWithRuns = new Set(runs.filter((run) => own.has(run.taskId)).map((run) => run.taskId))
    const reviews = sum(runs.flatMap((run) => (own.has(run.taskId) && REVIEW_KINDS.has(run.kind) ? [run.count] : [])))

    return {
        total,
        concluded,
        delivered,
        progressPercent: percentOf(concluded, total),
        hoursPercent: { ...estimated, value: estimated.value === null ? null : percentOf(doneHours, estimated.value) },
        estimatedHours: estimated,
        workedMinutes: covered(periods.map((period) => ({ taskId: period.taskId, value: period.minutes }))),
        agenticMinutes: covered(periods.map((period) => ({ taskId: period.taskId, value: period.agentic ? period.minutes : null }))),
        tokens: covered(runs.map((run) => ({ taskId: run.taskId, value: run.tokens }))),
        costUsd: covered(runs.map((run) => ({ taskId: run.taskId, value: run.costUsd }))),
        // Com execuções registradas e nenhuma revisão, zero é um dado.
        reviews: { value: tasksWithRuns.size ? reviews : null, covered: tasksWithRuns.size, total },
        mergedPrs: new Set(mergedPrs.flatMap((pr) => (own.has(pr.taskId) ? [`${pr.repo.toLowerCase()}#${pr.number}`] : []))).size,
        averageDeliveryMinutes: { value: spans.length ? sum(spans) / spans.length : null, covered: spans.length, total: delivered },
        waves: waves.map((wave) => ({ number: wave.number, total: wave.keys.length, delivered: wave.keys.filter((key) => byKey.get(key)?.delivered).length })),
        evolution: evolutionOf(counted, now),
    }
}
