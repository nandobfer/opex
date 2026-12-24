import { HOUR_MS } from "../constants"
import type { MetricGroup } from "../metric-types"

/** Versões do mapeamento no tempo (funções puras). Cada hora é sempre lida com o mapeamento que valia nela. */

export interface MappingVersion {
    /** Início da hora em que passa a valer; nulo = desde o início dos dados. */
    effectiveFrom: Date | null
    groups: MetricGroup[]
    at: Date
    by: string
}

export interface Pause {
    from: Date
    /** Nulo = ainda arquivado. */
    to: Date | null
}

export interface TimeRange {
    from: number
    to: number
}

const startOf = ({ effectiveFrom }: Pick<MappingVersion, "effectiveFrom">) => (effectiveFrom ? new Date(effectiveFrom).getTime() : -Infinity)

/** Versão que vale no instante; `null` antes da primeira. */
export function mappingAt<T extends Pick<MappingVersion, "effectiveFrom">>(versions: readonly T[], time: number): T | null {
    return versions.filter((version) => startOf(version) <= time).sort((a, b) => startOf(b) - startOf(a))[0] ?? null
}

/** Início da hora corrente: ela nunca está consolidada, então nenhuma hora fechada muda de interpretação. */
export const mappingStart = (now: number) => Math.floor(now / HOUR_MS) * HOUR_MS

const counterKey = (counter: MetricGroup["total"] | null) =>
    counter && [counter.metric, counter.outcomeLabel, counter.outcomeLabel ? [...counter.outcomes].sort((a, b) => a.value.localeCompare(b.value)).map(({ value, outcome }) => [value, outcome]) : counter.outcome]

/** Tudo o que muda a interpretação dos números. A ordem dos grupos e dos valores não conta. */
const groupKey = (group: MetricGroup) =>
    JSON.stringify([group.id, group.layer, group.operationLabel, group.operationLabel ? null : group.single, counterKey(group.total), counterKey(group.failures), group.histogram, group.limits, group.durationSum])

export const sameGroup = (a: MetricGroup, b: MetricGroup) => groupKey(a) === groupKey(b)

export function sameGroups(a: readonly MetricGroup[], b: readonly MetricGroup[]): boolean {
    return a.length === b.length && a.map(groupKey).sort().join() === b.map(groupKey).sort().join()
}

/**
 * Acrescenta uma mudança. Edições na mesma hora substituem a versão dela; voltar ao que valia antes a remove. Sem nenhuma hora
 * consolidada (`consolidated: false`), não há interpretação antiga a preservar e o mapeamento vale desde o início dos dados.
 */
export function withMapping(versions: readonly MappingVersion[], groups: MetricGroup[], { now, by, consolidated }: { now: number; by: string; consolidated: boolean }): MappingVersion[] {
    const version = { groups, at: new Date(now), by }
    if (!consolidated) return [{ ...version, effectiveFrom: null }]
    const start = mappingStart(now)
    const kept = versions.filter((item) => startOf(item) < start)
    if (sameGroups(mappingAt(kept, start)?.groups ?? [], groups)) return kept
    return [...kept, { ...version, effectiveFrom: new Date(start) }]
}

/** Mudanças de mapeamento dentro do período. */
export const mappingChanges = (versions: readonly Pick<MappingVersion, "effectiveFrom">[], { from, to }: TimeRange) => versions.map(startOf).filter((at) => at > from && at < to).sort((a, b) => a - b)

const rangeOf = ({ from, to }: Pause): TimeRange => ({ from: new Date(from).getTime(), to: to ? new Date(to).getTime() : Infinity })

/** Trechos arquivados dentro do período. */
export const pausesIn = (pauses: readonly Pause[], { from, to }: TimeRange): TimeRange[] =>
    pauses.map(rangeOf).flatMap((pause) => (pause.from < to && pause.to > from ? [{ from: Math.max(pause.from, from), to: Math.min(pause.to, to) }] : []))

/** O período sem os trechos arquivados. */
export function withoutPauses(range: TimeRange, pauses: readonly Pause[]): TimeRange[] {
    const left: TimeRange[] = []
    let cursor = range.from
    for (const pause of pausesIn(pauses, range).sort((a, b) => a.from - b.from)) {
        if (pause.from > cursor) left.push({ from: cursor, to: pause.from })
        cursor = Math.max(cursor, pause.to)
    }
    if (cursor < range.to) left.push({ from: cursor, to: range.to })
    return left
}
