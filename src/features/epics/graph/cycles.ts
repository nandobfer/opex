import { isFinished } from "./delivery-state"
import type { EvolutionPlace } from "./evolution"
import { relationId } from "./relations"
import type { GraphCycleDto, GraphEdgeDto, GraphEvolutionDto, GraphNodeDto } from "./types"
import { taskKey } from "../keys"

/** Ciclos de evolução encerrados num só cartão (OPE-279, módulo puro): a análise e as tarefas que nasceram dela. */

export const CYCLE_NODE_SIZE = { width: 240, height: 104 } as const

export interface CycleGroup {
    key: string
    cycle: GraphCycleDto
    analysisKey: string
    /** Tarefas do ciclo, inclusive as já recolhidas por outro motivo. */
    tasks: string[]
}

/** Só o ciclo já reavaliado, sem proposta à espera e com as tarefas terminadas. */
export function settledCycles(nodes: readonly GraphNodeDto[], { cycles, proposals, origins }: GraphEvolutionDto): CycleGroup[] {
    const byKey = new Map(nodes.map((node) => [node.key, node]))
    return cycles.flatMap((cycle): CycleGroup[] => {
        const { key, analysisKey, superseded } = cycle
        const own = origins.filter((origin) => origin.analysisKey === analysisKey)
        const tasks = own.map(({ taskId }) => taskKey(taskId)).filter((task) => byKey.has(task))
        const waiting = proposals.some((proposal) => proposal.analysisKey === analysisKey) || own.some(({ operationKey }) => operationKey !== null) || !tasks.every((task) => isFinished(byKey.get(task)!))
        return superseded && !waiting ? [{ key, cycle, analysisKey, tasks }] : []
    })
}

/** Ciclo que contém a chave; `null` = ela não está em nenhum. */
export const cycleHolding = (groups: readonly CycleGroup[], key: string | null): string | null => groups.find(({ key: own, analysisKey, tasks }) => key !== null && (own === key || analysisKey === key || tasks.includes(key)))?.key ?? null

/** Um caminho que sai do grupo e volta: agrupado, ele viraria um laço. */
function loops(members: ReadonlySet<string>, edges: readonly GraphEdgeDto[]): boolean {
    const next = Map.groupBy(edges, ({ source }) => source)
    const pending = edges.filter(({ source, target }) => members.has(source) && !members.has(target)).map(({ target }) => target)
    const seen = new Set<string>()
    for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
        if (members.has(key)) return true
        if (seen.has(key)) continue
        seen.add(key)
        pending.push(...(next.get(key) ?? []).map(({ target }) => target))
    }
    return false
}

export interface CycledGraph {
    nodes: GraphNodeDto[]
    edges: GraphEdgeDto[]
    evolution: GraphEvolutionDto
    cycles: CycleGroup[]
}

/** Troca cada ciclo por um cartão, um de cada vez: o seguinte é conferido no grafo que o anterior deixou. */
export function collapseCycles(nodes: readonly GraphNodeDto[], edges: readonly GraphEdgeDto[], evolution: GraphEvolutionDto, groups: readonly CycleGroup[]): CycledGraph {
    let current = [...edges]
    const collapsed: CycleGroup[] = []
    const hidden = new Set<string>()
    for (const group of groups) {
        const members = new Set([group.analysisKey, ...group.tasks])
        if (loops(members, current)) continue
        const merged = new Map<string, GraphEdgeDto>()
        for (const edge of current) {
            const [source, target] = [edge.source, edge.target].map((key) => (members.has(key) ? group.key : key)) as [string, string]
            if (source === target) continue
            const id = relationId(edge.type, source, target)
            const known = merged.get(id)
            // Entre várias ligações iguais, vale a que ainda está pendente.
            if (!known || (known.satisfied && !edge.satisfied)) merged.set(id, source === edge.source && target === edge.target ? edge : { ...edge, id, source, target })
        }
        current = [...merged.values()]
        for (const key of members) hidden.add(key)
        collapsed.push(group)
    }
    if (!collapsed.length) return { nodes: [...nodes], edges: current, evolution, cycles: [] }
    return {
        nodes: nodes.filter(({ key }) => !hidden.has(key)),
        edges: current,
        evolution: { ...evolution, analyses: evolution.analyses.filter(({ key }) => !hidden.has(key)) },
        cycles: collapsed,
    }
}

/** O cartão do ciclo fica onde estava a análise; ninguém mais troca de coluna. */
export function cyclePlaces(places: ReadonlyMap<string, EvolutionPlace>, cycles: readonly CycleGroup[]): Map<string, EvolutionPlace> {
    const result = new Map(places)
    for (const { key, analysisKey, tasks } of cycles) {
        const place = places.get(analysisKey)
        for (const member of [analysisKey, ...tasks]) result.delete(member)
        if (place) result.set(key, place)
    }
    return result
}
