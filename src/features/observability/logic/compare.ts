import { MAX_VOLUME_RATIO, MIN_COVERAGE, MIN_SAMPLE_COMPARE } from "../constants"
import { featureLabel } from "../project-metrics"
import type { ComparisonDto, ComparisonRowDto, CoverageDto, OperationRow, StatsDto, Verdict } from "../types"
import { groupByOperation, statsOf } from "./merge"

const Z = 1.96

/** Intervalo de Wilson: continua válido com poucas medições e com zero erro. */
export function wilson(errors: number, attempts: number): { low: number; high: number } | null {
    if (attempts <= 0) return null
    const rate = errors / attempts
    const z2 = (Z * Z) / attempts
    const center = (rate + z2 / 2) / (1 + z2)
    const spread = (Z * Math.sqrt((rate * (1 - rate)) / attempts + z2 / (4 * attempts))) / (1 + z2)
    return { low: Math.max(0, center - spread), high: Math.min(1, center + spread) }
}

/** Diferença entre duas taxas (B − A), pelo método de Newcombe. */
export function rateDifference(a: StatsDto, b: StatsDto): { low: number; high: number } | null {
    const intervalA = wilson(a.errors, a.attempts)
    const intervalB = wilson(b.errors, b.attempts)
    if (!intervalA || !intervalB) return null
    const rateA = a.errors / a.attempts
    const rateB = b.errors / b.attempts
    const difference = rateB - rateA
    return {
        low: difference - Math.sqrt((rateB - intervalB.low) ** 2 + (intervalA.high - rateA) ** 2),
        high: difference + Math.sqrt((intervalB.high - rateB) ** 2 + (rateA - intervalA.low) ** 2),
    }
}

const minus = (b: number | null, a: number | null) => (a === null || b === null ? null : b - a)

function alertsOf(a: StatsDto, b: StatsDto, coverageA: CoverageDto, coverageB: CoverageDto): string[] {
    const alerts: string[] = []
    const smallest = Math.min(a.attempts, b.attempts)
    if (a.unclassified + b.unclassified > 0) alerts.push("Parte das medições não informa o resultado: a taxa de erro não as considera.")
    if (Math.min(a.count, b.count) > 0 && smallest === 0) alerts.push("Um dos lados não tem resultado medido: não dá para comparar os erros.")
    else if (smallest === 0) alerts.push("Um dos lados não tem medições: não há o que comparar.")
    else if (smallest < MIN_SAMPLE_COMPARE) alerts.push(`Poucas medições: um dos lados tem ${smallest} (o mínimo é ${MIN_SAMPLE_COMPARE}).`)
    const largest = Math.max(a.attempts, b.attempts)
    if (smallest > 0 && largest > smallest * MAX_VOLUME_RATIO) alerts.push(`Volumes muito diferentes: ${a.attempts} e ${b.attempts}.`)
    if ([coverageA, coverageB].some(({ ratio }) => ratio !== null && ratio < MIN_COVERAGE)) alerts.push("Faltam coletas em um dos lados.")
    if (a.sampling !== null && b.sampling !== null && Math.abs(a.sampling - b.sampling) > 0.05) alerts.push("As amostragens são diferentes.")
    return alerts
}

export function compareStats(a: StatsDto, b: StatsDto, coverageA: CoverageDto, coverageB: CoverageDto): ComparisonDto {
    const interval = rateDifference(a, b)
    const alerts = alertsOf(a, b, coverageA, coverageB)
    const enough = Math.min(a.attempts, b.attempts) >= MIN_SAMPLE_COMPARE
    let verdict: Verdict = "inconclusive"
    if (enough && interval && interval.low > 0) verdict = "worse"
    if (enough && interval && interval.high < 0) verdict = "better"
    return {
        a,
        b,
        delta: { count: b.count - a.count, countRatio: a.count > 0 ? b.count / a.count - 1 : null, errorRate: minus(b.errorRate, a.errorRate), averageMs: minus(b.averageMs, a.averageMs) },
        errorRateInterval: interval,
        verdict,
        alerts,
    }
}

/** Compara operação a operação. Uma operação que só existe num lado também aparece. */
export function compareOperations(rowsA: readonly OperationRow[], rowsB: readonly OperationRow[], coverageA: CoverageDto, coverageB: CoverageDto): ComparisonRowDto[] {
    const a = new Map(groupByOperation(rowsA).map((row) => [row.operation, row]))
    const b = new Map(groupByOperation(rowsB).map((row) => [row.operation, row]))
    const rows = [...new Set([...a.keys(), ...b.keys()])].map((operation) => {
        const base = (b.get(operation) ?? a.get(operation)) as OperationRow
        const side = (row: OperationRow | undefined) => statsOf(row ? [row] : [])
        return { operation, label: base.label, feature: base.feature, featureLabel: featureLabel(base.feature), layer: base.layer, ...compareStats(side(a.get(operation)), side(b.get(operation)), coverageA, coverageB) }
    })
    const rank: Record<Verdict, number> = { worse: 0, better: 1, inconclusive: 2 }
    return rows.sort((left, right) => rank[left.verdict] - rank[right.verdict] || (right.delta.errorRate ?? 0) - (left.delta.errorRate ?? 0) || right.b.count - left.b.count)
}
