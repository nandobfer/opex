import { HOUR_MS, OBSERVABILITY_TIMEZONE } from "../constants"

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: OBSERVABILITY_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" })

export interface TimeBucket {
    startAt: number
    endAt: number
}

/** Pontos da série: horas ou dias do fuso do painel. O primeiro e o último podem ser parciais. */
export function timeBuckets(from: number, to: number, resolution: "hour" | "day"): TimeBucket[] {
    const buckets: TimeBucket[] = []
    let current = ""
    for (let hour = from; hour < to; hour += HOUR_MS) {
        const key = resolution === "hour" ? String(hour) : dayFormat.format(hour)
        const endAt = Math.min(hour + HOUR_MS, to)
        if (key === current) buckets[buckets.length - 1].endAt = endAt
        else buckets.push({ startAt: hour, endAt })
        current = key
    }
    return buckets
}

/** Índice do ponto que contém o instante; -1 fora do período. */
export function bucketIndex(buckets: readonly TimeBucket[], at: number): number {
    let low = 0
    let high = buckets.length - 1
    while (low <= high) {
        const middle = (low + high) >> 1
        if (at < buckets[middle].startAt) high = middle - 1
        else if (at >= buckets[middle].endAt) low = middle + 1
        else return middle
    }
    return -1
}
