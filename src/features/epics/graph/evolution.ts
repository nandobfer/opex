import type { CollapsedGraph } from "./collapse"
import { dependencyEdges, relationId } from "./relations"
import type { GraphAnalysisDto, GraphEdgeDto, GraphEvolutionDto, GraphNodeDto, GraphOriginDto, GraphProposalDto, GraphRelationType } from "./types"
import { taskKey } from "../keys"

/**
 * Análises, propostas e tarefas originadas no grafo (OPE-278, módulo puro). São informação: nada daqui entra em prontidão, ondas,
 * progresso ou caminho crítico.
 */

export const NO_EVOLUTION: GraphEvolutionDto = { analyses: [], proposals: [], origins: [], cycles: [] }

export const ANALYSIS_NODE_SIZE = { width: 240, height: 152 } as const
/** O mesmo tamanho da entrega: a tarefa aprovada ocupa o lugar da proposta. */
export const PROPOSAL_NODE_SIZE = { width: 272, height: 184 } as const

export type DiagnosticNode = { kind: "analysis"; key: string; analysis: GraphAnalysisDto } | { kind: "proposal"; key: string; proposal: GraphProposalDto }

/** Nó de diagnóstico pela chave (`analysis:<id>` ou `proposal:<id>`). */
export function diagnosticOf({ analyses, proposals }: GraphEvolutionDto, key: string): DiagnosticNode | null {
    const analysis = analyses.find((item) => item.key === key)
    if (analysis) return { kind: "analysis", key, analysis }
    const proposal = proposals.find((item) => item.key === key)
    return proposal ? { kind: "proposal", key, proposal } : null
}

/** Tarefa → análise de onde ela nasceu, só entre as que estão na tela. */
export const originsByTask = ({ origins }: GraphEvolutionDto): Map<string, GraphOriginDto> => new Map(origins.map((origin) => [taskKey(origin.taskId), origin]))

const link = (type: GraphRelationType, source: string, target: string, base?: GraphEdgeDto): GraphEdgeDto => ({
    satisfied: true,
    via: null,
    reason: null,
    message: null,
    exception: null,
    version: null,
    sync: base?.sync ?? "none",
    syncError: base?.syncError ?? null,
    id: relationId(type, source, target),
    type,
    source,
    target,
})

/**
 * Ligações do canvas com as da evolução: a origem substitui a linha da raiz na tarefa aprovada. Entrega recolhida vira o grupo como
 * origem da análise; a tarefa recolhida perde a linha de origem, que fecharia um ciclo com ele.
 */
export function evolutionEdges({ nodes, edges, collapsed }: CollapsedGraph, evolution: GraphEvolutionDto, rootKey: string): GraphEdgeDto[] {
    const present = new Set(nodes.map(({ key }) => key))
    const hidden = new Set(collapsed?.members)
    const origins = new Map([...originsByTask(evolution)].filter(([key]) => present.has(key)))
    const memberships = new Map(edges.flatMap((edge) => (edge.type === "membership" ? [[edge.target, edge] as const] : [])))
    const added = new Map<string, GraphEdgeDto>()
    const add = (edge: GraphEdgeDto) => added.set(edge.id, edge)
    for (const { key, taskIds } of evolution.analyses) {
        const sources = new Set(taskIds.map(taskKey).flatMap((task) => (present.has(task) ? [task] : collapsed && hidden.has(task) ? [collapsed.key] : [])))
        for (const source of sources.size ? sources : [rootKey]) add(link("analysis_scope", source, key))
    }
    for (const { key, analysisKey } of evolution.proposals) add(link("analysis_proposal", analysisKey, key))
    for (const [task, { analysisKey }] of origins) add(link("analysis_origin", analysisKey, task, memberships.get(task)))
    return [...edges.filter((edge) => !(edge.type === "membership" && origins.has(edge.target))), ...added.values()]
}

export interface EvolutionPlace {
    /** Posição da análise na ordem do tempo. */
    group: number
    /** 0 = coluna da análise; 1 = propostas e tarefas dela; 2 em diante = quem depende delas. */
    column: number
    /** Ordem dentro da coluna. A tarefa herda a da proposta. */
    slot: string
}

/**
 * Quem fica no bloco da evolução, à direita das entregas: análises, propostas, tarefas originadas e as que dependem delas. O resto
 * do épico não entra, e por isso uma análise nova não move nada do que já está na tela.
 */
export function evolutionPlaces(nodes: readonly Pick<GraphNodeDto, "key" | "kind">[], edges: readonly GraphEdgeDto[], evolution: GraphEvolutionDto): Map<string, EvolutionPlace> {
    const groups = new Map(evolution.analyses.map(({ key }, index) => [key, index]))
    const places = new Map<string, EvolutionPlace>([...groups].map(([key, group]) => [key, { group, column: 0, slot: "" }]))
    for (const { key, id, analysisKey } of evolution.proposals) places.set(key, { group: groups.get(analysisKey) ?? 0, column: 1, slot: id })
    const kinds = new Map(nodes.map(({ key, kind }) => [key, kind]))
    const origins = originsByTask(evolution)
    for (const [key, { analysisKey, proposalId }] of origins) if (kinds.has(key)) places.set(key, { group: groups.get(analysisKey) ?? 0, column: 1, slot: proposalId })

    const dependencies = dependencyEdges(edges)
    // Cada volta empurra o dependente para depois de quem vem antes; o limite só protege de um ciclo gravado.
    for (let round = 0, moved = true; moved && round <= nodes.length; round++) {
        moved = false
        for (const { source, target } of dependencies) {
            const before = places.get(source)
            if (!before || kinds.get(source) !== "delivery" || kinds.get(target) !== "delivery") continue
            const own = places.get(target)
            if (own && (own.group > before.group || (own.group === before.group && own.column > before.column))) continue
            // A origem fixa o grupo da tarefa aprovada: depender de uma análise posterior não a tira do lugar.
            if (own && own.group < before.group && origins.has(target)) continue
            places.set(target, { group: before.group, column: before.column + 1, slot: own?.slot || target })
            moved = true
        }
    }
    // Externa que só atende a evolução fica junto da análise: solta entre as entregas, ela mudaria o desenho delas.
    for (const { key, kind } of nodes) {
        if (kind !== "external") continue
        const own = dependencies.filter((edge) => edge.source === key || edge.target === key).map((edge) => places.get(edge.source === key ? edge.target : edge.source))
        if (own.length && own.every((place) => place !== undefined)) places.set(key, { group: Math.min(...own.map((place) => place!.group)), column: 0, slot: key })
    }
    return places
}
