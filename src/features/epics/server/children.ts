import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { DevTask, type IDevTask } from "@/lib/db/models/DevTask"
import { Epic, type IEpic } from "@/lib/db/models/Epic"
import { publishTasksUpdated, TASK_AUDIT_ENTITY } from "@/features/tasks/server/service"
import { EPIC_ERROR, EPIC_MAX_CHILDREN } from "../constants"
import { taskKey } from "../keys"
import { publishEpicUpdated, wakeQueues } from "./events"
import { blocksFor } from "./gate"
import { assertLinkChange, loadLinkGraph } from "./graph"
import { activeWorkbenchTaskIds } from "./dependencies"
import { withLinksLock } from "./lock"
import { pushRelationsLater, wantRelations, type RelationWish } from "./relation-sync"
import { refreshEpicDeliveriesLater } from "./deliveries"

/** Filiação das tarefas aos épicos. Uma filha pertence a um único épico e o vínculo não depende da coluna. */

type LeanTask = IDevTask & { _id: unknown }

export interface EpicRoot {
    epic: IEpic
    root: LeanTask
}

export async function loadEpic(epicId: string): Promise<EpicRoot> {
    await dbConnect()
    const [epic, root] = /^[a-f0-9]{24}$/i.test(epicId) ? await Promise.all([Epic.findOne({ taskId: epicId }).lean(), DevTask.findById(epicId).lean()]) : [null, null]
    if (!epic || !root) throw new DomainError(404, "Épico não encontrado", EPIC_ERROR.notFound)
    return { epic: epic as IEpic, root: root as LeanTask }
}

export async function loadActiveEpic(epicId: string): Promise<EpicRoot> {
    const loaded = await loadEpic(epicId)
    if (loaded.epic.status !== "active") throw new DomainError(409, `O épico ${loaded.root.code} está ${loaded.epic.status === "concluded" ? "concluído" : "arquivado"}: reabra-o para mudar as tarefas dele`, EPIC_ERROR.notActive)
    return loaded
}

export const epicLabel = (root: Pick<IDevTask, "code" | "title">) => `${root.code} · ${root.title}`

/** Grava a filiação sem mexer no `updatedAt`: o vínculo não pode vencer uma edição real feita na issue. */
export const writeMembership = (taskId: string, epicId: string | null, epicOrder: number) => DevTask.updateOne({ _id: taskId }, { $set: { epicId, epicOrder } }, { timestamps: false })

export async function nextChildOrder(epicId: string): Promise<number> {
    const last = await DevTask.findOne({ epicId }).sort({ epicOrder: -1 }).select({ epicOrder: 1 }).lean()
    return (last?.epicOrder ?? -1) + 1
}

export async function assertChildCapacity(epicId: string, adding: number): Promise<void> {
    if (adding && (await DevTask.countDocuments({ epicId })) + adding > EPIC_MAX_CHILDREN) throw new DomainError(409, `Um épico tem no máximo ${EPIC_MAX_CHILDREN} tarefas (limite de sub-issues do GitHub)`, EPIC_ERROR.tooManyChildren)
}

export interface MembershipChange {
    task: Pick<LeanTask, "_id" | "code">
    from: string | null
    to: string | null
}

/** Efeitos de uma ou mais trocas de épico: envio ao GitHub, auditoria, eventos e fila. */
export async function afterMembershipChanged(changes: readonly MembershipChange[], actorId: string): Promise<void> {
    if (!changes.length) return
    const epicIds = [...new Set(changes.flatMap((change) => [change.from, change.to]).filter((id): id is string => Boolean(id)))]
    const roots = new Map((await DevTask.find({ _id: { $in: epicIds } }).select({ code: 1, title: 1 }).lean()).map((root) => [String(root._id), root]))
    const label = (id: string | null) => (id && roots.get(id) ? epicLabel(roots.get(id)!) : null)
    const wishes: RelationWish[] = changes.flatMap((change) => {
        const taskId = String(change.task._id)
        const wish = (epicId: string, desired: RelationWish["desired"]): RelationWish => ({ kind: "sub_issue", taskId, targetKey: taskKey(epicId), targetLabel: roots.get(epicId)?.code ?? "", desired })
        return [...(change.from ? [wish(change.from, "absent")] : []), ...(change.to ? [wish(change.to, "present")] : [])]
    })
    const keys = await wantRelations(wishes)
    for (const change of changes) {
        await recordAudit({
            userId: actorId,
            entidade: TASK_AUDIT_ENTITY,
            entidadeId: String(change.task._id),
            acao: AcaoAuditoria.ATUALIZAR,
            antes: { codigo: change.task.code, epico: label(change.from) },
            depois: { codigo: change.task.code, epico: label(change.to) },
        })
    }
    pushRelationsLater(keys)
    for (const epicId of epicIds) await publishEpicUpdated(epicId, "children")
    const ids = changes.map((change) => String(change.task._id))
    await publishTasksUpdated(ids)
    for (const epicId of new Set(changes.flatMap((change) => (change.to ? [change.to] : [])))) refreshEpicDeliveriesLater(epicId)
    // Fora do épico as dependências só informam: a tarefa pode entrar na fila.
    wakeQueues(changes.filter((change) => !change.to).map((change) => String(change.task._id)))
}

export interface LinkChildrenResult {
    linked: string[]
    transferred: string[]
    /** Já eram do épico. */
    skipped: string[]
    /** Filhas com mesa aberta que agora têm pré-requisitos pendentes (só aviso: nada é interrompido). */
    activeBlocked: string[]
}

/** Épico de cada tarefa quando a pessoa confirmou o vínculo (`null` = avulsa). */
export type ChildOrigins = Readonly<Record<string, string | null>>

/** Recusa a tarefa que mudou de épico depois da confirmação. */
export function assertOrigins(tasks: readonly (Pick<IDevTask, "code" | "epicId"> & { _id: unknown })[], origins: ChildOrigins): void {
    const moved = tasks.filter((task) => origins[String(task._id)] !== (task.epicId ?? null))
    if (moved.length) throw new DomainError(409, `${moved.map((task) => task.code).join(", ")}: o épico mudou depois da confirmação. Escolha a tarefa de novo para confirmar.`, EPIC_ERROR.childOtherEpic, { taskIds: moved.map((task) => String(task._id)) })
}

export interface LinkChildrenOptions {
    /** Aceita tarefas que já são de outro épico. */
    transfer?: boolean
    /** Origem confirmada de cada tarefa: precisa ser a atual, e o épico dela precisa estar ativo. */
    origins?: ChildOrigins
    /** Épico concluído ou arquivado (só a conversão de histórico). */
    allowInactive?: boolean
}

export async function linkChildren(epicId: string, taskIds: readonly string[], actorId: string, options: LinkChildrenOptions = {}): Promise<LinkChildrenResult> {
    await (options.allowInactive ? loadEpic(epicId) : loadActiveEpic(epicId))
    const ids = [...new Set(taskIds)]
    const { changes, skipped } = await withLinksLock(async () => {
        // De novo na trava: a conclusão do épico confere as filhas e muda a situação nela.
        if (!options.allowInactive) await loadActiveEpic(epicId)
        const tasks = new Map((await DevTask.find({ _id: { $in: ids } }).lean()).map((task) => [String(task._id), task as LeanTask]))
        const missing = ids.filter((id) => !tasks.has(id))
        if (missing.length) throw new DomainError(400, "Uma das tarefas não existe mais", EPIC_ERROR.childInvalid)
        const nested = ids.map((id) => tasks.get(id)!).filter((task) => task.kind === "epic")
        if (nested.length) throw new DomainError(400, `${nested.map((task) => task.code).join(", ")}: um épico não pode ficar dentro de outro`, EPIC_ERROR.childInvalid)
        const pending = ids.map((id) => tasks.get(id)!).filter((task) => task.epicId !== epicId)
        const others = pending.filter((task) => task.epicId)
        if (others.length && !options.transfer) throw new DomainError(409, `${others.map((task) => task.code).join(", ")} já ${others.length === 1 ? "pertence" : "pertencem"} a outro épico: confirme a transferência`, EPIC_ERROR.childOtherEpic, { taskIds: others.map((task) => String(task._id)) })
        if (options.origins) {
            assertOrigins(pending, options.origins)
            for (const from of new Set(others.map((task) => task.epicId!))) await loadActiveEpic(from)
        }
        await assertChildCapacity(epicId, pending.length)
        await assertLinkChange(await loadLinkGraph(), { memberships: pending.map((task) => ({ child: taskKey(String(task._id)), epic: taskKey(epicId) })) })
        let order = await nextChildOrder(epicId)
        for (const task of pending) await writeMembership(String(task._id), epicId, order++)
        return { changes: pending.map((task): MembershipChange => ({ task, from: task.epicId ?? null, to: epicId })), skipped: ids.filter((id) => tasks.get(id)!.epicId === epicId) }
    })
    await afterMembershipChanged(changes, actorId)
    const changedIds = changes.map((change) => String(change.task._id))
    const [active, blocks] = await Promise.all([activeWorkbenchTaskIds(changedIds), blocksFor(changedIds)])
    return {
        linked: changes.filter((change) => !change.from).map((change) => String(change.task._id)),
        transferred: changes.filter((change) => change.from).map((change) => String(change.task._id)),
        skipped,
        activeBlocked: changedIds.filter((id) => active.has(id) && blocks.has(id)),
    }
}

export async function unlinkChildren(epicId: string, taskIds: readonly string[], actorId: string): Promise<{ unlinked: string[] }> {
    await loadActiveEpic(epicId)
    const changes = await withLinksLock(async () => {
        await loadActiveEpic(epicId)
        const tasks = (await DevTask.find({ _id: { $in: [...new Set(taskIds)] }, epicId }).lean()) as LeanTask[]
        for (const task of tasks) await writeMembership(String(task._id), null, 0)
        return tasks.map((task): MembershipChange => ({ task, from: epicId, to: null }))
    })
    await afterMembershipChanged(changes, actorId)
    return { unlinked: changes.map((change) => String(change.task._id)) }
}

/** Nova ordem das tarefas do épico (as que faltarem na lista ficam no fim, na ordem atual). */
export async function reorderChildren(epicId: string, order: readonly string[], actorId: string, options: Pick<LinkChildrenOptions, "allowInactive"> = {}): Promise<void> {
    const { root } = await (options.allowInactive ? loadEpic(epicId) : loadActiveEpic(epicId))
    await withLinksLock(async () => {
        const children = (await DevTask.find({ epicId }).sort({ epicOrder: 1 }).lean()).map((task) => String(task._id))
        const known = new Set(children)
        const first = [...new Set(order)].filter((id) => known.has(id))
        const chosen = new Set(first)
        const next = [...first, ...children.filter((id) => !chosen.has(id))]
        for (const [index, id] of next.entries()) await writeMembership(id, epicId, index)
    })
    await recordAudit({ userId: actorId, entidade: TASK_AUDIT_ENTITY, entidadeId: epicId, acao: AcaoAuditoria.ATUALIZAR, depois: { codigo: root.code, ordemDasTarefas: "alterada" } })
    await publishEpicUpdated(epicId, "children")
}
