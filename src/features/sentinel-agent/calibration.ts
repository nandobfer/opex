import { CALIBRATION_THRESHOLDS, type SentinelCategory, type SentinelExecution } from "./constants"
import { classifyHunk } from "./decide"
import type { CalibrationReport, CalibrationThresholdRow, ForcedBy, ThresholdSuggestion } from "./types"

/**
 * Métricas da calibração (backtest, OPE-232): compara as notas do Sentinela com o que aconteceu de fato nas
 * mesas antigas — planos que o dono pediu para revisar e trechos com achado bloqueante do Adversário. O limiar
 * sugerido maximiza cobertura − ruído (somando planos e desvios). Módulo puro.
 */

export interface PlanSample {
    /** O dono pediu revisão desta versão do plano (correção do plano). */
    revised: boolean
    items: { score: number | null; forced: boolean }[]
}

export interface HunkSample {
    score: number | null
    /** O trecho coincide com arquivo/linha de um achado bloqueante do Adversário. */
    finding: boolean
    /**
     * O que a tabela de decisão da conferência usa além da nota (OPE-248, F5): cobertura pelo decidido, categorias e
     * tema/caminho obrigatório. Sem eles (amostras antigas), conta só a nota ≥ limiar.
     */
    inPlan?: number | null
    categories?: readonly SentinelCategory[]
    forcedBy?: ForcedBy
}

/** O trecho pararia a mesa neste limiar? A mesma tabela da conferência (`classifyHunk`): só `deviation` para. */
export function hunkStops(hunk: HunkSample, threshold: number): boolean {
    if (hunk.inPlan === undefined && hunk.categories === undefined && hunk.forcedBy === undefined) return hunk.score !== null && hunk.score >= threshold
    return classifyHunk({ score: hunk.score, inPlan: hunk.inPlan ?? null, forcedBy: hunk.forcedBy ?? null, approved: false, categories: hunk.categories ?? [] }, threshold) === "deviation"
}

const ratio = (part: number, total: number) => (total ? part / total : null)
const round = (value: number | null) => (value === null ? null : Math.round(value * 1000) / 1000)

export function thresholdRow(threshold: number, plans: readonly PlanSample[], hunks: readonly HunkSample[]): CalibrationThresholdRow {
    const decisionsOf = (plan: PlanSample) => plan.items.filter((item) => item.forced || (item.score !== null && item.score >= threshold)).length
    const revised = plans.filter((plan) => plan.revised)
    const approved = plans.filter((plan) => !plan.revised)
    const withFinding = hunks.filter((hunk) => hunk.finding)
    const without = hunks.filter((hunk) => !hunk.finding)
    const high = (hunk: HunkSample) => hunkStops(hunk, threshold)
    return {
        threshold,
        planRecall: round(ratio(revised.filter((plan) => decisionsOf(plan) > 0).length, revised.length)),
        planNoise: round(ratio(approved.filter((plan) => decisionsOf(plan) > 0).length, approved.length)),
        decisionsPerPlan: plans.length ? Math.round((plans.reduce((sum, plan) => sum + decisionsOf(plan), 0) / plans.length) * 100) / 100 : null,
        deviationRecall: round(ratio(withFinding.filter(high).length, withFinding.length)),
        deviationNoise: round(ratio(without.filter(high).length, without.length)),
    }
}

/**
 * Ganho do limiar: cobertura − ruído (partes sem base ficam de fora). Por execução (OPE-248): a triagem só pelos
 * planos, a conferência só pelos trechos; sem execução, a soma das duas (sugestão única antiga).
 */
export function rowGain(row: CalibrationThresholdRow, execution?: SentinelExecution): number | null {
    const parts: number[] = []
    if (execution !== "review" && row.planRecall !== null && row.planNoise !== null) parts.push(row.planRecall - row.planNoise)
    if (execution !== "triage" && row.deviationRecall !== null && row.deviationNoise !== null) parts.push(row.deviationRecall - row.deviationNoise)
    return parts.length ? parts.reduce((sum, value) => sum + value, 0) : null
}

export function calibrationRows(plans: readonly PlanSample[], hunks: readonly HunkSample[], thresholds: readonly number[] = CALIBRATION_THRESHOLDS): CalibrationThresholdRow[] {
    return thresholds.map((threshold) => thresholdRow(threshold, plans, hunks))
}

/** Limiar com o maior ganho (empate: o maior limiar, menos interrupções). `null` sem base. */
export function suggestThreshold(rows: readonly CalibrationThresholdRow[], execution?: SentinelExecution): ThresholdSuggestion {
    let best: { row: CalibrationThresholdRow; gain: number } | null = null
    for (const row of rows) {
        const gain = rowGain(row, execution)
        if (gain === null) continue
        if (!best || gain > best.gain || (gain === best.gain && row.threshold > best.row.threshold)) best = { row, gain }
    }
    if (!best) {
        if (execution === "triage") return { threshold: null, reason: "Sem base suficiente: nenhum plano revisado/aprovado na amostra." }
        if (execution === "review") return { threshold: null, reason: "Sem base suficiente: nenhum trecho de PR avaliado com e sem achado na amostra." }
        return { threshold: null, reason: "Sem base suficiente: nenhum plano revisado/aprovado nem trecho com achado na amostra." }
    }
    const pct = (value: number | null) => (value === null ? "—" : `${Math.round(value * 100)}%`)
    const { row } = best
    const plans = `planos revisados com decisão ${pct(row.planRecall)} × aprovados sem revisão com decisão ${pct(row.planNoise)}`
    const hunks = `trechos com achado bloqueante marcados ${pct(row.deviationRecall)} × sem achado ${pct(row.deviationNoise)}`
    const detail = execution === "triage" ? plans : execution === "review" ? hunks : `${plans}; ${hunks}`
    return { threshold: row.threshold, reason: `Em ${row.threshold}%: ${detail} (maior cobertura − ruído).` }
}

/** Sugestão de cada execução a partir das linhas (também recalcula os relatórios anteriores à OPE-248). */
export function suggestionsOf(rows: readonly CalibrationThresholdRow[]): CalibrationReport["suggested"] {
    return { triage: suggestThreshold(rows, "triage"), review: suggestThreshold(rows, "review") }
}

/** Relatório gravado antes da OPE-248 (sem `suggested`): as sugestões por execução vêm das linhas gravadas. */
export function normalizeCalibrationReport(report: CalibrationReport | null | undefined): CalibrationReport | null {
    if (!report) return null
    return report.suggested ? report : { ...report, suggested: suggestionsOf(report.rows ?? []) }
}

export function buildCalibrationReport(input: { plans: readonly PlanSample[]; planFailures: number; hunks: readonly HunkSample[]; mesas: number; hunkFailures: number; notes?: string[] }): CalibrationReport {
    const rows = calibrationRows(input.plans, input.hunks)
    const suggestion = suggestThreshold(rows)
    return {
        plans: { evaluated: input.plans.length, revised: input.plans.filter((plan) => plan.revised).length, approved: input.plans.filter((plan) => !plan.revised).length, failed: input.planFailures },
        deviations: { mesas: input.mesas, hunks: input.hunks.length, withFindings: input.hunks.filter((hunk) => hunk.finding).length, failed: input.hunkFailures },
        rows,
        suggestedThreshold: suggestion.threshold,
        reason: suggestion.reason,
        suggested: suggestionsOf(rows),
        notes: input.notes ?? [],
    }
}

/** O trecho coincide com um achado (mesmo arquivo e a linha dentro do trecho, com folga de 3 linhas). */
export function hunkHasFinding(hunk: { file: string; newStart: number; newLines: number }, findings: readonly { file: string | null; line: number | null }[]): boolean {
    return findings.some((finding) => {
        if (!finding.file) return false
        const file = finding.file.replace(/^\.\//, "")
        if (!hunk.file.endsWith(file) && !file.endsWith(hunk.file)) return false
        if (finding.line === null) return true
        return finding.line >= hunk.newStart - 3 && finding.line <= hunk.newStart + Math.max(hunk.newLines, 1) + 3
    })
}
