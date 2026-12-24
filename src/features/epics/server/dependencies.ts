import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, dbConnect, recordAudit, recordAuditStrict } from "@/lib/db"
import type { RecordAuditInput } from "@/lib/audit/record"
import { AgenticWorkbench } from "@/lib/db/models/Agentic"
import { DevTask, type IDevTask } from "@/lib/db/models/DevTask"
import { Epic, TaskDelivery, TaskDependency, TaskRelationSync, type IExceptionAudit, type IExternalIssue, type ITaskDependency } from "@/lib/db/models/Epic"
import { GithubIssueLink } from "@/lib/db/models/Github"
import { logger } from "@/lib/logger"
import { TASK_AUDIT_ENTITY } from "@/features/tasks/server/service"
import { toGithubDomainError } from "@/features/github/server/errors"
import { EPIC_ERROR } from "../constants"
import type { DependencyEdge } from "../dependency-graph"
import { blockedByRelationKey, deletedKey, issueRefKey, parseBlockerKey, taskKey, type IssueKeyRef } from "../keys"
import type { TaskDependenciesDto } from "../types"
import { refreshDeliveriesLater } from "./deliveries"
import { publishDependenciesUpdated, publishEpicUpdated, wakeQueues } from "./events"
import { dependencyStatesFor, toDependencyState, toTaskRef } from "./gate"
import { readIssueRelations } from "./github-relations"
import { withLinksLock } from "./lock"
import { pushRelationsLater, relationState, wantRelations, type RelationWish } from "./relation-sync"
import { loadNodeStates, type LeanTask } from "./states"

/** Dependências das tarefas: leitura, gravação da lista, exceção manual e efeitos da exclusão de uma tarefa. */

export type ResolvedBlocker = Pick<ITaskDependency, "blockerKey" | "blockerTaskId" | "blockerIssue" | "blockerLabel">

/** Tarefa de cada issue (`issue:<repo>#<n>` → id), sem diferenciar maiúsculas no repositório nem contar importação em andamento. */
export async function taskIdsByIssue(refs: readonly IssueKeyRef[]): Promise<Map<string, string>> {
    if (!refs.length) return new Map()
    const wanted = new Set(refs.map(issueRefKey))
    const links = await GithubIssueLink.find({ number: { $in: [...new Set(refs.map((ref) => ref.number))] } }).lean()
    return new Map(links.filter((link) => link.taskId && !link.reservedAt && wanted.has(issueRefKey(link))).map((link) => [issueRefKey(link), link.taskId]))
}

/**
 * Bloqueadoras pedidas, prontas para gravar: a issue que já tem tarefa no Opex vira a tarefa, a externa é conferida no
 * GitHub e a excluída só vale se já estava na lista. Roda fora da trava (chama o GitHub).
 */
export async function resolveBlockers(keys: readonly string[], known: readonly ResolvedBlocker[] = []): Promise<ResolvedBlocker[]> {
    const knownByKey = new Map(known.map((item) => [item.blockerKey, item]))
    const issueRefs = keys.flatMap((key) => {
        const ref = parseBlockerKey(key)
        return ref?.kind === "issue" ? [{ repo: ref.repo.toLowerCase(), number: ref.number }] : []
    })
    const taskByIssue = await taskIdsByIssue(issueRefs)
    const normalized = [
        ...new Set(
            keys.map((key) => {
                const ref = parseBlockerKey(key)
                if (ref?.kind !== "issue") return key
                const taskId = taskByIssue.get(issueRefKey(ref))
                return taskId ? taskKey(taskId) : issueRefKey(ref)
            }),
        ),
    ]
    const taskIds = normalized.flatMap((key) => {
        const ref = parseBlockerKey(key)
        return ref?.kind === "task" ? [ref.id] : []
    })
    const tasks = new Map((taskIds.length ? await DevTask.find({ _id: { $in: taskIds } }).select({ code: 1 }).lean() : []).map((task) => [String(task._id), task]))
    const unread = issueRefs.filter((ref) => normalized.includes(issueRefKey(ref)) && !knownByKey.has(issueRefKey(ref)))
    const issues = unread.length ? await readIssueRelations(unread).catch(toGithubDomainError) : new Map()
    return normalized.map((key): ResolvedBlocker => {
        const current = knownByKey.get(key)
        const ref = parseBlockerKey(key)
        if (ref?.kind === "task") {
            const task = tasks.get(ref.id)
            if (!task) throw new DomainError(400, "Uma das dependências não existe mais", EPIC_ERROR.dependencyInvalid)
            return { blockerKey: key, blockerTaskId: ref.id, blockerIssue: null, blockerLabel: task.code }
        }
        if (current) return { blockerKey: key, blockerTaskId: current.blockerTaskId, blockerIssue: current.blockerIssue, blockerLabel: current.blockerLabel }
        if (ref?.kind === "issue") {
            const issue = issues.get(key)
            if (!issue) throw new DomainError(400, `Issue ${ref.repo}#${ref.number} não encontrada (ou o token não tem acesso)`, EPIC_ERROR.dependencyInvalid)
            const external: IExternalIssue = { repo: ref.repo, number: ref.number, url: issue.url, title: issue.title }
            return { blockerKey: key, blockerTaskId: null, blockerIssue: external, blockerLabel: `${ref.repo}#${ref.number}` }
        }
        throw new DomainError(400, "Dependência inválida", EPIC_ERROR.dependencyInvalid)
    })
}

export interface BlockerDiff {
    added: ResolvedBlocker[]
    removed: ITaskDependency[]
    addedEdges: DependencyEdge[]
    removedEdges: DependencyEdge[]
}

export const listDependencies = (taskId: string): Promise<ITaskDependency[]> => TaskDependency.find({ taskId }).sort({ createdAt: 1 }).lean() as unknown as Promise<ITaskDependency[]>

export function diffBlockers(taskId: string, current: readonly ITaskDependency[], next: readonly ResolvedBlocker[]): BlockerDiff {
    const currentKeys = new Set(current.map((item) => item.blockerKey))
    const nextKeys = new Set(next.map((item) => item.blockerKey))
    const added = next.filter((item) => !currentKeys.has(item.blockerKey))
    const removed = current.filter((item) => !nextKeys.has(item.blockerKey))
    const edge = (item: Pick<ITaskDependency, "blockerKey">): DependencyEdge => ({ blocked: taskKey(taskId), blocker: item.blockerKey })
    return { added, removed, addedEdges: added.map(edge), removedEdges: removed.map(edge) }
}

/**
 * Grava a diferença (dentro da trava, já conferida). As novas entram antes de as antigas saírem: quem lê fora da trava, ou
 * depois de uma falha entre as duas gravações, vê bloqueios a mais, nunca a tarefa livre. Os registros de auditoria das que
 * saem são entregues antes de tudo: se a auditoria falhar, nada da edição foi gravado.
 */
export async function writeBlockers(taskId: string, diff: BlockerDiff): Promise<void> {
    await deliverExceptionAudits(diff.removed)
    if (diff.added.length) await TaskDependency.insertMany(diff.added.map((item) => ({ taskId, ...item, exception: null })))
    if (diff.removed.length) await TaskDependency.deleteMany({ taskId, blockerKey: { $in: diff.removed.map((item) => item.blockerKey) } })
}

/** Efeitos depois de gravar: envio ao GitHub, consulta das entregas novas, auditoria, eventos e fila. */
export async function afterBlockersChanged(task: { id: string; code: string; epicId: string | null }, before: readonly ITaskDependency[], diff: BlockerDiff, actorId: string): Promise<void> {
    if (!diff.added.length && !diff.removed.length) return
    const wish = (item: ResolvedBlocker, desired: RelationWish["desired"]): RelationWish => ({ kind: "blocked_by", taskId: task.id, targetKey: item.blockerKey, targetLabel: item.blockerLabel, desired })
    const relations = await wantRelations([...diff.added.map((item) => wish(item, "present")), ...diff.removed.filter((item) => parseBlockerKey(item.blockerKey)?.kind !== "deleted").map((item) => wish(item, "absent"))])
    const removedKeys = new Set(diff.removed.map((item) => item.blockerKey))
    const labels = (items: readonly ResolvedBlocker[]) => items.map((item) => item.blockerLabel).join(", ") || null
    await recordAudit({
        userId: actorId,
        entidade: TASK_AUDIT_ENTITY,
        entidadeId: task.id,
        acao: AcaoAuditoria.ATUALIZAR,
        antes: { codigo: task.code, dependencias: labels(before) },
        depois: { codigo: task.code, dependencias: labels([...before.filter((item) => !removedKeys.has(item.blockerKey)), ...diff.added]) },
    })
    pushRelationsLater(relations)
    refreshDeliveriesLater(diff.added.map((item) => item.blockerKey))
    await publishDependenciesUpdated([task.id])
    if (task.epicId) await publishEpicUpdated(task.epicId, "updated")
    if (diff.removed.length) wakeQueues([task.id])
}

/** Mesa não concluída de cada tarefa. */
export async function activeWorkbenchTaskIds(taskIds: readonly string[]): Promise<Set<string>> {
    if (!taskIds.length) return new Set()
    const docs = await AgenticWorkbench.find({ taskId: { $in: [...taskIds] }, stage: { $ne: "done" } }).select({ taskId: 1 }).lean()
    return new Set(docs.map((doc) => doc.taskId))
}

export async function getTaskDependencies(taskId: string): Promise<TaskDependenciesDto> {
    await dbConnect()
    const task = await DevTask.findById(taskId).lean()
    if (!task) throw new DomainError(404, "Tarefa não encontrada", "TASK_NOT_FOUND")
    const [states, unlocking] = await Promise.all([dependencyStatesFor([taskId]), TaskDependency.find({ blockerKey: taskKey(taskId) }).sort({ createdAt: 1 }).lean()])
    const blockers = states.get(taskId) ?? []
    const relatedIds = [taskId, ...blockers.flatMap((item) => (item.task ? [item.task.id] : []))]
    const [relations, links, active, unlockTasks, own] = await Promise.all([
        TaskRelationSync.find({ key: { $in: blockers.map((item) => blockedByRelationKey(taskId, item.blockerKey)) } }).lean(),
        GithubIssueLink.find({ taskId: { $in: relatedIds } }).select({ taskId: 1 }).lean(),
        activeWorkbenchTaskIds([taskId]),
        DevTask.find({ _id: { $in: unlocking.map((item) => item.taskId) } }).lean(),
        unlocking.length ? loadNodeStates([taskKey(taskId)]) : new Map(),
    ])
    const relationByKey = new Map(relations.map((item) => [item.key, item]))
    const withIssue = new Set(links.map((link) => link.taskId))
    const enforced = task.kind !== "epic" && Boolean(task.epicId)
    const tasksById = new Map(unlockTasks.map((item) => [String(item._id), item as LeanTask]))
    return {
        taskId,
        enforced,
        blocked: enforced && blockers.some((item) => !item.satisfied),
        workbenchActive: active.has(taskId),
        blockers: blockers.map((item) => {
            const relation = relationByKey.get(blockedByRelationKey(taskId, item.blockerKey))
            const hasIssues = withIssue.has(taskId) && (Boolean(item.issue) || Boolean(item.task && withIssue.has(item.task.id)))
            return { ...item, sync: relationState(relation, hasIssues), syncError: relation?.error ?? null }
        }),
        unlocks: unlocking.flatMap((item) => {
            const blocked = tasksById.get(item.taskId)
            return blocked ? [{ task: toTaskRef(blocked), satisfied: toDependencyState(item, own.get(taskKey(taskId))).satisfied }] : []
        }),
    }
}

/** Registro com id fixo: entregar de novo não o repete. Lança se a auditoria falhar. */
export async function recordAuditOnce(input: RecordAuditInput & { id: string }): Promise<void> {
    await recordAuditStrict(input).catch((error: unknown) => {
        if ((error as { code?: number }).code !== 11000) throw error
    })
}

/** Entrega o registro "aplicada" que ficou na dependência. O id fixo impede registro repetido. */
async function deliverExceptionAudit(dependency: Pick<ITaskDependency, "exceptionAudit"> & { _id?: unknown }): Promise<void> {
    const pending = dependency.exceptionAudit
    if (!pending) return
    const { id, at, userId, taskId, antes, depois } = pending
    await recordAuditOnce({ id, userId, entidade: TASK_AUDIT_ENTITY, entidadeId: taskId, acao: AcaoAuditoria.ATUALIZAR, timestamp: at, antes, depois })
    await TaskDependency.updateOne({ _id: dependency._id, "exceptionAudit.id": id }, { $set: { exceptionAudit: null } })
}

/** Antes de apagar dependências: o registro pendente delas não pode sumir junto. */
export async function deliverExceptionAudits(dependencies: readonly ITaskDependency[]): Promise<void> {
    for (const dependency of dependencies) await deliverExceptionAudit(dependency)
}

/** Decisões aplicadas cujo registro final não chegou à auditoria (queda no meio do caminho). Roda na `epics-sync`. */
export async function deliverPendingExceptionAudits(): Promise<number> {
    const pending = await TaskDependency.find({ exceptionAudit: { $ne: null } }).lean()
    await deliverExceptionAudits(pending)
    return pending.length
}

/**
 * Exceção manual de UMA dependência: libera a filha mesmo sem o merge comprovado. Só a interface do dono chama; vale só
 * para filhas de épico (na avulsa a dependência não trava nada). A auditoria recebe a decisão **pedida** antes (sem esse
 * registro ela não é aplicada) e o desfecho depois. O registro "aplicada" é gravado junto com a exceção e entregue em
 * seguida ou pela rotina: a trilha nunca afirma o que não aconteceu. (A coleção de auditoria é `capped`: sem transação.)
 */
export async function setDependencyException(taskId: string, dependencyId: string, reason: string | null, actor: { id: string; name: string }): Promise<TaskDependenciesDto> {
    const epicId = await withLinksLock(async () => {
        const task = await DevTask.findById(taskId).lean()
        if (!task) throw new DomainError(404, "Tarefa não encontrada", "TASK_NOT_FOUND")
        if (task.kind === "epic" || !task.epicId) throw new DomainError(400, "A exceção vale só para tarefas de um épico", EPIC_ERROR.childInvalid)
        const dependency = await TaskDependency.findOne({ _id: dependencyId, taskId }).lean()
        if (!dependency) throw new DomainError(404, "Dependência não encontrada", EPIC_ERROR.dependencyNotFound)
        await deliverExceptionAudit(dependency)
        const previous = dependency.exception ? `${dependency.blockerLabel}: ${dependency.exception.reason}` : null
        const next = reason ? `${dependency.blockerLabel}: ${reason}` : null
        const at = new Date()
        const audit = { userId: actor.id, entidade: TASK_AUDIT_ENTITY, entidadeId: taskId, acao: AcaoAuditoria.ATUALIZAR }
        await recordAuditStrict({ ...audit, antes: { codigo: task.code, excecao: previous }, depois: { codigo: task.code, excecao: next, situacao: "pedida" } }).catch((error: unknown) => {
            logger.error({ err: error, taskId, dependencyId }, "[epicos] Exceção não aplicada: a auditoria falhou")
            throw new DomainError(503, "Não foi possível registrar a decisão na auditoria, então ela não foi aplicada. Tente de novo.", EPIC_ERROR.auditFailed)
        })
        const exceptionAudit: IExceptionAudit = { id: new Types.ObjectId().toHexString(), userId: actor.id, taskId, at, antes: { codigo: task.code, excecao: previous }, depois: { codigo: task.code, excecao: next, situacao: "aplicada" } }
        const outcome = (situacao: string) => recordAudit({ ...audit, antes: { codigo: task.code, excecao: previous }, depois: { codigo: task.code, excecao: next, situacao } })
        // A dependência ainda precisa ser a mesma que a pessoa viu.
        const saved = await TaskDependency.updateOne({ _id: dependencyId, taskId, blockerKey: dependency.blockerKey }, { $set: { exception: reason ? { reason, by: actor.name, at } : null, exceptionAudit } }).catch(async (error: unknown) => {
            await outcome("sem confirmação: a gravação falhou")
            throw error
        })
        if (!saved.matchedCount) {
            await outcome("não aplicada: a dependência mudou")
            throw new DomainError(409, "A dependência mudou enquanto a decisão era gravada, então ela não foi aplicada. Atualize e tente de novo.", EPIC_ERROR.dependencyNotFound)
        }
        await deliverExceptionAudit({ _id: dependencyId, exceptionAudit }).catch((error: unknown) => logger.warn({ err: error, taskId, dependencyId }, "[epicos] Registro da exceção aplicada fica para a rotina"))
        return task.epicId
    })
    await publishDependenciesUpdated([taskId])
    await publishEpicUpdated(epicId, "updated")
    if (reason) wakeQueues([taskId])
    return getTaskDependencies(taskId)
}

/**
 * A tarefa vai ser excluída. Quem dependia dela continua bloqueado: a dependência passa a apontar para a issue (que
 * continua no GitHub) ou fica como excluída, pedindo decisão.
 */
export async function releaseDeletedTask(task: IDevTask & { _id: unknown }): Promise<void> {
    // Na trava dos vínculos: uma exceção em gravação nunca perde a dependência no meio do caminho.
    const after = await withLinksLock(() => releaseLinks(task))
    await after()
}

/** Gravações de `releaseDeletedTask`; devolve o que roda depois da trava. */
async function releaseLinks(task: IDevTask & { _id: unknown }): Promise<() => Promise<void>> {
    const id = String(task._id)
    const [dependents, own, link] = await Promise.all([
        TaskDependency.find({ blockerKey: taskKey(id) }).lean(),
        TaskDependency.find({ taskId: id }).lean(),
        GithubIssueLink.findOne({ taskId: id }).lean(),
    ])
    const issue = link ? { repo: link.repo.toLowerCase(), number: link.number } : null
    const nextKey = issue ? issueRefKey(issue) : deletedKey(id)
    if (dependents.length) {
        const blockerIssue: IExternalIssue | null = link && issue ? { ...issue, url: link.url, title: task.title } : null
        await TaskDependency.updateMany({ blockerKey: taskKey(id) }, { $set: { blockerKey: nextKey, blockerTaskId: null, blockerIssue, blockerLabel: `${task.code} (excluída)` } })
        const delivery = await TaskDelivery.findOne({ key: taskKey(id) }).lean()
        // O merge já comprovado continua valendo pela issue.
        if (issue && delivery) {
            const { prs, defaultBranch, checkedAt } = delivery
            await TaskDelivery.updateOne({ key: nextKey }, { $set: { prs, defaultBranch, checkedAt, issueState: link!.issueState, issueStateReason: link!.issueStateReason ?? null } }, { upsert: true })
        }
        for (const dependent of dependents) {
            const key = blockedByRelationKey(dependent.taskId, taskKey(id))
            if (issue) await TaskRelationSync.updateOne({ key }, { $set: { key: blockedByRelationKey(dependent.taskId, nextKey), targetKey: nextKey, targetIssue: issue } })
            else await TaskRelationSync.deleteOne({ key })
        }
    }
    // As relações da própria tarefa somem do GitHub (a issue dela continua lá).
    const wishes: RelationWish[] = own.filter((item) => parseBlockerKey(item.blockerKey)?.kind !== "deleted").map((item) => ({ kind: "blocked_by", taskId: id, targetKey: item.blockerKey, targetLabel: item.blockerLabel, desired: "absent", issue }))
    if (task.epicId) wishes.push({ kind: "sub_issue", taskId: id, targetKey: taskKey(task.epicId), targetLabel: "", desired: "absent", issue })
    if (own.length) {
        await deliverExceptionAudits(own)
        await TaskDependency.deleteMany({ taskId: id })
    }
    await TaskDelivery.deleteOne({ key: taskKey(id) })
    if (task.kind === "epic") await Epic.deleteOne({ taskId: id })
    const relations = issue ? await wantRelations(wishes) : []
    if (!issue && wishes.length) await TaskRelationSync.deleteMany({ taskId: id })
    return async () => {
        if (relations.length) pushRelationsLater(relations)
        if (dependents.length) await publishDependenciesUpdated(dependents.map((item) => item.taskId))
        if (task.epicId) await publishEpicUpdated(task.epicId, "children")
    }
}
