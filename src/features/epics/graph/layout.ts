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
/** Folga mínima entre dois cartões. */
export const BOX_MARGIN = 16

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

const overlaps = (a: NodeBox, b: NodeBox) => a.x < b.x + b.width + BOX_MARGIN && b.x < a.x + a.width + BOX_MARGIN && a.y < b.y + b.height + BOX_MARGIN && b.y < a.y + a.height + BOX_MARGIN

/**
 * Aplica as posições manuais. Elas nunca mudam sozinhas: quem se afasta é o nó automático, e só na vertical, para continuar
 * na própria camada.
 */
export function placeManual(layout: GraphLayout, manual: Readonly<Record<string, Point>>): GraphLayout {
    const fixed = [...layout.values()].flatMap((box) => (manual[box.key] ? [{ ...box, ...manual[box.key]! }] : []))
    if (!fixed.length) return layout
    const placed = [...fixed]
    const result = new Map<string, NodeBox>(fixed.map((box) => [box.key, box]))
    const automatic = [...layout.values()].filter((box) => !manual[box.key]).sort((a, b) => a.rank - b.rank || a.y - b.y)
    for (const box of automatic) {
        let current = box
        // Cada volta desce abaixo de um cartão já colocado, então termina em no máximo um passo por cartão.
        for (let hit = placed.find((other) => overlaps(current, other)); hit; hit = placed.find((other) => overlaps(current, other))) current = { ...current, y: hit.y + hit.height + BOX_MARGIN }
        placed.push(current)
        result.set(current.key, current)
    }
    return new Map([...layout.keys()].map((key) => [key, result.get(key)!]))
}

/** Assinatura do que muda o layout: progresso, mesa e título não entram. */
export const layoutSignature = (nodes: readonly LayoutNode[], edges: readonly EdgeLike[]) =>
    `${nodes.map((node) => `${node.key}:${node.width}x${node.height}`).join("|")}#${edges.map((edge) => `${edge.source}>${edge.target}`).sort().join("|")}`
