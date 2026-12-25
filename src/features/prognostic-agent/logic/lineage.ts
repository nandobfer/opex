/**
 * Linhagem: a entrega e as correções nascidas dela contam como uma só (OPE-279). Sem isto, a operação ligada às duas passaria a ser
 * compartilhada e a entrega deixaria de ser avaliável justamente depois da correção.
 */

/** Tarefa criada por uma proposta e a entrega que a análise investigou. */
export interface CorrectionLink {
    taskId: string
    originId: string | null
}

export type Lineage = ReadonlyMap<string, string>

/** Tarefa → entrega que originou a linhagem. Só entram as tarefas que nasceram de outra. */
export function lineageOf(links: readonly CorrectionLink[]): Lineage {
    const parents = new Map(links.flatMap(({ taskId, originId }) => (originId && originId !== taskId ? [[taskId, originId] as const] : [])))
    const rootOf = (taskId: string) => {
        const seen = new Set([taskId])
        let current = taskId
        for (let parent = parents.get(current); parent && !seen.has(parent); parent = parents.get(current)) {
            seen.add(parent)
            current = parent
        }
        return current
    }
    return new Map([...parents.keys()].map((taskId) => [taskId, rootOf(taskId)]))
}

export const rootIn = (lineage: Lineage, taskId: string) => lineage.get(taskId) ?? taskId

/** Quem é medido por cada tarefa: a origem, se ela também está na análise; senão, a própria tarefa. */
export const ownerIn = (lineage: Lineage, taskId: string, present: ReadonlySet<string>) => {
    const root = rootIn(lineage, taskId)
    return present.has(root) ? root : taskId
}

/** Publicação mais recente da linhagem: a da correção reabre a avaliação da entrega. */
export function lastPublication(taskId: string, publications: ReadonlyMap<string, string | null>, lineage: Lineage): string | null {
    const root = rootIn(lineage, taskId)
    const dates = [...publications].flatMap(([id, at]) => (at && (id === taskId || (root === taskId && rootIn(lineage, id) === taskId)) ? [at] : []))
    return dates.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null
}
