import { prometheusReader, type PrometheusReader, type PrometheusSample, type PrometheusScope, type PrometheusWindows } from "@nandobfer/integracoes/telemetria/integration/server"
import type { IObservabilityRow } from "@/lib/db/models/Observability"
import { getIntegrationConfig } from "@/lib/integrations/runtime"
import { HOUR_MS, MIN_SEGMENT_MS, PROMETHEUS_CONCURRENCY } from "../constants"
import { bucketsFromCumulative } from "../logic/percentiles"
import type { TimeSegment } from "../logic/releases"
import { PROJECT_METRICS, operationIdentity, type MetricGroup, type MetricOutcome } from "../project-metrics"

/** Trecho lido do Prometheus. */
export interface CollectedSegment extends TimeSegment {
    /** Coletas recebidas, descontadas as métricas que não apareceram (0 a 1). */
    coverage: number
    /** Métricas esperadas que não apareceram, com o alvo respondendo. */
    missing: string[]
    rows: IObservabilityRow[]
}

interface Slots {
    active: number
    waiting: (() => void)[]
}
const slots: Slots = ((globalThis as { __opexPrometheusSlots?: Slots }).__opexPrometheusSlots ??= { active: 0, waiting: [] })

/** Limita as consultas simultâneas do processo inteiro: a rotina e as rotas ficam em bundles distintos. */
export async function withPrometheusSlot<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    while (slots.active >= PROMETHEUS_CONCURRENCY) await new Promise<void>((resolve) => slots.waiting.push(resolve))
    slots.active++
    try {
        signal?.throwIfAborted()
        return await run()
    } finally {
        slots.active--
        slots.waiting.shift()?.()
    }
}

export async function observabilityReader(): Promise<PrometheusReader> {
    return prometheusReader((await getIntegrationConfig("telemetria")).prometheusUrl)
}

/** Horas inteiras e seguidas viram uma consulta só; o resto (hora dividida por um deploy) vai trecho a trecho. */
function batchesOf(segments: readonly TimeSegment[]): PrometheusWindows[] {
    const batches: PrometheusWindows[] = []
    for (const { startAt, endAt } of segments) {
        if (endAt - startAt < MIN_SEGMENT_MS) continue
        const whole = endAt - startAt === HOUR_MS
        const last = batches.at(-1)
        if (whole && last?.stepMs && last.endAt === startAt) last.endAt = endAt
        else batches.push(whole ? { startAt, endAt, stepMs: HOUR_MS } : { startAt, endAt })
    }
    return batches
}

const OPERATION = /^[\w.:<>{}/-]{1,80}$/

type ByOperation = Map<string, PrometheusSample[]>

function byOperation(samples: readonly PrometheusSample[], group: MetricGroup): ByOperation {
    const found: ByOperation = new Map()
    for (const sample of samples) {
        const operation = group.operationLabel ? (sample.labels[group.operationLabel] ?? "") : (group.single ?? "all")
        if (!OPERATION.test(operation)) continue
        const list = found.get(operation)
        if (list) list.push(sample)
        else found.set(operation, [sample])
    }
    return found
}

/** `null` = o projeto não informa o resultado: a medição conta no uso e fica fora da taxa de erro. */
const outcomeOf = (sample: PrometheusSample, { outcomeLabel, outcomes, outcome }: MetricGroup["total"]): MetricOutcome | "unknown" | null =>
    outcomeLabel ? (outcomes?.[sample.labels[outcomeLabel] ?? ""] ?? "unknown") : (outcome ?? null)

/** Monta as contagens de um trecho a partir dos aumentos de cada família. */
function rowsOf(group: MetricGroup, families: { total: PrometheusSample[]; failures: PrometheusSample[]; buckets: PrometheusSample[]; durations: PrometheusSample[] }): IObservabilityRow[] {
    const failures = byOperation(families.failures, group)
    const buckets = byOperation(families.buckets, group)
    const durations = byOperation(families.durations, group)
    return [...byOperation(families.total, group)].flatMap(([value, samples]) => {
        const counts = { ok: 0, cancelled: 0 }
        const errors: Record<string, number> = {}
        const add = (outcome: MetricOutcome | "unknown" | null, amount: number) => {
            if (outcome === null) return
            if (outcome === "ok" || outcome === "cancelled") counts[outcome] += amount
            else errors[outcome] = (errors[outcome] ?? 0) + amount
        }
        // As séries de falha nascem zeradas junto com as do total: sem elas, não se sabe o que falhou.
        const known = !group.failures || failures.has(value)
        for (const sample of samples) add(known ? outcomeOf(sample, group.total) : null, sample.value)
        if (group.failures) {
            for (const sample of failures.get(value) ?? []) {
                if (sample.value <= 0) continue
                counts.ok = Math.max(0, counts.ok - sample.value)
                add(outcomeOf(sample, group.failures), sample.value)
            }
        }
        const count = samples.reduce((sum, sample) => sum + sample.value, 0)
        if (count <= 0) return []
        for (const type of Object.keys(errors)) if (errors[type] <= 0) delete errors[type]
        const limits = group.limits ? [...group.limits] : null
        const cumulative = new Map((buckets.get(value) ?? []).map((sample) => [sample.labels.le === "+Inf" ? Infinity : Number(sample.labels.le), sample.value]))
        const own = limits ? bucketsFromCumulative(cumulative, limits) : null
        const seconds = durations.get(value)?.reduce((sum, sample) => sum + sample.value, 0)
        const timed = seconds === undefined ? 0 : own ? own.reduce((sum, item) => sum + item, 0) : count
        return [{ operation: operationIdentity(group, value).name, layer: group.layer, count, ...counts, errors, timed, totalMs: (seconds ?? 0) * 1000, buckets: own, limits: own ? limits : null }]
    })
}

/** Lê cobertura e operações de cada trecho. Um trecho sem coleta volta com cobertura 0, nunca com contagem zero inventada. */
export async function collectSegments(reader: PrometheusReader, project: string, segments: readonly TimeSegment[], signal?: AbortSignal): Promise<CollectedSegment[]> {
    const scope: PrometheusScope = { project, environment: "production" }
    const collected = new Map<number, Pick<CollectedSegment, "coverage" | "missing" | "rows">>()
    for (const batch of batchesOf(segments)) {
        const read = <T>(run: () => Promise<T>) => withPrometheusSlot(run, signal)
        const increase = (metric: string | undefined, by: (string | undefined)[]) => (metric ? read(() => reader.increase(scope, { metric, by: by.filter((label) => label !== undefined) }, batch, signal)) : Promise.resolve([]))
        const [coverage, ...groups] = await Promise.all([
            read(() => reader.coverage(scope, batch, signal)),
            ...(PROJECT_METRICS[project] ?? []).map(async (group) => {
                const [total, failures, buckets, durations] = await Promise.all([
                    increase(group.total.metric, [group.operationLabel, group.total.outcomeLabel]),
                    increase(group.failures?.metric, [group.operationLabel, group.failures?.outcomeLabel]),
                    increase(group.histogram && `${group.histogram}_bucket`, [group.operationLabel, "le"]),
                    increase(group.histogram ? `${group.histogram}_sum` : group.durationSum, [group.operationLabel]),
                ])
                return { group, total, failures, buckets, durations }
            }),
        ])
        const step = batch.stepMs ?? batch.endAt - batch.startAt
        for (let endAt = batch.startAt + step; endAt <= batch.endAt; endAt += step) {
            const at = (samples: PrometheusSample[]) => samples.filter((sample) => sample.endAt === endAt)
            const answered = Math.min(1, coverage.find((item) => item.endAt === endAt)?.ratio ?? 0)
            // Sem uso, a série existe com aumento zero. Sem série nenhuma, o alvo respondeu mas a métrica não foi medida.
            const missing = answered > 0 ? groups.filter(({ total }) => at(total).length === 0).map(({ group }) => group.total.metric) : []
            collected.set(endAt, {
                coverage: groups.length > 0 ? answered * (1 - missing.length / groups.length) : answered,
                missing,
                rows: groups.flatMap(({ group, total, failures, buckets, durations }) => rowsOf(group, { total: at(total), failures: at(failures), buckets: at(buckets), durations: at(durations) })),
            })
        }
    }
    return segments.map((segment) => ({ ...segment, ...(collected.get(segment.endAt) ?? { coverage: 0, missing: [], rows: [] }) }))
}
