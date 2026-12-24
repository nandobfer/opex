import { TELEMETRY_BUCKETS } from "@nandobfer/integracoes/telemetria"
import { TELEMETRY_CATALOG } from "@/features/telemetry/catalog"
import { ObservabilityHour, ObservabilityState, type IObservabilityHour, type IObservabilityRow, type IObservabilityState } from "@/lib/db/models/Observability"
import { TelemetryFlush, TelemetryRollup, type ITelemetryFlush, type ITelemetryRollup } from "@/lib/db/models/Telemetry"
import { PANEL_FEATURE, READ_TIMEOUT_MS, SDK_DELAY_MS, type ObservabilityEnvironment } from "../constants"
import type { CoverageSegment } from "../logic/coverage"
import { PROJECT_METRICS, operationIdentity, type MetricLayer } from "../project-metrics"
import type { GapDto, OperationRow } from "../types"
import { readLive } from "./live"
import { hourFormat, type ReadWindow } from "./scope"

export interface TimedRow {
    at: number
    releaseId: string | null
    row: OperationRow
}

export interface Measurements {
    rows: TimedRow[]
    /** Operações do próprio painel, fora dos totais. */
    panel: TimedRow[]
    segments: CoverageSegment[]
    /** Até onde as medições de cada camada foram lidas. O que aconteceu depois ainda não está nos números. */
    until: Record<MetricLayer, number>
    /** Há contagens estimadas do Prometheus. */
    approximate: boolean
    prometheus: { state: "ok" | "partial" | "unavailable"; message: string | null } | null
    gaps: GapDto[]
}

/** Nome, funcionalidade e texto atuais de uma operação gravada (`grupo.valor` ou nome do SDK). */
export function describeOperation(project: string, operation: string): { feature: string; label: string } {
    const sdk = project === "opex" ? TELEMETRY_CATALOG.get(operation) : undefined
    if (sdk) return { feature: sdk.feature, label: sdk.label }
    const separator = operation.indexOf(".")
    const group = PROJECT_METRICS[project]?.find(({ id }) => id === operation.slice(0, separator))
    if (group) return operationIdentity(group, operation.slice(separator + 1))
    return { feature: separator > 0 ? operation.slice(0, separator) : "other", label: operation }
}

const hydrate = (project: string, row: IObservabilityRow): OperationRow => ({ ...row, ...describeOperation(project, row.operation), operation: row.operation, estimated: row.count })

function sdkRow(rollup: ITelemetryRollup): OperationRow {
    const operation = rollup.operation ?? ""
    const count = rollup.count ?? 0
    const buckets = Array.from({ length: TELEMETRY_BUCKETS.length + 1 }, (_, index) => rollup.buckets?.[String(index)] ?? 0)
    return {
        operation,
        ...describeOperation("opex", operation),
        layer: "operation",
        count,
        estimated: rollup.estimated ?? count,
        ok: rollup.outcome === "ok" ? count : 0,
        cancelled: rollup.outcome === "cancelled" ? count : 0,
        errors: rollup.outcome === "error" ? { [rollup.errorType ?? "unknown"]: count } : {},
        timed: count,
        totalMs: rollup.totalMs ?? 0,
        buckets,
        limits: [...TELEMETRY_BUCKETS],
    }
}

/**
 * Até onde as medições do SDK estão gravadas com certeza. Tempo decorrido não confirma nada: numa falha, os contadores ficam na
 * memória do processo. Sem o registro (ambiente que ainda roda uma versão anterior a ele), vale a última gravação conhecida.
 */
async function sdkSavedUntil(environment: ObservabilityEnvironment): Promise<number> {
    const flush = await TelemetryFlush.findById(environment).maxTimeMS(READ_TIMEOUT_MS).lean<ITelemetryFlush>()
    if (flush) return flush.savedUntil.getTime()
    const [last] = await TelemetryRollup.find({ environment, kind: "operation" }).sort({ hour: -1 }).select({ lastAt: 1 }).limit(1).maxTimeMS(READ_TIMEOUT_MS).lean<ITelemetryRollup[]>()
    return last?.lastAt.getTime() ?? 0
}

/** Operações do SDK: só o MongoDB. O que o Prometheus tem delas serve de conferência na integração Telemetria. */
async function readSdk(environment: ObservabilityEnvironment, { from, to }: ReadWindow): Promise<{ rows: TimedRow[]; savedUntil: number }> {
    // Antes dos contadores: uma gravação entre as duas leituras não pode avançar o corte sem trazer o que ela gravou.
    const savedUntil = await sdkSavedUntil(environment)
    const rollups = await TelemetryRollup.find({ environment, kind: "operation", hour: { $gte: new Date(from), $lt: new Date(to) } })
        .maxTimeMS(READ_TIMEOUT_MS)
        .lean<ITelemetryRollup[]>()
    return {
        rows: rollups.map((rollup) => ({ at: rollup.hour.getTime(), releaseId: rollup.buildId ?? null, row: sdkRow(rollup) })),
        savedUntil,
    }
}

/**
 * Medições de um projeto no período. O histórico vale até `consolidatedUntil` e o Prometheus só depois dele: a mesma hora
 * nunca vem das duas fontes, mesmo que a rotina avance durante a leitura.
 */
export async function readMeasurements(project: string, environment: ObservabilityEnvironment, window: ReadWindow, now: number): Promise<Measurements> {
    const result: Measurements = { rows: [], panel: [], segments: [], until: { operation: window.to, request: window.to }, approximate: false, prometheus: null, gaps: [] }
    const production = environment === "production" && PROJECT_METRICS[project] !== undefined
    const state = production ? await ObservabilityState.findById(`${project}|production`).lean<IObservabilityState>() : null
    const until = state?.consolidatedUntil?.getTime() ?? null
    const [sdk, hours, live] = await Promise.all([
        project === "opex" ? readSdk(environment, window) : null,
        production && until !== null
            ? ObservabilityHour.find({ project, environment, hour: { $gte: new Date(window.from), $lt: new Date(Math.min(window.to, until)) } })
                  .select({ segments: 1 })
                  .maxTimeMS(READ_TIMEOUT_MS)
                  .lean<IObservabilityHour[]>()
            : [],
        production && window.to > (until ?? 0) ? readLive(project, until, now) : null,
    ])
    if (live) for (const layer of ["operation", "request"] as const) result.until[layer] = Math.min(window.to, live.until)
    if (sdk) {
        result.until.operation = Math.min(window.to, sdk.savedUntil)
        if (window.to - sdk.savedUntil > SDK_DELAY_MS) {
            result.segments.push({ startAt: Math.max(window.from, sdk.savedUntil), endAt: window.to, ratio: null, unsaved: "operation" })
            const since = sdk.savedUntil > 0 ? `só têm gravação confirmada até ${hourFormat.format(sdk.savedUntil)}: o que veio depois pode faltar` : "ainda não têm gravação confirmada neste ambiente: podem faltar"
            result.gaps.push({ kind: "coverage", message: `As ações do produto ${since} nos números.` })
        }
    }
    for (const item of sdk?.rows ?? []) (item.row.feature === PANEL_FEATURE ? result.panel : result.rows).push(item)
    if (!production) {
        result.segments.push({ startAt: window.from, endAt: window.to, ratio: null })
        return result
    }
    const stored = hours.flatMap(({ segments }) => segments.map(({ startAt, endAt, ...segment }) => ({ ...segment, startAt: startAt.getTime(), endAt: endAt.getTime() })))
    // Um trecho que passa do fim do período traria medições de depois dele.
    const segments = [...stored, ...(live?.segments ?? [])].filter(({ startAt, endAt }) => startAt >= window.from && endAt <= window.to)
    const missing = new Set<string>()
    for (const { startAt, endAt, releaseId, coverage, missing: absent, rows } of segments) {
        result.segments.push({ startAt, endAt, ratio: coverage, missing: absent.length > 0 })
        for (const metric of absent) missing.add(metric)
        for (const row of rows) result.rows.push({ at: startAt, releaseId, row: hydrate(project, row) })
        if (rows.length > 0) result.approximate = true
    }
    for (const gap of state?.gaps ?? []) {
        if (gap.to.getTime() <= window.from || gap.from.getTime() >= window.to) continue
        result.segments.push({ startAt: gap.from.getTime(), endAt: gap.to.getTime(), ratio: 0, expired: true })
        result.gaps.push({ kind: "expired", message: "O Prometheus apagou parte do período antes da consolidação. Confira a rotina em Integrações › Crons." })
    }
    if (missing.size > 0) result.gaps.push({ kind: "coverage", message: `O alvo respondeu, mas sem ${[...missing].join(", ")} em parte do período: não dá para afirmar que não houve uso.` })
    result.prometheus = { state: live?.error ? (stored.length > 0 ? "partial" : "unavailable") : "ok", message: live?.error ?? null }
    if (live?.error) result.gaps.push({ kind: "source", message: `Sem o trecho mais recente: ${live.error}.` })
    if (live?.skipped) result.gaps.push({ kind: "coverage", message: "A consolidação está atrasada: parte do período recente ainda não aparece. Rode a rotina em Integrações › Crons." })
    if (until === null && !live?.error) result.gaps.push({ kind: "coverage", message: "O histórico ainda não foi consolidado. A rotina roda a cada 15 minutos." })
    return result
}
