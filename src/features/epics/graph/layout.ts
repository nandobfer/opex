import dagre from "@dagrejs/dagre"
import type { GraphEdgeDto } from "./types"

/**
 * Layout em camadas, da esquerda para a direita (módulo PURO). Pré-requisito fica sempre à esquerda de quem depende dele.
 * Carregado sob demanda pelo canvas: o dagre não entra no pacote da lista de tarefas.
 */

export interface LayoutNode {
    key: string
    width: number
    height: number
}

export interface Point {
    x: number
    y: number
}

export interface NodeBox extends Point {
    key: string
    width: number
    height: number
    /** Camada: atraso da entrada, setas do teclado e agrupamento da lista. */
    rank: number
}

export type GraphLayout = ReadonlyMap<string, NodeBox>

const RANK_GAP = 96
const NODE_GAP = 32

type EdgeLike = Pick<GraphEdgeDto, "source" | "target">

export function layoutGraph(nodes: readonly LayoutNode[], edges: readonly EdgeLike[]): GraphLayout {
    if (!nodes.length) return new Map()
    const graph = new dagre.graphlib.Graph()
    graph.setGraph({ rankdir: "LR", nodesep: NODE_GAP, ranksep: RANK_GAP, marginx: 16, marginy: 16 })
    graph.setDefaultEdgeLabel(() => ({}))
    for (const node of nodes) graph.setNode(node.key, { width: node.width, height: node.height })
    for (const edge of edges) if (graph.hasNode(edge.source) && graph.hasNode(edge.target) && edge.source !== edge.target) graph.setEdge(edge.source, edge.target)
    dagre.layout(graph)
    // Larguras diferentes na mesma camada têm o mesmo centro no dagre.
    const centers = [...new Set(nodes.map((node) => Math.round(graph.node(node.key).x)))].sort((a, b) => a - b)
    return new Map(
        nodes.map((node) => {
            const { x, y } = graph.node(node.key)
            return [node.key, { key: node.key, width: node.width, height: node.height, x: x - node.width / 2, y: y - node.height / 2, rank: centers.indexOf(Math.round(x)) }]
        }),
    )
}

/** Assinatura do que muda o layout: progresso, mesa e título não entram. */
export const layoutSignature = (nodes: readonly LayoutNode[], edges: readonly EdgeLike[]) =>
    `${nodes.map((node) => `${node.key}:${node.width}x${node.height}`).join("|")}#${edges.map((edge) => `${edge.source}>${edge.target}`).sort().join("|")}`
