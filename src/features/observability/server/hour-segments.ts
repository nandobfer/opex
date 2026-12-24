import { HOUR_MS } from "../constants"
import { splitByRelease, type ReleaseSpan, type TimeSegment } from "../logic/releases"

/** Horas do intervalo, divididas nas trocas de versão. */
export function hourSegments(spans: readonly ReleaseSpan[], from: number, to: number): TimeSegment[] {
    const segments: TimeSegment[] = []
    for (let hour = from; hour < to; hour += HOUR_MS) segments.push(...splitByRelease(spans, hour, Math.min(hour + HOUR_MS, to)))
    return segments
}
