import type { EpicSummaryDto } from "../../types"
import { collapseFinished, type CollapsedGraph } from "../../graph/collapse"
import { collapseCycles, cyclePlaces, CYCLE_NODE_SIZE, type CycledGraph, type CycleGroup } from "../../graph/cycles"
import { evolutionEdges, evolutionPlaces, ANALYSIS_NODE_SIZE, NO_EVOLUTION, originsByTask, PROPOSAL_NODE_SIZE } from "../../graph/evolution"
import { layoutEpic, placesSignature } from "../../graph/evolution-layout"
import { layoutSignature, type GraphLayout } from "../../graph/layout"
import { linkCounts, redundantEdges } from "../../graph/relations"
import type { GraphEdgeDto, GraphEvolutionDto, GraphNodeDto } from "../../graph/types"
import { buildFlowItems, nodeSize, type FlowItems } from "./flow-items"

/** Do grafo ao que o canvas desenha. O layout só é refeito quando nós, ligações ou recolhimento mudam. */

export interface SceneInput {
    nodes: readonly GraphNodeDto[]
    edges: readonly GraphEdgeDto[]
    epic: EpicSummaryDto
    rootKey: string
    collapseDone: boolean
    /** Visualização em ondas; sem ela, camadas por dependência. */
    waveOf?: ReadonlyMap<string, number> | null
    /** Entregas do caminho crítico em destaque. */
    critical?: readonly string[] | null
    /** Análises, propostas e origens; ausente = nenhuma. */
    evolution?: GraphEvolutionDto
    /** Ciclos encerrados a mostrar num só cartão; só nas camadas por dependência. */
    cycles?: readonly CycleGroup[]
}

export interface GraphScene extends CollapsedGraph {
    /** Sem as análises que estão dentro de um ciclo recolhido. */
    evolution: GraphEvolutionDto
    cycles: CycleGroup[]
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
    return ({ nodes, edges, epic, rootKey, collapseDone, waveOf = null, critical = null, evolution: all = NO_EVOLUTION, cycles: groups = [] }: SceneInput): GraphScene => {
        const visible: CollapsedGraph = collapseDone ? collapseFinished(nodes, edges, rootKey) : { nodes: [...nodes], edges: [...edges], collapsed: null }
        // Em ondas a origem aparece como selo: as linhas atravessariam todas as colunas.
        const cycled: CycledGraph = waveOf ? { nodes: visible.nodes, edges: visible.edges, evolution: all, cycles: [] } : collapseCycles(visible.nodes, evolutionEdges(visible, all, rootKey), all, groups)
        const { nodes: shown, edges: drawn, evolution, cycles } = cycled
        const linked = cycles.length ? drawn : visible.edges
        const boxes = shown.map((node) => ({ key: node.key, ...nodeSize(node.kind) }))
        if (visible.collapsed) boxes.push({ key: visible.collapsed.key, ...nodeSize("collapsed") })
        const { analyses, proposals } = evolution
        boxes.push(...analyses.map(({ key }) => ({ key, ...ANALYSIS_NODE_SIZE })), ...proposals.map(({ key }) => ({ key, ...PROPOSAL_NODE_SIZE })), ...cycles.map(({ key }) => ({ key, ...CYCLE_NODE_SIZE })))
        const places = cyclePlaces(evolutionPlaces(visible.nodes, visible.edges, all), cycles)
        const next = `${layoutSignature(boxes, linked, waveOf)}#${placesSignature(places)}`
        if (next !== signature) {
            const start = performance.now()
            layout = layoutEpic({ boxes, edges: linked, places, waveOf }, new Set([...analyses, ...proposals].map(({ key }) => key)))
            run = { count: run.count + 1, durationMs: performance.now() - start }
            signature = next
        }
        // Conta sobre o grafo inteiro: recolher entregues não muda o total de pré-requisitos.
        items = buildFlowItems({ links: linkCounts(edges), nodes: shown, edges: drawn, collapsed: visible.collapsed, epic, layout, redundant: redundantEdges(linked), critical, analyses, proposals, cycles, origins: originsByTask(evolution) }, items)
        return { nodes: shown, edges: drawn, collapsed: visible.collapsed, evolution, cycles, layout, items, run }
    }
}
