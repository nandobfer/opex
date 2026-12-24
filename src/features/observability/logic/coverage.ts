import { BLIND_TOLERANCE_MS, MIN_COVERAGE } from "../constants"
import type { MetricLayer } from "../project-metrics"
import type { CoverageDto, CoverageState } from "../types"

/** Trecho com a cobertura conhecida. `ratio: null` = o ambiente não tem alvo no Prometheus. */
export interface CoverageSegment {
    startAt: number
    endAt: number
    ratio: number | null
    expired?: boolean
    /** O alvo respondeu, mas uma métrica esperada não apareceu. */
    missing?: boolean
    /** Medições desta camada ainda sem gravação confirmada. Não muda a fração coletada, só impede afirmar que está completa. */
    unsaved?: MetricLayer
}

/**
 * Situação de um trecho. Zero medições só é "sem uso" quando a coleta comprova o zero no trecho inteiro (`proven`); faltando
 * uma parte, o uso dela é desconhecido.
 */
export function stateOf(ratio: number | null, count: number, { expired = false, proven = ratio === 1, unsaved = false } = {}): CoverageState {
    if (expired) return "expired"
    if (ratio === null) return count === 0 ? "unknown" : unsaved ? "partial" : "ok"
    if (ratio <= 0) return count > 0 ? "partial" : "uncollected"
    if (ratio < MIN_COVERAGE || unsaved) return "partial"
    if (count > 0) return "ok"
    return proven ? "unused" : "partial"
}

/** Há medições sem gravação confirmada no trecho. */
export const hasUnsaved = (segments: readonly CoverageSegment[], from: number, to: number) => segments.some(({ unsaved, startAt, endAt }) => unsaved !== undefined && startAt < to && endAt > from)

/** Cobertura do período inteiro, ponderada pelo tempo. O que não tem trecho conta como não coletado. */
export function coverageOf(all: readonly CoverageSegment[], from: number, to: number, count: number): CoverageDto {
    if (to <= from) return { state: "unknown", ratio: null }
    const unsaved = hasUnsaved(all, from, to)
    const segments = all.filter((segment) => segment.unsaved === undefined)
    if (segments.length > 0 && segments.every(({ ratio }) => ratio === null)) return { state: stateOf(null, count, { unsaved }), ratio: null }
    let collected = 0
    let expired = 0
    let known = 0
    let proven = true
    for (const segment of segments) {
        const length = Math.max(0, Math.min(segment.endAt, to) - Math.max(segment.startAt, from))
        collected += length * (segment.ratio ?? 0)
        known += length
        if (segment.expired) expired += length
        if (length > 0 && (segment.missing || length * (1 - (segment.ratio ?? 0)) > BLIND_TOLERANCE_MS)) proven = false
    }
    if (to - from - known > BLIND_TOLERANCE_MS) proven = false
    const ratio = Math.min(1, collected / (to - from))
    return { state: stateOf(ratio, count, { expired: ratio === 0 && expired > 0 && count === 0, proven, unsaved }), ratio }
}

export const COVERAGE_LABELS: Record<CoverageState, string> = {
    ok: "Coleta completa",
    partial: "Coleta parcial",
    unused: "Sem uso",
    uncollected: "Sem coleta",
    expired: "Expirado",
    unknown: "Cobertura não medida",
}

export const COVERAGE_HINTS: Record<CoverageState, string> = {
    ok: "A coleta respondeu durante todo o período.",
    partial: "Faltaram coletas no período: os totais podem estar abaixo do real.",
    unused: "A coleta respondeu e nenhuma operação foi medida. Use o projeto ou escolha outro período.",
    uncollected: "Não houve coleta no período. Confira o alvo no Prometheus e a integração Telemetria.",
    expired: "O Prometheus já apagou este período antes de ele ser consolidado.",
    unknown: "Este ambiente não tem alvo no Prometheus: não dá para separar falta de uso de falta de coleta.",
}
