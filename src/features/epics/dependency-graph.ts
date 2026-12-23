/**
 * Regras das dependências (módulo puro): autorreferência, duplicata, ciclo (direto ou indireto) e raiz bloqueando as
 * próprias filhas. Um nó é a identidade da bloqueadora (`task:<id>` ou `issue:<repo>#<n>`).
 */

export interface DependencyEdge {
    /** Nó que fica bloqueado. */
    blocked: string
    /** Nó que bloqueia. */
    blocker: string
}

export type DependencyIssueCode = "self" | "duplicate" | "cycle" | "root_blocks_child" | "child_blocks_root"

export interface DependencyIssue {
    code: DependencyIssueCode
    edge: DependencyEdge
    /** Caminho do ciclo, começando e terminando no mesmo nó. */
    path?: string[]
}

type Adjacency = Map<string, Set<string>>

/** `a → b`: a depende de b. */
function adjacencyOf(edges: readonly DependencyEdge[]): Adjacency {
    const map: Adjacency = new Map()
    for (const edge of edges) {
        const set = map.get(edge.blocked) ?? new Set<string>()
        set.add(edge.blocker)
        map.set(edge.blocked, set)
    }
    return map
}

/** Caminho de `from` até `to` seguindo "depende de" (largura: o menor), ou `null`. */
function pathBetween(map: Adjacency, from: string, to: string): string[] | null {
    const previous = new Map<string, string | null>([[from, null]])
    const queue = [from]
    for (let index = 0; index < queue.length; index++) {
        const node = queue[index]!
        if (node === to) {
            const path: string[] = []
            for (let current: string | null = node; current !== null; current = previous.get(current) ?? null) path.unshift(current)
            return path
        }
        for (const next of map.get(node) ?? []) {
            if (previous.has(next)) continue
            previous.set(next, node)
            queue.push(next)
        }
    }
    return null
}

/** Ciclo que a nova dependência fecharia, dados os vínculos existentes. */
export function findCycle(existing: readonly DependencyEdge[], edge: DependencyEdge): string[] | null {
    if (edge.blocked === edge.blocker) return [edge.blocked, edge.blocked]
    const path = pathBetween(adjacencyOf(existing), edge.blocker, edge.blocked)
    return path ? [edge.blocked, ...path] : null
}

export interface ValidateDependenciesInput {
    /** Dependências que já existem e continuam valendo. */
    existing: readonly DependencyEdge[]
    /** Dependências a acrescentar, na ordem. */
    added: readonly DependencyEdge[]
    /** Épico de cada nó (nó da filha → nó da raiz). */
    epicOf?: ReadonlyMap<string, string>
}

/**
 * Confere as dependências novas uma a uma (cada uma vê as anteriores aceitas). A espera de uma filha pela raiz do próprio
 * épico (e vice-versa) é recusada: o épico só conclui depois das filhas, então o par nunca se resolveria.
 */
export function validateDependencies({ existing, added, epicOf = new Map() }: ValidateDependenciesInput): DependencyIssue[] {
    const issues: DependencyIssue[] = []
    const accepted = [...existing]
    const seen = new Set(existing.map((edge) => `${edge.blocked}|${edge.blocker}`))
    for (const edge of added) {
        const id = `${edge.blocked}|${edge.blocker}`
        if (edge.blocked === edge.blocker) issues.push({ code: "self", edge })
        else if (epicOf.get(edge.blocked) === edge.blocker) issues.push({ code: "root_blocks_child", edge })
        else if (epicOf.get(edge.blocker) === edge.blocked) issues.push({ code: "child_blocks_root", edge })
        else if (seen.has(id)) issues.push({ code: "duplicate", edge })
        else {
            const path = findCycle(accepted, edge)
            if (path) {
                issues.push({ code: "cycle", edge, path })
                continue
            }
            seen.add(id)
            accepted.push(edge)
        }
    }
    return issues
}

export interface LinkGraph {
    /** Dependências gravadas. */
    dependencies: readonly DependencyEdge[]
    /** Nó da filha → nó da raiz. */
    epicOf: ReadonlyMap<string, string>
}

export interface LinkChange {
    /** Filiações novas, trocadas ou removidas (`epic: null`). */
    memberships?: readonly { child: string; epic: string | null }[]
    added?: readonly DependencyEdge[]
    removed?: readonly DependencyEdge[]
}

/**
 * Confere filiações e dependências juntas, contra o resultado final. O épico só conclui depois das filhas, então a
 * filiação entra no grafo como "a raiz depende da filha": isso pega a filha que espera, por outro caminho, o próprio épico.
 */
export function validateLinkChange(graph: LinkGraph, change: LinkChange): DependencyIssue[] {
    const removed = new Set((change.removed ?? []).map((edge) => `${edge.blocked}|${edge.blocker}`))
    const dependencies = graph.dependencies.filter((edge) => !removed.has(`${edge.blocked}|${edge.blocker}`))
    const epicOf = new Map(graph.epicOf)
    const joining: { child: string; epic: string }[] = []
    for (const { child, epic } of change.memberships ?? []) {
        if (epic === epicOf.get(child)) continue
        epicOf.delete(child)
        if (epic) joining.push({ child, epic })
    }
    const issues: DependencyIssue[] = []
    const edges: DependencyEdge[] = [...dependencies, ...[...epicOf].map(([child, epic]) => ({ blocked: epic, blocker: child }))]
    for (const { child, epic } of joining) {
        const membership = { blocked: epic, blocker: child }
        if (dependencies.some((edge) => edge.blocked === child && edge.blocker === epic)) issues.push({ code: "root_blocks_child", edge: { blocked: child, blocker: epic } })
        else {
            const path = findCycle(edges, membership)
            if (path) issues.push({ code: "cycle", edge: membership, path })
        }
        epicOf.set(child, epic)
        edges.push(membership)
    }
    return [...issues, ...validateDependencies({ existing: edges, added: change.added ?? [], epicOf })]
}

/** Mensagem pt-BR de um problema (`label` dá o nome legível de cada nó). */
export function dependencyIssueMessage(issue: DependencyIssue, label: (node: string) => string): string {
    const blocked = label(issue.edge.blocked)
    const blocker = label(issue.edge.blocker)
    switch (issue.code) {
        case "self":
            return `${blocked} não pode depender de si mesma`
        case "duplicate":
            return `${blocked} já depende de ${blocker}`
        case "root_blocks_child":
            return `${blocker} é a tarefa principal do épico de ${blocked} e não pode bloquear as próprias tarefas`
        case "child_blocks_root":
            return `${blocker} já faz parte do épico ${blocked}: a filiação basta, não crie um bloqueio`
        case "cycle":
            return `A dependência fecharia um ciclo: ${(issue.path ?? []).map(label).join(" → ")}`
    }
}

/** Nós na ordem em que podem ser feitos (pré-requisitos antes); os de um ciclo ficam no fim, na ordem original. */
export function topologicalOrder(nodes: readonly string[], edges: readonly DependencyEdge[]): string[] {
    const known = new Set(nodes)
    const pending = new Map(nodes.map((node) => [node, new Set(edges.filter((edge) => edge.blocked === node && known.has(edge.blocker)).map((edge) => edge.blocker))]))
    const result: string[] = []
    while (pending.size) {
        const ready = [...pending].filter(([, blockers]) => blockers.size === 0).map(([node]) => node)
        if (!ready.length) return [...result, ...pending.keys()]
        for (const node of ready) {
            result.push(node)
            pending.delete(node)
        }
        for (const blockers of pending.values()) for (const node of ready) blockers.delete(node)
    }
    return result
}
