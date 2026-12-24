import { TelemetrySourceError } from "@nandobfer/integracoes/telemetria/integration/server"
import { ObservabilityRelease, type IObservabilityRelease } from "@/lib/db/models/Observability"
import { HOUR_MS, LIVE_MAX_HOURS, MIN_SEGMENT_MS } from "../constants"
import { releaseSpans } from "../logic/releases"
import { hourSegments } from "./hour-segments"
import type { ObservedProject } from "./registry"
import { collectSegments, observabilityReader, type CollectedSegment } from "./prometheus-source"

export interface LiveRead {
    segments: CollectedSegment[]
    error: string | null
    /** Parte do trecho recente ficou de fora por causa do atraso da rotina. */
    skipped: boolean
    /** Até onde o Prometheus foi lido: o último minuto inteiro ou, na falha, o começo do trecho. */
    until: number
}

const CACHE_MS = 30_000
const TIMEOUT_MS = 8_000
const cache = new Map<string, { at: number; read: Promise<LiveRead> }>()

async function load(project: ObservedProject, until: number | null, now: number): Promise<LiveRead> {
    const minute = Math.floor(now / 60_000) * 60_000
    const oldest = Math.floor(now / HOUR_MS) * HOUR_MS - LIVE_MAX_HOURS * HOUR_MS
    const from = Math.max(until ?? 0, oldest)
    const skipped = until !== null && until < oldest
    try {
        const releases = await ObservabilityRelease.find({ project: project.id, environment: "production" }).lean<IObservabilityRelease[]>()
        const spans = releaseSpans(releases.map(({ releaseId, commit, starts }) => ({ id: releaseId, commit, starts })), now)
        const segments = await collectSegments(await observabilityReader(), project, hourSegments(spans, from, minute, project.pauses), AbortSignal.timeout(TIMEOUT_MS))
        const last = segments.at(-1)
        // Um trecho final curto demais não é consultado.
        return { segments, error: null, skipped, until: last && last.endAt - last.startAt < MIN_SEGMENT_MS ? last.startAt : minute }
    } catch (error) {
        const slow = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
        if (!slow && !(error instanceof TelemetrySourceError)) throw error
        return { segments: [], error: slow ? "o Prometheus não respondeu a tempo" : (error as Error).message, skipped, until: from }
    }
}

/** Trecho ainda não consolidado. Leituras próximas dividem a mesma consulta, inclusive quando ela falha. */
export function readLive(project: ObservedProject, until: number | null, now: number): Promise<LiveRead> {
    // A versão entra na chave: um mapeamento novo vale já na próxima leitura.
    const key = `${project.id}|${project.doc.version}|${project.sdk ? 1 : 0}|${until ?? "-"}`
    const saved = cache.get(key)
    if (saved && now - saved.at < CACHE_MS && now >= saved.at) return saved.read
    for (const [item, { at }] of cache) if (now - at >= CACHE_MS) cache.delete(item)
    const read = load(project, until, now)
    cache.set(key, { at: now, read })
    read.catch(() => cache.delete(key))
    return read
}

export function clearLiveCache(): void {
    cache.clear()
}
