import type { PercentileDto } from "../types"

/**
 * Percentil pelas faixas já somadas: devolve o limite superior da faixa ("até 250 ms"). Percentis prontos de horas ou
 * operações diferentes nunca são combinados.
 */
export function percentile(buckets: readonly number[] | null, limits: readonly number[] | null, quantile: number, minimum: number): PercentileDto | null {
    if (!buckets || !limits || buckets.length !== limits.length + 1) return null
    const total = buckets.reduce((sum, count) => sum + count, 0)
    // O aumento estimado pode dar 19,98 para 20 medições.
    if (Math.round(total) < minimum) return null
    let reached = 0
    for (let index = 0; index < buckets.length; index++) {
        reached += buckets[index]
        if (reached >= total * quantile - 1e-9) return index < limits.length ? { ms: Math.round(limits[index] * 1000), above: false } : { ms: Math.round(limits[limits.length - 1] * 1000), above: true }
    }
    return { ms: Math.round(limits[limits.length - 1] * 1000), above: true }
}

/** Faixas cumulativas do Prometheus (`le`) em contagens por faixa. `null` se faltar alguma faixa esperada. */
export function bucketsFromCumulative(byLimit: ReadonlyMap<number, number>, limits: readonly number[]): number[] | null {
    const cumulative = [...limits, Infinity].map((limit) => byLimit.get(limit))
    if (cumulative.some((value) => value === undefined)) return null
    // Cada faixa é estimada separadamente: a diferença entre duas pode ficar pouco abaixo de zero.
    let previous = 0
    return cumulative.map((value) => {
        const current = Math.max(previous, value as number)
        const own = current - previous
        previous = current
        return own
    })
}
