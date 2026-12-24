import { HOUR_MS } from "../constants"
import { withoutPauses, type Pause } from "../logic/mapping"
import { splitByRelease, type ReleaseSpan, type TimeSegment } from "../logic/releases"

/** Horas do intervalo, divididas nas trocas de versão e sem os trechos em que o projeto esteve arquivado. */
export function hourSegments(spans: readonly ReleaseSpan[], from: number, to: number, pauses: readonly Pause[] = []): TimeSegment[] {
    const segments: TimeSegment[] = []
    for (let hour = from; hour < to; hour += HOUR_MS) {
        for (const part of withoutPauses({ from: hour, to: Math.min(hour + HOUR_MS, to) }, pauses)) segments.push(...splitByRelease(spans, part.from, part.to))
    }
    return segments
}
