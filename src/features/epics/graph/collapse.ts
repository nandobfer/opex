import { isFinished } from "./delivery-state"
import { neighborsOf, relationId } from "./relations"
import type { GraphEdgeDto, GraphNodeDto } from "./types"

/** Recolher entregues (módulo puro): um nó "N entregues" no lugar das que não bloqueiam mais ninguém. */

export const COLLAPSED_KEY = "collapsed:done"

export interface CollapsedGraph {
    nodes: GraphNodeDto[]
    edges: GraphEdgeDto[]
    /** `null` = nada recolhido. */
    collapsed: { key: string; count: number; members: string[] } | null
}

/**
 * Quem pode ser recolhida: terminada, sem ninguém esperando por ela e com os pré-requisitos também recolhidos. Essa última
 * regra impede que o nó agrupado receba uma ligação de quem depende dele (ciclo). Externa sem pré-requisito aqui é só
 * origem e não fecha ciclo; some junto quando só atendia recolhidas.
 */
export function collapsibleKeys(nodes: readonly GraphNodeDto[], edges: readonly GraphEdgeDto[]): Set<string> {
    const dependencies = edges.filter((edge) => edge.type === "code_dependency")
    const byKey = new Map(nodes.map((node) => [node.key, node]))
    const { before } = neighborsOf(dependencies)
    const holding = new Set(dependencies.filter((edge) => !edge.satisfied && !isFinished(byKey.get(edge.target)!)).map((edge) => edge.source))
    const keys = new Set(nodes.filter((node) => node.kind === "delivery" && isFinished(node) && !holding.has(node.key)).map((node) => node.key))
    const harmless = (key: string) => keys.has(key) || (byKey.get(key)?.kind === "external" && !before.get(key)?.length)
    for (let changed = true; changed; ) {
        changed = false
        for (const key of [...keys]) {
            if ((before.get(key) ?? []).every(harmless)) continue
            keys.delete(key)
            changed = true
        }
    }
    return keys
}

export function collapseFinished(nodes: readonly GraphNodeDto[], edges: readonly GraphEdgeDto[], rootKey: string): CollapsedGraph {
    const keys = collapsibleKeys(nodes, edges)
    // Um nó só não vale o agrupamento.
    if (keys.size < 2) return { nodes: [...nodes], edges: [...edges], collapsed: null }
    const linked = new Map<string, boolean>()
    for (const edge of edges) {
        for (const [own, other] of [
            [edge.source, edge.target],
            [edge.target, edge.source],
        ] as const)
            linked.set(own, (linked.get(own) ?? false) || !keys.has(other))
    }
    const visible = nodes.filter((node) => !keys.has(node.key) && !(node.kind === "external" && linked.get(node.key) === false))
    const present = new Set(visible.map((node) => node.key))
    const result = new Map<string, GraphEdgeDto>()
    const membership = edges.find((edge) => edge.type === "membership" && keys.has(edge.target))
    if (membership) {
        const id = relationId("membership", rootKey, COLLAPSED_KEY)
        result.set(id, { ...membership, id, target: COLLAPSED_KEY })
    }
    for (const edge of edges) {
        if (keys.has(edge.source) && present.has(edge.target)) {
            const id = relationId(edge.type, COLLAPSED_KEY, edge.target)
            if (!result.has(id)) result.set(id, { ...edge, id, source: COLLAPSED_KEY })
        } else if (present.has(edge.source) && present.has(edge.target)) result.set(edge.id, edge)
    }
    return { nodes: visible, edges: [...result.values()], collapsed: { key: COLLAPSED_KEY, count: keys.size, members: [...keys] } }
}
