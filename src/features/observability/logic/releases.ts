/** Versões no tempo (funções puras): intervalos no ar, trocas e o que cada troca trouxe ou retirou. */

export interface ReleaseStarts {
    id: string
    commit: string | null
    starts: readonly (Date | string)[]
}

export interface ReleaseSpan {
    id: string
    commit: string | null
    startAt: number
    endAt: number
}

/** Quando cada versão esteve no ar. Um início encerra o anterior; reinícios seguidos da mesma versão formam um só trecho. */
export function releaseSpans(releases: readonly ReleaseStarts[], until: number): ReleaseSpan[] {
    const starts = releases.flatMap(({ id, commit, starts: all }) => all.map((at) => ({ id, commit, at: new Date(at).getTime() }))).sort((a, b) => a.at - b.at)
    const spans: ReleaseSpan[] = []
    for (const { id, commit, at } of starts) {
        if (at >= until) break
        const last = spans.at(-1)
        if (last?.id === id) continue
        if (last) last.endAt = at
        spans.push({ id, commit, startAt: at, endAt: until })
    }
    return spans
}

export interface TimeSegment {
    startAt: number
    endAt: number
    releaseId: string | null
}

/** Divide o intervalo nos instantes de troca. Antes da primeira versão conhecida, `releaseId` é nulo. */
export function splitByRelease(spans: readonly ReleaseSpan[], from: number, to: number): TimeSegment[] {
    const segments: TimeSegment[] = []
    let cursor = from
    for (const span of spans) {
        const startAt = Math.max(span.startAt, from)
        const endAt = Math.min(span.endAt, to)
        if (endAt <= startAt) continue
        if (startAt > cursor) segments.push({ startAt: cursor, endAt: startAt, releaseId: null })
        segments.push({ startAt, endAt, releaseId: span.id })
        cursor = endAt
    }
    if (cursor < to) segments.push({ startAt: cursor, endAt: to, releaseId: null })
    return segments
}

/** Diferença entre dois commits, como o GitHub a informou. */
export interface CommitDiff {
    added: readonly string[]
    removed: readonly string[]
}

export const commitPair = (base: string | null, head: string) => `${base ?? ""}..${head}`

/**
 * Trechos em que o commit de uma entrega esteve no ar: entra na troca que o trouxe e sai na que o retirou (rollback).
 * `unchecked` = alguma troca não pôde ser conferida, então a lista pode estar incompleta.
 */
export function spansWithCommit(spans: readonly ReleaseSpan[], diffs: ReadonlyMap<string, CommitDiff>, sha: string): { spans: ReleaseSpan[]; unchecked: boolean } {
    const found: ReleaseSpan[] = []
    let present: boolean | null = null
    let unchecked = false
    spans.forEach((span, index) => {
        const previous = spans[index - 1]
        const diff = span.commit ? diffs.get(commitPair(previous?.commit ?? null, span.commit)) : undefined
        if (!diff) {
            // O mesmo commit no ar de novo não muda nada; sem comparação, não se sabe mais.
            if (!(previous?.commit && previous.commit === span.commit)) {
                unchecked = true
                present = null
            }
        } else if (diff.added.some((item) => sameCommit(item, sha))) present = true
        else if (diff.removed.some((item) => sameCommit(item, sha))) present = false
        if (present) found.push(span)
    })
    return { spans: found, unchecked }
}

/** Os deploys guardam o commit abreviado. */
export function sameCommit(a: string, b: string): boolean {
    const length = Math.min(a.length, b.length)
    return length >= 7 && a.slice(0, length).toLowerCase() === b.slice(0, length).toLowerCase()
}

export const releaseName = ({ version, commit, id }: { version: string | null; commit: string | null; id: string }) => {
    if (commit) return version ? `${version}+${commit.slice(0, 7)}` : commit.slice(0, 7)
    return version ?? id
}
