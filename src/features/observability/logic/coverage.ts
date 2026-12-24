import { MIN_COVERAGE } from "../constants"
import type { CoverageDto, CoverageState } from "../types"

/** Trecho com a cobertura conhecida. `ratio: null` = o ambiente não tem alvo no Prometheus. */
export interface CoverageSegment {
    startAt: number
    endAt: number
    ratio: number | null
    expired?: boolean
}

/** Situação de um trecho. Zero medições com coleta é "sem uso"; sem coleta, não se sabe. */
export function stateOf(ratio: number | null, count: number, expired = false): CoverageState {
    if (expired) return "expired"
    if (ratio === null) return count > 0 ? "ok" : "unknown"
    if (ratio <= 0) return count > 0 ? "partial" : "uncollected"
    if (ratio < MIN_COVERAGE) return "partial"
    return count > 0 ? "ok" : "unused"
}

/** Cobertura do período inteiro, ponderada pelo tempo. O que não tem trecho conta como não coletado. */
export function coverageOf(segments: readonly CoverageSegment[], from: number, to: number, count: number): CoverageDto {
    if (to <= from) return { state: "unknown", ratio: null }
    if (segments.length > 0 && segments.every(({ ratio }) => ratio === null)) return { state: stateOf(null, count), ratio: null }
    let collected = 0
    let expired = 0
    for (const segment of segments) {
        const length = Math.max(0, Math.min(segment.endAt, to) - Math.max(segment.startAt, from))
        collected += length * (segment.ratio ?? 0)
        if (segment.expired) expired += length
    }
    const ratio = Math.min(1, collected / (to - from))
    return { state: stateOf(ratio, count, ratio === 0 && expired > 0 && count === 0), ratio }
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
