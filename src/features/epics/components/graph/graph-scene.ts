import type { EpicSummaryDto } from "../../types"
import { collapseFinished, type CollapsedGraph } from "../../graph/collapse"
import { layoutGraph, layoutSignature, type GraphLayout } from "../../graph/layout"
import { linkCounts, redundantEdges } from "../../graph/relations"
import type { GraphEdgeDto, GraphNodeDto } from "../../graph/types"
import { buildFlowItems, nodeSize, type FlowItems } from "./flow-items"

/** Do grafo ao que o canvas desenha. O layout só é refeito quando nós, ligações ou recolhimento mudam. */

export interface SceneInput {
    nodes: readonly GraphNodeDto[]
    edges: readonly GraphEdgeDto[]
    epic: EpicSummaryDto
    rootKey: string
    collapseDone: boolean
}

export interface GraphScene extends CollapsedGraph {
    layout: GraphLayout
    items: FlowItems
    /** Último cálculo de layout; o número cresce a cada recálculo. */
    run: { count: number; durationMs: number }
}

export function createSceneBuilder() {
    let signature: string | null = null
    let layout: GraphLayout = new Map()
    let items: FlowItems | null = null
    let run: GraphScene["run"] = { count: 0, durationMs: 0 }
    return ({ nodes, edges, epic, rootKey, collapseDone }: SceneInput): GraphScene => {
        const visible: CollapsedGraph = collapseDone ? collapseFinished(nodes, edges, rootKey) : { nodes: [...nodes], edges: [...edges], collapsed: null }
        const boxes = visible.nodes.map((node) => ({ key: node.key, ...nodeSize(node.kind) }))
        if (visible.collapsed) boxes.push({ key: visible.collapsed.key, ...nodeSize("collapsed") })
        const next = layoutSignature(boxes, visible.edges)
        if (next !== signature) {
            const start = performance.now()
            layout = layoutGraph(boxes, visible.edges)
            run = { count: run.count + 1, durationMs: performance.now() - start }
            signature = next
        }
        // Conta sobre o grafo inteiro: recolher entregues não muda o total de pré-requisitos.
        items = buildFlowItems({ links: linkCounts(edges), nodes: visible.nodes, edges: visible.edges, collapsed: visible.collapsed, epic, layout, redundant: redundantEdges(visible.edges) }, items)
        return { ...visible, layout, items, run }
    }
}
