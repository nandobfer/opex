import { TelemetrySourceError, umamiAccessOf, umamiReader } from "@nandobfer/integracoes/telemetria/integration/server"
import { ObservabilityState, type IObservabilityState } from "@/lib/db/models/Observability"
import { getIntegrationConfig } from "@/lib/integrations/runtime"
import { DAY_MS, HOUR_MS, OBSERVABILITY_TIMEZONE } from "../constants"
import type { BehaviorDto, GapDto } from "../types"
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

async function load(project: string, { from, to }: ReadWindow, previous: ReadWindow | null): Promise<BehaviorRead> {
    const missing = (message: string): BehaviorRead => ({ data: null, state: "unavailable", message, gaps: [{ kind: "source", message: `Sem dados de comportamento: ${message}` }] })
    const state = await ObservabilityState.findById(`${project}|production`).select({ umami: 1 }).lean<Pick<IObservabilityState, "umami">>()
    if (!state?.umami?.websiteId) return missing(state?.umami?.message ?? "O Umami ainda não foi verificado.")
    const id = state.umami.websiteId
    const startAt = Math.max(from, to - MAX_DAYS * DAY_MS)
    const unit = to - startAt <= 48 * HOUR_MS ? "hour" : "day"
    const range = { startAt, endAt: to, unit, timezone: OBSERVABILITY_TIMEZONE } as const
    const signal = AbortSignal.timeout(TIMEOUT_MS)
    try {
        const reader = umamiReader(umamiAccessOf(await getIntegrationConfig("telemetria")))
        // O total vem primeiro: ele faz o login que as demais leituras reaproveitam.
        const pageviews = await reader.pageviews(id, startAt, to, signal)
        const [series, events, previousPageviews] = await Promise.all([reader.pageviewSeries(id, range, signal), reader.events(id, startAt, to, signal), previous ? reader.pageviews(id, previous.from, previous.to, signal) : 0])
        const gaps: GapDto[] = startAt > from ? [{ kind: "limit", message: `O comportamento mostra só os últimos ${MAX_DAYS} dias do período.` }] : []
        return { data: { pageviews, previousPageviews, series, events: [...events].sort((a, b) => b.count - a.count).slice(0, MAX_EVENTS) }, state: gaps.length ? "partial" : "ok", message: null, gaps }
    } catch (error) {
        if (!(error instanceof TelemetrySourceError)) throw error
        return missing(error.message)
    }
}

/** Páginas vistas e eventos do Umami. Uma falha vira lacuna e não derruba o resto da resposta. */
export function readBehavior(project: string, window: ReadWindow, previous: ReadWindow | null, now: number): Promise<BehaviorRead> {
    const minute = Math.floor(window.to / 60_000)
    const key = `${project}|${window.from}|${minute}|${previous ? 1 : 0}`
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
