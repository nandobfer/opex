import { createHash } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { DevTask } from "@/lib/db/models/DevTask"
import { TaskDependency, type ITaskDependency } from "@/lib/db/models/Epic"
import { EPIC_ERROR, TASK_MAX_BLOCKERS } from "../constants"
import { loadActiveEpic } from "./children"
import { afterBlockersChanged, diffBlockers, resolveBlockers, writeBlockers, type BlockerDiff } from "./dependencies"
import { assertLinkChange, loadLinkGraph } from "./graph"
import { withLinksLock } from "./lock"

/** Edição estrutural do grafo (OPE-273): revisão conferida e várias dependências gravadas de uma vez. */

/** Impressão da estrutura editável: as filhas e o que cada uma espera. Progresso, ordem e posição não entram. */
export function structureRevision(childIds: readonly string[], dependencies: ReadonlyMap<string, readonly Pick<ITaskDependency, "blockerKey">[]>): string {
    const lines = [...childIds].sort().map((id) => `${id}<${(dependencies.get(id) ?? []).map((item) => item.blockerKey).sort().join(",")}`)
    return createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 24)
}

const byTask = (items: readonly ITaskDependency[]) => {
    const map = new Map<string, ITaskDependency[]>()
    for (const item of items) map.set(item.taskId, [...(map.get(item.taskId) ?? []), item])
    return map
}

const dependenciesOf = async (taskIds: readonly string[]) => byTask((await TaskDependency.find({ taskId: { $in: [...taskIds] } }).sort({ createdAt: 1 }).lean()) as unknown as ITaskDependency[])

/** Recusa a edição feita sobre uma estrutura que já mudou. */
export async function assertStructureRevision(epicId: string, revision: string): Promise<void> {
    const childIds = (await DevTask.find({ epicId }).select({ _id: 1 }).lean()).map((task) => String(task._id))
    if (structureRevision(childIds, await dependenciesOf(childIds)) !== revision) throw new DomainError(409, "A estrutura do épico mudou enquanto você editava. Reveja o rascunho sobre a versão atual.", EPIC_ERROR.structureChanged)
}

/** Diferença pedida para uma tarefa do épico (e não a lista inteira): o que outra pessoa mudou nela é preservado. */
export interface DependencyChange {
    taskId: string
    added: readonly string[]
    removed: readonly string[]
}

/**
 * Aplica as mudanças de várias tarefas numa só passagem pela trava, conferidas contra o resultado final. Todas as inclusões
 * entram antes de qualquer remoção: no meio do caminho uma tarefa pode aparecer bloqueada a mais, nunca liberada antes da hora.
 */
export async function applyDependencyChanges(epicId: string, changes: readonly DependencyChange[], actorId: string, revision: string | null): Promise<void> {
    const requested = [...new Set(changes.flatMap((change) => change.added))]
    const resolved = new Map(await Promise.all(requested.map(async (key) => [key, (await resolveBlockers([key]))[0]!] as const)))
    const ids = changes.map((change) => change.taskId)
    const plans = await withLinksLock(async () => {
        await loadActiveEpic(epicId)
        if (revision) await assertStructureRevision(epicId, revision)
        const tasks = new Map((await DevTask.find({ _id: { $in: ids }, epicId }).select({ code: 1 }).lean()).map((task) => [String(task._id), task]))
        if (ids.some((id) => !tasks.has(id))) throw new DomainError(409, "Uma das tarefas não faz mais parte deste épico", EPIC_ERROR.childInvalid)
        const current = await dependenciesOf(ids)
        const result = changes.map((change) => {
            const task = tasks.get(change.taskId)!
            const before = current.get(change.taskId) ?? []
            const removed = new Set(change.removed)
            const next = [...before.filter((item) => !removed.has(item.blockerKey)), ...change.added.map((key) => resolved.get(key)!)]
            const diff = diffBlockers(change.taskId, before, [...new Map(next.map((item) => [item.blockerKey, item])).values()])
            if (before.length + diff.added.length - diff.removed.length > TASK_MAX_BLOCKERS) throw new DomainError(400, `${task.code}: no máximo ${TASK_MAX_BLOCKERS} dependências por tarefa`, EPIC_ERROR.dependencyInvalid)
            return { id: change.taskId, code: task.code, before, diff }
        })
        await assertLinkChange(await loadLinkGraph(), { added: result.flatMap((item) => item.diff.addedEdges), removed: result.flatMap((item) => item.diff.removedEdges) })
        const only = (diff: BlockerDiff, side: "added" | "removed"): BlockerDiff => (side === "added" ? { ...diff, removed: [], removedEdges: [] } : { ...diff, added: [], addedEdges: [] })
        for (const item of result) await writeBlockers(item.id, only(item.diff, "added"))
        for (const item of result) await writeBlockers(item.id, only(item.diff, "removed"))
        return result
    })
    for (const { id, code, before, diff } of plans) await afterBlockersChanged({ id, code, epicId }, before, diff, actorId)
}
