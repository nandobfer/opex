import { neighborsOf, reachable } from "./relations"
import type { GraphEdgeDto } from "./types"

/** Foco (hover e seleção) e caminhada pelo teclado (módulo puro). */

export type FocusMode = "direct" | "chain"

export interface GraphFocus {
    nodes: ReadonlySet<string>
    edges: ReadonlySet<string>
}

type EdgeLike = Pick<GraphEdgeDto, "id" | "source" | "target">

/** Nós e arestas em destaque: vizinhos diretos ou a cadeia inteira de pré-requisitos e dependentes. */
export function focusOf(edges: readonly EdgeLike[], key: string, mode: FocusMode): GraphFocus {
    const { before, after } = neighborsOf(edges)
    if (mode === "direct") {
        const own = edges.filter((edge) => edge.source === key || edge.target === key)
        return { nodes: new Set([key, ...own.flatMap((edge) => [edge.source, edge.target])]), edges: new Set(own.map((edge) => edge.id)) }
    }
    const up = reachable(before, key).add(key)
    const down = reachable(after, key).add(key)
    // Só ligações da própria cadeia: as entre um pré-requisito e um dependente dele por fora também contam a história.
    const inside = edges.filter((edge) => (up.has(edge.source) && up.has(edge.target)) || (down.has(edge.source) && down.has(edge.target)))
    return { nodes: new Set([...up, ...down]), edges: new Set(inside.map((edge) => edge.id)) }
}

export type WalkDirection = "left" | "right" | "up" | "down"

export interface PlacedNode {
    key: string
    x: number
    y: number
    rank: number
}

/** Próximo nó pelas setas: esquerda = pré-requisito, direita = dependente, cima/baixo = mesma camada. */
export function walk(edges: readonly EdgeLike[], placed: readonly PlacedNode[], from: string, direction: WalkDirection): string | null {
    const byKey = new Map(placed.map((node) => [node.key, node]))
    const origin = byKey.get(from)
    if (!origin) return null
    if (direction === "left" || direction === "right") {
        const { before, after } = neighborsOf(edges)
        const options = ((direction === "left" ? before : after).get(from) ?? []).flatMap((key) => byKey.get(key) ?? [])
        return options.sort((a, b) => Math.abs(a.y - origin.y) - Math.abs(b.y - origin.y) || a.y - b.y)[0]?.key ?? null
    }
    const layer = placed.filter((node) => node.rank === origin.rank).sort((a, b) => a.y - b.y || a.x - b.x)
    return layer[layer.findIndex((node) => node.key === from) + (direction === "up" ? -1 : 1)]?.key ?? null
}
