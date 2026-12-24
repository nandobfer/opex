import { TELEMETRY_BUCKETS } from "@nandobfer/integracoes/telemetria"
import { lossesIn, savedUntil } from "@/features/telemetry/server/flushes"
import { ObservabilityHour, ObservabilityState, type IObservabilityHour, type IObservabilityRow, type IObservabilityState } from "@/lib/db/models/Observability"
import { TelemetryRollup, type ITelemetryRollup } from "@/lib/db/models/Telemetry"
import { OPEX_PROJECT, PANEL_FEATURE, READ_TIMEOUT_MS, SDK_DELAY_MS, type ObservabilityEnvironment } from "../constants"
import type { CoverageSegment } from "../logic/coverage"
import { mappingChanges, pausesIn } from "../logic/mapping"
import type { MetricLayer } from "../metric-types"
import type { GapDto, OperationRow } from "../types"
import { readLive } from "./live"
import type { ObservedProject } from "./registry"
import { hourFormat, type ReadWindow } from "./scope"

export interface TimedRow {
    at: number
    releaseId: string | null
    row: OperationRow
    /** Já soma medições gravadas depois do corte (gravação parcial): o agregado da hora não permite separá-las. */
    beyondCut?: boolean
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

export const hydrate = (project: ObservedProject, row: IObservabilityRow): OperationRow => ({ ...row, ...project.describe(row.operation), estimated: row.estimated ?? row.count })

function sdkRow(project: ObservedProject, rollup: ITelemetryRollup): OperationRow {
    const operation = rollup.operation ?? ""
    const count = rollup.count ?? 0
    const buckets = Array.from({ length: TELEMETRY_BUCKETS.length + 1 }, (_, index) => rollup.buckets?.[String(index)] ?? 0)
    return {
        operation,
        ...project.describe(operation),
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

/** Operações do SDK: só o MongoDB. O que o Prometheus tem delas serve de conferência na integração Telemetria. */
async function readSdk(project: ObservedProject, environment: ObservabilityEnvironment, { from, to }: ReadWindow, retry = true): Promise<{ rows: TimedRow[]; confirmed: number }> {
    // Antes dos contadores: uma gravação entre as duas leituras não pode avançar o corte sem trazer o que ela gravou.
    const confirmed = await savedUntil(environment)
    const rollups = await TelemetryRollup.find({ environment, kind: "operation", hour: { $gte: new Date(from), $lt: new Date(to) } })
        .maxTimeMS(READ_TIMEOUT_MS)
        .lean<ITelemetryRollup[]>()
    const rows = rollups.map((rollup) => ({ at: rollup.hour.getTime(), releaseId: rollup.buildId ?? null, row: sdkRow(project, rollup), beyondCut: rollup.lastAt.getTime() > confirmed }))
    // Pode ser só uma gravação que terminou entre as duas leituras. Se persistir, ela entrou pela metade.
    if (retry && rows.some(({ beyondCut }) => beyondCut)) return readSdk(project, environment, { from, to }, false)
    return { rows, confirmed }
}

/**
 * Trechos em que as ações do produto podem faltar nos números: o que ainda não foi gravado e o que se perdeu num reinício.
 * Trechos e mensagens ficam dentro do período: um horário de fora dele pode estar fora da concessão de quem consulta.
 */
export async function unsavedStretches(environment: ObservabilityEnvironment, window: ReadWindow, confirmed: number, beyondCut = false): Promise<{ stretches: ReadWindow[]; gaps: GapDto[] }> {
    const stretches = await lossesIn(environment, window.from, window.to)
    const gaps: GapDto[] = []
    const last = stretches.at(-1)
    if (last) {
        const when = `de ${hourFormat.format(last.from)} a ${hourFormat.format(last.to)}`
        gaps.push({ kind: "coverage", message: `As ações do produto podem faltar nos números ${stretches.length === 1 ? when : `em ${stretches.length} trechos, o último ${when}`}: o processo reiniciou sem confirmar a gravação.` })
    }
    if (window.to > confirmed && (beyondCut || window.to - confirmed > SDK_DELAY_MS)) {
        stretches.push({ from: Math.max(window.from, confirmed), to: window.to })
        const never = `ainda não têm gravação confirmada neste ${confirmed > 0 ? "período" : "ambiente"}: podem faltar`
        const since = confirmed > window.from ? `só têm gravação confirmada até ${hourFormat.format(confirmed)}: o que veio depois pode faltar` : never
        gaps.push({ kind: "coverage", message: `As ações do produto ${since} nos números.` })
    }
    return { stretches, gaps }
}

/**
 * Medições de um projeto no período. O histórico vale até `consolidatedUntil` e o Prometheus só depois dele: a mesma hora
 * nunca vem das duas fontes, mesmo que a rotina avance durante a leitura.
 */
export async function readMeasurements(project: ObservedProject, environment: ObservabilityEnvironment, window: ReadWindow, now: number): Promise<Measurements> {
    const result: Measurements = { rows: [], panel: [], segments: [], until: { operation: window.to, request: window.to }, approximate: false, prometheus: null, gaps: [] }
    const production = environment === "production" && project.measured
    const state = production ? await ObservabilityState.findById(`${project.id}|production`).lean<IObservabilityState>() : null
    const until = state?.consolidatedUntil?.getTime() ?? null
    const [sdk, hours, live] = await Promise.all([
        project.id === OPEX_PROJECT ? readSdk(project, environment, window) : null,
        production && until !== null
            ? ObservabilityHour.find({ project: project.id, environment, hour: { $gte: new Date(window.from), $lt: new Date(Math.min(window.to, until)) } })
                  .select({ segments: 1 })
                  .maxTimeMS(READ_TIMEOUT_MS)
                  .lean<IObservabilityHour[]>()
            : [],
        production && window.to > (until ?? 0) ? readLive(project, until, now) : null,
    ])
    if (live) for (const layer of ["operation", "request"] as const) result.until[layer] = Math.min(window.to, live.until)
    if (sdk) {
        result.until.operation = Math.min(window.to, sdk.confirmed)
        const unsaved = await unsavedStretches(environment, window, sdk.confirmed, sdk.rows.some(({ beyondCut }) => beyondCut))
        for (const { from, to } of unsaved.stretches) result.segments.push({ startAt: from, endAt: to, ratio: null, unsaved: "operation" })
        result.gaps.push(...unsaved.gaps)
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
    const changes = mappingChanges(project.doc.mappings, window)
    if (changes.length > 0) result.gaps.push({ kind: "mapping", message: `As métricas deste projeto foram escolhidas de outra forma a partir de ${changes.map((at) => hourFormat.format(at)).join(" e ")}. As horas anteriores ficam como eram: os números de antes e de depois podem não ser comparáveis.` })
    for (const pause of pausesIn(project.pauses, window)) result.gaps.push({ kind: "archived", message: `O projeto esteve arquivado de ${hourFormat.format(pause.from)} a ${hourFormat.format(pause.to)}: nada foi medido nesse trecho.` })
    if (missing.size > 0) result.gaps.push({ kind: "coverage", message: `O alvo respondeu, mas sem ${[...missing].join(", ")} em parte do período: não dá para afirmar que não houve uso.` })
    result.prometheus = { state: live?.error ? (stored.length > 0 ? "partial" : "unavailable") : "ok", message: live?.error ?? null }
    if (live?.error) result.gaps.push({ kind: "source", message: `Sem o trecho mais recente: ${live.error}.` })
    if (live?.skipped) result.gaps.push({ kind: "coverage", message: "A consolidação está atrasada: parte do período recente ainda não aparece. Rode a rotina em Integrações › Crons." })
    if (until === null && !live?.error) result.gaps.push({ kind: "coverage", message: "O histórico ainda não foi consolidado. A rotina roda a cada 15 minutos." })
    return result
}
