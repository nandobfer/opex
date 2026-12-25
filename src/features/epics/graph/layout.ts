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

export const RANK_GAP = 96
export const NODE_GAP = 32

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

/** Faixa acima dos cartões onde fica o título da onda. */
export const WAVE_HEADER = 56

/**
 * Uma coluna por onda: a raiz fica antes da primeira, e a externa logo antes da primeira entrega que espera por ela. Quem
 * não tem onda (cancelada, recolhida ou externa que vem depois) fica depois do que a precede.
 */
export function layoutWaves(nodes: readonly LayoutNode[], edges: readonly EdgeLike[], waveOf: ReadonlyMap<string, number>): GraphLayout {
    if (!nodes.length) return new Map()
    const own = new Set(nodes.map((node) => node.key))
    const links = edges.filter((edge) => own.has(edge.source) && own.has(edge.target) && edge.source !== edge.target)
    const columnOf = (key: string): number => {
        const wave = waveOf.get(key)
        if (wave !== undefined) return wave
        const next = links.flatMap((edge) => (edge.source === key ? [waveOf.get(edge.target) ?? []].flat() : []))
        if (next.length) return Math.min(...next) - 1
        const before = links.flatMap((edge) => (edge.target === key ? [waveOf.get(edge.source) ?? 0] : []))
        return before.length ? Math.max(...before) + 1 : 0
    }
    const columns = new Map<number, LayoutNode[]>()
    for (const node of nodes) {
        const column = columnOf(node.key)
        columns.set(column, [...(columns.get(column) ?? []), node])
    }

    const layout = new Map<string, NodeBox>()
    let x = 16
    for (const [rank, members] of [...columns].sort(([a], [b]) => a - b)) {
        // Perto de quem vem antes, para as ligações se cruzarem menos.
        const centerOf = ({ key }: LayoutNode) => {
            const before = links.flatMap((edge) => (edge.target === key ? [layout.get(edge.source) ?? []].flat() : []))
            return before.length ? before.reduce((total, box) => total + box.y + box.height / 2, 0) / before.length : Number.POSITIVE_INFINITY
        }
        const sorted = members.map((node, index) => ({ node, index, center: centerOf(node) })).sort((a, b) => (a.center === b.center ? a.index - b.index : a.center - b.center))
        const width = Math.max(...members.map((node) => node.width))
        let y = 16 + WAVE_HEADER
        for (const { node } of sorted) {
            layout.set(node.key, { ...node, x, y, rank })
            y += node.height + NODE_GAP
        }
        x += width + RANK_GAP
    }
    return layout
}

/** Assinatura do que muda o layout: progresso, mesa e título não entram. */
export const layoutSignature = (nodes: readonly LayoutNode[], edges: readonly EdgeLike[], waveOf: ReadonlyMap<string, number> | null = null) =>
    `${waveOf ? `ondas:${[...waveOf].map(([key, wave]) => `${key}=${wave}`).join("|")}#` : ""}${nodes.map((node) => `${node.key}:${node.width}x${node.height}`).join("|")}#${edges.map((edge) => `${edge.source}>${edge.target}`).sort().join("|")}`
