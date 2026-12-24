import { nodeStateOf } from "./delivery-state"
import { relationId } from "./relations"
import type { GraphEdgeDto, GraphNodeDto, MiniGraphDto } from "./types"

/** Projeção dos vínculos da E01 no grafo (módulo puro). */

export type DependencyLink = Omit<GraphEdgeDto, "id" | "type">

/**
 * Arestas do grafo: as dependências entre nós presentes e a filiação das entregas **iniciais** (sem pré-requisito dentro
 * do épico). Ligar a raiz a todas esconderia a ordem de trabalho.
 */
export function projectEdges(rootKey: string, nodes: readonly Pick<GraphNodeDto, "key" | "kind" | "sync" | "syncError">[], dependencies: readonly DependencyLink[]): GraphEdgeDto[] {
    const byKey = new Map(nodes.map((node) => [node.key, node]))
    const seen = new Set<string>()
    const edges: GraphEdgeDto[] = []
    const withInternal = new Set<string>()
    for (const link of dependencies) {
        const id = relationId("code_dependency", link.source, link.target)
        if (seen.has(id) || !byKey.has(link.source) || !byKey.has(link.target)) continue
        seen.add(id)
        if (byKey.get(link.source)?.kind === "delivery") withInternal.add(link.target)
        edges.push({ ...link, id, type: "code_dependency" })
    }
    const memberships = nodes
        .filter((node) => node.kind === "delivery" && !withInternal.has(node.key))
        .map((node): GraphEdgeDto => ({
            id: relationId("membership", rootKey, node.key),
            type: "membership",
            source: rootKey,
            target: node.key,
            satisfied: true,
            via: null,
            reason: null,
            message: null,
            exception: null,
            version: null,
            sync: node.sync,
            syncError: node.syncError,
        }))
    return [...memberships, ...edges]
}

/** Grafo mínimo para a miniatura da galeria (sem títulos nem detalhes). */
export function miniGraph(nodes: readonly GraphNodeDto[], edges: readonly GraphEdgeDto[]): MiniGraphDto {
    return {
        nodes: nodes.map((node) => ({ key: node.key, kind: node.kind, tone: node.kind === "epic" ? "muted" : nodeStateOf(node).tone })),
        edges: edges.map(({ source, target }) => ({ source, target })),
    }
}
