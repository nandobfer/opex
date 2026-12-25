import type { DependencyEdge } from "../dependency-graph"
import type { GraphEdgeDto, GraphNodeDto, GraphRelationType } from "./types"

/** Relações do grafo (módulo puro): o que cada tipo permite e as consultas de vizinhança. */

export interface RelationRules {
    /** Pode ser criada ou removida como bloqueio na edição visual. */
    editable: boolean
    /** Entra na conta de prontidão da tarefa. */
    affectsReadiness: boolean
    label: string
}

export const RELATION_RULES: Record<GraphRelationType, RelationRules> = {
    membership: { editable: false, affectsReadiness: false, label: "Faz parte do épico" },
    code_dependency: { editable: true, affectsReadiness: true, label: "Depende da conclusão" },
    analysis_scope: { editable: false, affectsReadiness: false, label: "Entrega examinada na análise" },
    analysis_proposal: { editable: false, affectsReadiness: false, label: "Proposta da análise" },
    analysis_origin: { editable: false, affectsReadiness: false, label: "Origem na análise" },
}

/** Só a tarefa deste épico tem os pré-requisitos editados aqui; a de fora é editada no épico (ou na página) dela. */
export const isEditableLink = (type: GraphRelationType, target: Pick<GraphNodeDto, "kind"> | undefined): boolean => RELATION_RULES[type].editable && target?.kind === "delivery"

export const relationId = (type: GraphRelationType, source: string, target: string) => `${type}:${source}->${target}`

type EdgeLike = Pick<GraphEdgeDto, "id" | "type" | "source" | "target">

export const dependencyEdges = <E extends EdgeLike>(edges: readonly E[]): E[] => edges.filter((edge) => edge.type === "code_dependency")

/** Aresta do grafo → dependência da E01 (`target` depende de `source`). */
export const toDependency = (edge: Pick<GraphEdgeDto, "source" | "target">): DependencyEdge => ({ blocked: edge.target, blocker: edge.source })

export type LinkCounts = {
    /** Pré-requisitos já satisfeitos. */
    done: number
    total: number
    /** Tarefas que ainda esperam por esta. */
    unlocks: number
}

export const NO_LINKS: LinkCounts = { done: 0, total: 0, unlocks: 0 }

/** Pré-requisitos resolvidos e desbloqueios de cada nó. */
export function linkCounts(edges: readonly (EdgeLike & Pick<GraphEdgeDto, "satisfied">)[]): Map<string, LinkCounts> {
    const counts = new Map<string, LinkCounts>()
    const of = (key: string) => {
        const known = counts.get(key) ?? { ...NO_LINKS }
        counts.set(key, known)
        return known
    }
    for (const edge of dependencyEdges(edges)) {
        const target = of(edge.target)
        target.total++
        if (edge.satisfied) target.done++
        else of(edge.source).unlocks++
    }
    return counts
}

export interface Neighbors {
    /** Nó → pré-requisitos diretos. */
    before: Map<string, string[]>
    /** Nó → dependentes diretos. */
    after: Map<string, string[]>
}

export function neighborsOf(edges: readonly Pick<GraphEdgeDto, "source" | "target">[]): Neighbors {
    const before = new Map<string, string[]>()
    const after = new Map<string, string[]>()
    const push = (map: Map<string, string[]>, key: string, value: string) => {
        const list = map.get(key)
        if (list) list.push(value)
        else map.set(key, [value])
    }
    for (const edge of edges) {
        push(before, edge.target, edge.source)
        push(after, edge.source, edge.target)
    }
    return { before, after }
}

/** Todos os nós alcançáveis a partir de `start`, sem incluí-lo (tolera ciclos). */
export function reachable(map: ReadonlyMap<string, readonly string[]>, start: string): Set<string> {
    const seen = new Set<string>()
    const queue = [...(map.get(start) ?? [])]
    for (let index = 0; index < queue.length; index++) {
        const node = queue[index]!
        if (node === start || seen.has(node)) continue
        seen.add(node)
        queue.push(...(map.get(node) ?? []))
    }
    return seen
}

/**
 * Dependências já garantidas por um caminho mais longo (A→C quando há A→B→C). Aparecem com traço discreto, nunca ocultas:
 * continuam gravadas e continuam bloqueando.
 */
export function redundantEdges(edges: readonly EdgeLike[]): Set<string> {
    const dependencies = dependencyEdges(edges)
    const { after } = neighborsOf(dependencies)
    const reach = new Map<string, Set<string>>()
    const reachOf = (node: string) => {
        const known = reach.get(node)
        if (known) return known
        const set = reachable(after, node)
        reach.set(node, set)
        return set
    }
    return new Set(dependencies.filter((edge) => (after.get(edge.source) ?? []).some((next) => next !== edge.target && next !== edge.source && reachOf(next).has(edge.target))).map((edge) => edge.id))
}
