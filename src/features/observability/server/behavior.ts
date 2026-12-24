import { TelemetrySourceError, umamiAccessOf, umamiReader } from "@nandobfer/integracoes/telemetria/integration/server"
import { getIntegrationConfig } from "@/lib/integrations/runtime"
import { DAY_MS, HOUR_MS, OBSERVABILITY_TIMEZONE } from "../constants"
import { withoutPauses, type TimeRange } from "../logic/mapping"
import type { BehaviorDto, GapDto } from "../types"
import type { ObservedProject } from "./registry"
import type { ReadWindow } from "./scope"

export interface BehaviorRead {
    data: BehaviorDto | null
    state: "ok" | "partial" | "unavailable"
    message: string | null
    gaps: GapDto[]
}

const CACHE_MS = 60_000
const TIMEOUT_MS = 8_000
const MAX_DAYS = 179
const MAX_EVENTS = 20
const cache = new Map<string, { at: number; read: Promise<BehaviorRead> }>()

/** Soma as contagens de mesmo nome dos trechos lidos. */
function mergeCounts(parts: readonly (readonly { key: string; count: number }[])[]): Map<string, number> {
    const totals = new Map<string, number>()
    for (const { key, count } of parts.flat()) totals.set(key, (totals.get(key) ?? 0) + count)
    return totals
}

/** O site segue recebendo visitas com o projeto arquivado: só entram os trechos em que ele era acompanhado. */
async function load({ pauses, doc: { website } }: ObservedProject, { from, to }: ReadWindow, previous: ReadWindow | null): Promise<BehaviorRead> {
    const missing = (message: string): BehaviorRead => ({ data: null, state: "unavailable", message, gaps: [{ kind: "source", message: `Sem dados de comportamento: ${message}` }] })
    if (!website) return missing("nenhum site do Umami escolhido para este projeto.")
    const { id } = website
    const startAt = Math.max(from, to - MAX_DAYS * DAY_MS)
    const unit = to - startAt <= 48 * HOUR_MS ? "hour" : "day"
    const parts = withoutPauses({ from: startAt, to }, pauses)
    if (parts.length === 0) return missing("o projeto esteve arquivado no período inteiro.")
    const before = previous ? withoutPauses(previous, pauses) : []
    const signal = AbortSignal.timeout(TIMEOUT_MS)
    try {
        const reader = umamiReader(umamiAccessOf(await getIntegrationConfig("telemetria")))
        const pageviewsIn = async (ranges: readonly TimeRange[]) => {
            let total = 0
            for (const range of ranges) total += await reader.pageviews(id, range.from, range.to, signal)
            return total
        }
        // O total vem primeiro: ele faz o login que as demais leituras reaproveitam.
        const pageviews = await pageviewsIn(parts)
        const [seriesParts, eventParts, previousPageviews] = await Promise.all([
            Promise.all(parts.map((part) => reader.pageviewSeries(id, { startAt: part.from, endAt: part.to, unit, timezone: OBSERVABILITY_TIMEZONE }, signal))),
            Promise.all(parts.map((part) => reader.events(id, part.from, part.to, signal))),
            before.length > 0 ? pageviewsIn(before) : null,
        ])
        // Um dia dividido por um arquivamento aparece nos dois trechos.
        const series = [...mergeCounts(seriesParts.map((part) => part.map(({ bucket, count }) => ({ key: bucket, count }))))].map(([bucket, count]) => ({ bucket, count }))
        const events = [...mergeCounts(eventParts.map((part) => part.map(({ name, count }) => ({ key: name, count }))))].map(([name, count]) => ({ name, count }))
        const gaps: GapDto[] = startAt > from ? [{ kind: "limit", message: `O comportamento mostra só os últimos ${MAX_DAYS} dias do período.` }] : []
        return { data: { pageviews, previousPageviews, series, events: events.sort((a, b) => b.count - a.count).slice(0, MAX_EVENTS) }, state: gaps.length ? "partial" : "ok", message: null, gaps }
    } catch (error) {
        if (!(error instanceof TelemetrySourceError)) throw error
        return missing(error.message)
    }
}

/** Páginas vistas e eventos do Umami. Uma falha vira lacuna e não derruba o resto da resposta. */
export function readBehavior(project: ObservedProject, window: ReadWindow, previous: ReadWindow | null, now: number): Promise<BehaviorRead> {
    const minute = Math.floor(window.to / 60_000)
    const key = `${project.id}|${project.doc.version}|${project.doc.website?.id ?? ""}|${window.from}|${minute}|${previous ? 1 : 0}`
    const saved = cache.get(key)
    if (saved && now >= saved.at && now - saved.at < CACHE_MS) return saved.read
    for (const [item, { at }] of cache) if (now - at >= CACHE_MS) cache.delete(item)
    const read = load(project, window, previous)
    cache.set(key, { at: now, read })
    read.catch(() => cache.delete(key))
    return read
}

export function clearBehaviorCache(): void {
    cache.clear()
}
