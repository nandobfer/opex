import { neighborsOf } from "./relations"
import type { GraphEdgeDto, GraphNodeDto } from "./types"

/**
 * Ondas de entregas (módulo PURO): cada entrega fica logo depois do seu pré-requisito mais distante, e as da mesma onda
 * podem andar em paralelo. A externa não forma onda: aparece como condição de quem depende dela.
 */

export type WaveNode = Pick<GraphNodeDto, "key" | "label" | "kind" | "counted" | "order">
export type WaveEdge = Pick<GraphEdgeDto, "source" | "target" | "type" | "satisfied" | "via">

export interface EpicWave {
    /** 1-based. */
    number: number
    keys: string[]
}

export interface EpicWaves {
    waves: EpicWave[]
    waveOf: ReadonlyMap<string, number>
    /** Entrega → rótulos dos pré-requisitos de fora ainda pendentes. */
    conditions: ReadonlyMap<string, string[]>
}

export function wavesOf(nodes: readonly WaveNode[], edges: readonly WaveEdge[]): EpicWaves {
    const counted = nodes.filter((node) => node.kind === "delivery" && node.counted)
    const own = new Set(counted.map((node) => node.key))
    const labels = new Map(nodes.map((node) => [node.key, node.label]))
    // A dependência liberada por exceção não obriga a esperar.
    const dependencies = edges.filter((edge) => edge.type === "code_dependency" && edge.via !== "exception" && own.has(edge.target))
    const { before } = neighborsOf(dependencies.filter((edge) => own.has(edge.source)))

    const waveOf = new Map<string, number>()
    const visiting = new Set<string>()
    const visit = (key: string): number => {
        const known = waveOf.get(key)
        if (known) return known
        if (visiting.has(key)) return 0
        visiting.add(key)
        const wave = Math.max(0, ...(before.get(key) ?? []).map(visit)) + 1
        visiting.delete(key)
        waveOf.set(key, wave)
        return wave
    }
    const sorted = [...counted].sort((a, b) => a.order - b.order)
    for (const node of sorted) visit(node.key)

    const conditions = new Map<string, string[]>()
    for (const edge of dependencies) if (!own.has(edge.source) && !edge.satisfied) conditions.set(edge.target, [...(conditions.get(edge.target) ?? []), labels.get(edge.source) ?? edge.source])

    const count = Math.max(0, ...waveOf.values())
    return {
        waves: Array.from({ length: count }, (_, index) => ({ number: index + 1, keys: sorted.filter((node) => waveOf.get(node.key) === index + 1).map((node) => node.key) })).filter((wave) => wave.keys.length),
        waveOf,
        conditions,
    }
}
