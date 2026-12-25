import { Position, type Edge, type Node, type NodeHandle } from "@xyflow/react"
import type { EpicSummaryDto } from "../../types"
import type { CycleGroup } from "../../graph/cycles"
import type { GraphLayout } from "../../graph/layout"
import { COLLAPSED_NODE_SIZE, NODE_KINDS } from "../../graph/node-kinds"
import { isEditableLink, NO_LINKS, type LinkCounts } from "../../graph/relations"
import type { EpicNodeKind, GraphAnalysisDto, GraphEdgeDto, GraphNodeDto, GraphOriginDto, GraphProposalDto } from "../../graph/types"

/** Nós e arestas entregues ao React Flow, reaproveitando o objeto anterior de tudo o que não mudou. */

export type CardNode = Node<{ node: GraphNodeDto; rank: number; epic: EpicSummaryDto | null; critical: boolean; /** Nasceu de uma proposta. */ originated: boolean; /** A criação dela ainda não terminou. */ unfinished: boolean } & LinkCounts, EpicNodeKind>
export type CollapsedNode = Node<{ count: number; rank: number }, "collapsed">
export type AnalysisFlowNode = Node<{ analysis: GraphAnalysisDto; rank: number }, "analysis">
export type ProposalFlowNode = Node<{ proposal: GraphProposalDto; rank: number }, "proposal">
export type CycleFlowNode = Node<{ group: CycleGroup; rank: number }, "cycle">
export type EpicFlowNode = CardNode | CollapsedNode | AnalysisFlowNode | ProposalFlowNode | CycleFlowNode

export const isDiagnosticNode = (node: Pick<Node, "type">) => node.type === "analysis" || node.type === "proposal"
export type EpicFlowEdge = Edge<{ edge: GraphEdgeDto; redundant: boolean; rank: number; editable: boolean; critical: boolean }, "relation">

const handle = (type: "source" | "target", width: number, height: number): NodeHandle => ({ type, position: type === "source" ? Position.Right : Position.Left, x: type === "source" ? width : 0, y: height / 2, width: 1, height: 1 })
const cache = new Map<string, NodeHandle[]>()
/** Pontos fixos: as ligações não dependem da medição do DOM quando o objeto do nó muda. */
function handlesFor(width: number, height: number): NodeHandle[] {
    const key = `${width}x${height}`
    const known = cache.get(key) ?? [handle("target", width, height), handle("source", width, height)]
    cache.set(key, known)
    return known
}

export const nodeSize = (kind: EpicNodeKind | "collapsed") => (kind === "collapsed" ? COLLAPSED_NODE_SIZE : { width: NODE_KINDS[kind].width, height: NODE_KINDS[kind].height })

function shallowEqual(a: object, b: object): boolean {
    const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>]
    const keys = Object.keys(left)
    return keys.length === Object.keys(right).length && keys.every((key) => Object.is(left[key], right[key]))
}

export interface FlowItemsInput {
    nodes: readonly GraphNodeDto[]
    edges: readonly GraphEdgeDto[]
    collapsed: { key: string; count: number } | null
    epic: EpicSummaryDto
    layout: GraphLayout
    redundant: ReadonlySet<string>
    links: ReadonlyMap<string, LinkCounts>
    /** Caminho crítico, na ordem das entregas. */
    critical?: readonly string[] | null
    analyses?: readonly GraphAnalysisDto[]
    proposals?: readonly GraphProposalDto[]
    /** Ciclos encerrados recolhidos. */
    cycles?: readonly CycleGroup[]
    /** Tarefa → proposta de origem. */
    origins?: ReadonlyMap<string, GraphOriginDto>
}

export interface FlowItems {
    nodes: EpicFlowNode[]
    edges: EpicFlowEdge[]
}

export function buildFlowItems({ nodes, edges, collapsed, epic, layout, redundant, links, critical, analyses = [], proposals = [], cycles = [], origins }: FlowItemsInput, previous: FlowItems | null): FlowItems {
    const oldNodes = new Map(previous?.nodes.map((node) => [node.id, node]))
    const oldEdges = new Map(previous?.edges.map((edge) => [edge.id, edge]))

    const criticalStep = new Map(critical?.map((key, index) => [key, index]))
    const onCriticalPath = (edge: GraphEdgeDto) => edge.type === "code_dependency" && criticalStep.has(edge.source) && criticalStep.get(edge.target) === criticalStep.get(edge.source)! + 1

    const place = <N extends EpicFlowNode>(id: string, type: N["type"], data: N["data"]): N | null => {
        const box = layout.get(id)
        if (!box) return null
        const old = oldNodes.get(id)
        const kept = old && old.type === type && shallowEqual(old.data, data) ? old : null
        if (kept && kept.position.x === box.x && kept.position.y === box.y) return kept as N
        return { id, type, position: { x: box.x, y: box.y }, data: kept?.data ?? data, width: box.width, height: box.height, handles: handlesFor(box.width, box.height) } as unknown as N
    }

    const flowNodes = nodes.flatMap((node): EpicFlowNode[] => {
        const item = place<CardNode>(node.key, node.kind, { node, rank: layout.get(node.key)?.rank ?? 0, epic: node.kind === "epic" ? epic : null, critical: criticalStep.has(node.key), originated: origins?.has(node.key) ?? false, unfinished: Boolean(origins?.get(node.key)?.operationKey), ...(links.get(node.key) ?? NO_LINKS) })
        return item ? [item] : []
    })
    const group = collapsed && place<CollapsedNode>(collapsed.key, "collapsed", { count: collapsed.count, rank: layout.get(collapsed.key)?.rank ?? 0 })
    if (group) flowNodes.push(group)
    const rankOf = (key: string) => layout.get(key)?.rank ?? 0
    flowNodes.push(...analyses.flatMap((analysis) => place<AnalysisFlowNode>(analysis.key, "analysis", { analysis, rank: rankOf(analysis.key) }) ?? []))
    flowNodes.push(...proposals.flatMap((proposal) => place<ProposalFlowNode>(proposal.key, "proposal", { proposal, rank: rankOf(proposal.key) }) ?? []))
    flowNodes.push(...cycles.flatMap((group) => place<CycleFlowNode>(group.key, "cycle", { group, rank: rankOf(group.key) }) ?? []))

    const byKey = new Map(nodes.map((node) => [node.key, node]))
    const flowEdges = edges.map((edge): EpicFlowEdge => {
        const old = oldEdges.get(edge.id)
        const data = { edge: old?.data && shallowEqual(old.data.edge, edge) ? old.data.edge : edge, redundant: redundant.has(edge.id), rank: layout.get(edge.source)?.rank ?? 0, editable: isEditableLink(edge.type, byKey.get(edge.target)), critical: onCriticalPath(edge) }
        if (old?.data && shallowEqual(old.data, data)) return old
        return { id: edge.id, type: "relation", source: edge.source, target: edge.target, data }
    })

    const same = <T,>(next: T[], old: T[] | undefined): T[] => (old && old.length === next.length && next.every((item, index) => item === old[index]) ? old : next)
    return { nodes: same(flowNodes, previous?.nodes), edges: same(flowEdges, previous?.edges) }
}
