import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { DevTask, type IDevTask } from "@/lib/db/models/DevTask"
import { TaskDependency } from "@/lib/db/models/Epic"
import { EPIC_ERROR } from "../constants"
import { assertClaim, type TaskClaim } from "@/features/tasks/server/claim"
import { taskKey } from "../keys"
import { afterMembershipChanged, assertChildCapacity, loadActiveEpic, nextChildOrder, writeMembership } from "./children"
import { afterBlockersChanged, diffBlockers, listDependencies, releaseDeletedTask, resolveBlockers, writeBlockers } from "./dependencies"
import { assertLinkChange, loadLinkGraph } from "./graph"
import { withLinksLock } from "./lock"

/**
 * Épico e dependências pelos caminhos comuns das tarefas (criar, editar, excluir). O serviço de tarefas importa este
 * módulo sob demanda. Filiação e bloqueios são conferidos juntos, contra o resultado final.
 */

export { releaseDeletedTask }

const NEW_TASK_LABEL = "A nova tarefa"

export interface NewTaskLinks {
    epicId: string | null
    epicOrder: number
    /** Grava a tarefa na trava dos vínculos, com o épico ainda ativo. */
    save: <T>(create: () => Promise<T>) => Promise<T>
    rollback: () => Promise<void>
    commit: () => Promise<void>
}

/** Confere os vínculos de uma tarefa que ainda não existe (antes de criar a issue no GitHub). */
export async function assertNewTaskLinks(input: { epicId?: string | null; blockers?: readonly string[] }): Promise<void> {
    if (!input.epicId && !input.blockers?.length) return
    await dbConnect()
    if (input.epicId) {
        await loadActiveEpic(input.epicId)
        await assertChildCapacity(input.epicId, 1)
    }
    const blockers = await resolveBlockers(input.blockers ?? [])
    const node = "task:new"
    await assertLinkChange(await loadLinkGraph(), { memberships: input.epicId ? [{ child: node, epic: taskKey(input.epicId) }] : [], added: blockers.map((item) => ({ blocked: node, blocker: item.blockerKey })) }, new Map([[node, NEW_TASK_LABEL]]))
}

/** Grava as dependências **antes** de a tarefa existir; `commit` faz os efeitos depois de ela ser criada. */
export async function prepareNewTaskLinks(id: string, input: { epicId: string | null; blockers: readonly string[] }, actorId: string, claim?: TaskClaim): Promise<NewTaskLinks> {
    if (input.epicId) await loadActiveEpic(input.epicId)
    const blockers = await resolveBlockers(input.blockers)
    const node = taskKey(id)
    const { diff, epicOrder } = await withLinksLock(async () => {
        // Sem a posse do id, estas dependências já são da tarefa de quem a assumiu.
        await assertClaim(claim)
        if (input.epicId) await assertChildCapacity(input.epicId, 1)
        // Retomada de uma operação interrompida: o que já foi gravado para este id é mantido.
        const current = diffBlockers(id, await listDependencies(id), blockers)
        await assertLinkChange(await loadLinkGraph(), { memberships: input.epicId ? [{ child: node, epic: taskKey(input.epicId) }] : [], added: current.addedEdges, removed: current.removedEdges }, new Map([[node, NEW_TASK_LABEL]]))
        await writeBlockers(id, current)
        return { diff: { ...current, added: blockers, addedEdges: [] }, epicOrder: input.epicId ? await nextChildOrder(input.epicId) : 0 }
    })
    return {
        epicId: input.epicId,
        epicOrder,
        save: (create) =>
            withLinksLock(async () => {
                if (input.epicId) await loadActiveEpic(input.epicId)
                return create()
            }),
        rollback: () =>
            withLinksLock(async () => {
                // O mesmo id pode ter sido gravado por outra tentativa: as dependências já são da tarefa dela.
                if (!(await DevTask.exists({ _id: id }))) await TaskDependency.deleteMany({ taskId: id })
            }),
        commit: async () => {
            const task = await DevTask.findById(id).select({ code: 1 }).lean()
            if (!task) return
            if (input.epicId) await afterMembershipChanged([{ task, from: null, to: input.epicId }], actorId)
            await afterBlockersChanged({ id, code: task.code, epicId: input.epicId }, [], diff, actorId)
        },
    }
}

/**
 * Troca o épico e/ou a lista de bloqueadoras de uma tarefa existente. Trocar um épico por outro é uma transferência:
 * `transferFrom` traz o épico de origem que a pessoa confirmou, e precisa ser o atual.
 */
export async function applyTaskLinks(id: string, input: { epicId?: string | null; blockers?: readonly string[]; transferFrom?: string | null }, actorId: string): Promise<void> {
    await dbConnect()
    const known = input.blockers === undefined ? [] : await listDependencies(id)
    const blockers = input.blockers === undefined ? null : await resolveBlockers(input.blockers, known)
    const node = taskKey(id)
    const result = await withLinksLock(async () => {
        const task = await DevTask.findById(id).lean()
        if (!task) throw new DomainError(404, "Tarefa não encontrada", "TASK_NOT_FOUND")
        const from = task.epicId ?? null
        const to = input.epicId === undefined ? from : input.epicId
        const joins = to !== from
        if (joins) {
            if (task.kind === "epic" || to === id) throw new DomainError(400, "Um épico não pode ficar dentro de outro", EPIC_ERROR.childInvalid)
            if (from && to && input.transferFrom !== from) throw new DomainError(409, `${task.code} já pertence a outro épico: confirme a transferência`, EPIC_ERROR.childOtherEpic, { taskIds: [id], epicId: from })
            if (from) await loadActiveEpic(from)
            if (to) {
                await loadActiveEpic(to)
                await assertChildCapacity(to, 1)
            }
        }
        const before = blockers ? await listDependencies(id) : []
        const diff = blockers ? diffBlockers(id, before, blockers) : null
        if (joins || diff?.added.length || diff?.removed.length) {
            await assertLinkChange(await loadLinkGraph(), { memberships: joins ? [{ child: node, epic: to ? taskKey(to) : null }] : [], added: diff?.addedEdges, removed: diff?.removedEdges })
        }
        // Bloqueios antes da filiação: a filha nunca aparece liberada no meio do caminho.
        if (diff) await writeBlockers(id, diff)
        if (joins) await writeMembership(id, to, to ? await nextChildOrder(to) : 0)
        return { task: task as IDevTask & { _id: unknown }, from, to, joins, before, diff }
    })
    if (result.joins) await afterMembershipChanged([{ task: result.task, from: result.from, to: result.to }], actorId)
    if (result.diff) await afterBlockersChanged({ id, code: result.task.code, epicId: result.to }, result.before, result.diff, actorId)
}
