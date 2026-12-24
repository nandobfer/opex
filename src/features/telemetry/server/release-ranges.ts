import type { ITelemetryRelease } from "@/lib/db/models/Telemetry"

export interface ReleaseRange {
    buildId: string
    startAt: number
    endAt: number
}

/**
 * Intervalos em que cada build esteve no ar dentro do período. Um início encerra o intervalo do anterior; reinícios seguidos
 * do mesmo build formam um só. O Prometheus não guarda a versão: é por aqui que a contagem dele é associada a ela.
 */
export function releaseRanges(releases: readonly Pick<ITelemetryRelease, "buildId" | "startedAt" | "starts">[], from: number, to: number): ReleaseRange[] {
    const starts = releases
        .flatMap(({ buildId, startedAt, starts: all }) => (all?.length ? all : [startedAt]).map((at) => ({ buildId, at: new Date(at).getTime() })))
        .sort((a, b) => a.at - b.at)
    const ranges: ReleaseRange[] = []
    starts.forEach(({ buildId, at }, index) => {
        const startAt = Math.max(at, from)
        const endAt = Math.min(starts[index + 1]?.at ?? to, to)
        if (endAt <= startAt) return
        const last = ranges.at(-1)
        if (last?.buildId === buildId) last.endAt = endAt
        else ranges.push({ buildId, startAt, endAt })
    })
    return ranges
}
