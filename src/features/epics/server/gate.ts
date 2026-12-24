import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { TaskDependency, type ITaskDependency } from "@/lib/db/models/Epic"
import { blockedMessage, DEPENDENCY_REASONS, EPIC_ERROR, EPIC_ROOT_NOT_EXECUTABLE_MESSAGE } from "../constants"
import type { DependencyStateDto, TaskBlockDto, TaskRefDto } from "../types"
import { assertNotHeld, settleOpened } from "./execution/dispatches"
import { withLinksLock } from "./lock"
import { loadNodeStates, type LeanTask, type NodeState } from "./states"

/**
 * Portão de início (OPE-272): a tarefa principal nunca abre mesa e a filha só começa com todas as dependências
 * comprovadas (merge na branch de destino) ou liberadas por exceção. Lê só o banco local; dado ausente, antigo ou com
 * erro mantém o bloqueio. Tarefa avulsa não é travada (as dependências dela são informativas).
 */

export const toTaskRef = (task: LeanTask): TaskRefDto => ({ id: String(task._id), code: task.code, title: task.title, columnId: task.columnId, archived: task.archived === true, isEpic: task.kind === "epic" })

export function toDependencyState(dependency: ITaskDependency & { _id: unknown }, state: NodeState | undefined): DependencyStateDto {
    const base = {
        id: String(dependency._id),
        taskId: dependency.taskId,
        blockerKey: dependency.blockerKey,
        label: state?.task?.code ?? dependency.blockerLabel,
        task: state?.task ? toTaskRef(state.task) : null,
        issue: dependency.blockerIssue ? { repo: dependency.blockerIssue.repo, number: dependency.blockerIssue.number, url: dependency.blockerIssue.url, title: dependency.blockerIssue.title } : null,
        exception: dependency.exception ? { reason: dependency.exception.reason, by: dependency.exception.by, at: new Date(dependency.exception.at).toISOString() } : null,
        checkedAt: state?.checkedAt ? new Date(state.checkedAt).toISOString() : null,
    }
    if (state?.proof.delivered) return { ...base, satisfied: true, via: state.task?.kind === "epic" ? "epic" : "delivery", reason: null, message: null, pr: state.proof.pr }
    const missing = state ? { reason: state.proof.delivered ? null : state.proof.reason, message: state.proof.delivered ? null : state.proof.message, pr: state.proof.pr } : { reason: "deleted" as const, message: DEPENDENCY_REASONS.deleted, pr: null }
    if (dependency.exception) return { ...base, ...missing, satisfied: true, via: "exception" }
    return { ...base, ...missing, satisfied: false, via: null }
}

/** Dependências de cada tarefa, com a situação atual. Tarefa sem dependência fica fora do mapa. */
export async function dependencyStatesFor(taskIds: readonly string[]): Promise<Map<string, DependencyStateDto[]>> {
    const result = new Map<string, DependencyStateDto[]>()
    if (!taskIds.length) return result
    const dependencies = await TaskDependency.find({ taskId: { $in: [...taskIds] } }).sort({ createdAt: 1 }).lean()
    if (!dependencies.length) return result
    const states = await loadNodeStates(dependencies.map((item) => item.blockerKey))
    for (const dependency of dependencies) result.set(dependency.taskId, [...(result.get(dependency.taskId) ?? []), toDependencyState(dependency, states.get(dependency.blockerKey))])
    return result
}

const toBlock = (state: DependencyStateDto): TaskBlockDto => ({ label: state.label, message: state.message ?? DEPENDENCY_REASONS.no_data })

/** Bloqueios que impedem o início (só o que falta). Passe apenas filhas de épico. */
export async function blocksFor(childIds: readonly string[]): Promise<Map<string, TaskBlockDto[]>> {
    const result = new Map<string, TaskBlockDto[]>()
    for (const [taskId, states] of await dependencyStatesFor(childIds)) {
        const pending = states.filter((state) => !state.satisfied)
        if (pending.length) result.set(taskId, pending.map(toBlock))
    }
    return result
}

export async function isEpicRoot(taskId: string): Promise<boolean> {
    await dbConnect()
    return Boolean(await DevTask.exists({ _id: taskId, kind: "epic" }))
}

/** Mesa em andamento (retomada, nova tentativa): só a tarefa principal é recusada; a filha segue. Reabrir passa pelo portão. */
export async function assertNotEpicRoot(taskId: string): Promise<void> {
    if (await isEpicRoot(taskId)) throw new DomainError(409, EPIC_ROOT_NOT_EXECUTABLE_MESSAGE, EPIC_ERROR.rootNotExecutable)
}

/** Recusa o início da tarefa principal de um épico e da filha com dependência pendente. */
export async function assertTaskStartable(taskId: string): Promise<void> {
    await dbConnect()
    const task = await DevTask.findById(taskId).select({ kind: 1, epicId: 1 }).lean()
    if (!task) throw new DomainError(404, "Tarefa não encontrada", "TASK_NOT_FOUND")
    if (task.kind === "epic") throw new DomainError(409, EPIC_ROOT_NOT_EXECUTABLE_MESSAGE, EPIC_ERROR.rootNotExecutable)
    if (!task.epicId) return
    const blocks = (await blocksFor([taskId])).get(taskId)
    if (blocks) throw new DomainError(409, blockedMessage(blocks), EPIC_ERROR.taskBlocked, { blocks })
}

/**
 * Confere o portão e abre a mesa sob a mesma trava que grava filiação, dependências e exceções: nada muda entre a
 * conferência e a criação. `create` deve ser curto (só a gravação da mesa).
 *
 * `origin` = abertura de uma mesa nova (OPE-274): pela fila, o que o épico segura (pausa, limite) é conferido aqui; à mão,
 * nada disso vale. Nos dois casos o encaminhamento da tarefa é encerrado com a mesa criada.
 */
export async function withStartableTask<T>(taskId: string, create: () => Promise<T>, origin?: "manual" | "queue"): Promise<T> {
    return withLinksLock(async () => {
        await assertTaskStartable(taskId)
        if (origin === "queue") await assertNotHeld(taskId)
        const created = await create()
        if (origin) await settleOpened(taskId, created && typeof created === "object" && "_id" in created ? String(created._id) : null, origin)
        return created
    })
}
