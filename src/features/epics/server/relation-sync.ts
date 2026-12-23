import { runAfterResponse } from "@/lib/after-response"
import { logger } from "@/lib/logger"
import { TaskRelationSync, type ITaskRelationSync, type RelationKind } from "@/lib/db/models/Epic"
import { GithubIssueLink } from "@/lib/db/models/Github"
import { DevTask } from "@/lib/db/models/DevTask"
import { errorMessage } from "@/features/github/server/errors"
import type { RelationSyncState } from "../constants"
import { blockedByRelationKey, issueRefKey, parseBlockerKey, subIssueRelationKey, taskKey, type IssueKeyRef } from "../keys"
import { publishDependenciesUpdated, publishEpicUpdated } from "./events"
import { addBlockedBy, addSubIssue, readIssueRelations, removeBlockedBy, removeSubIssue, type IssueRelations } from "./github-relations"

/**
 * Envio das relações para o GitHub. O Opex é a fonte de verdade: cada mutação grava o **estado desejado** da relação e o
 * envio roda depois da resposta. Antes de escrever, lê a relação atual e aplica só a diferença, então repetir não
 * duplica. A falha fica registrada e a rotina `epics-sync` tenta de novo com espera crescente.
 */

export interface RelationWish {
    kind: RelationKind
    taskId: string
    /** Identidade da outra ponta (`task:<id>` ou `issue:<repo>#<n>`). */
    targetKey: string
    targetLabel: string
    desired: "present" | "absent"
    /** Issue de cada ponta, quando já conhecida (tarefa prestes a ser excluída). */
    issue?: IssueKeyRef | null
    targetIssue?: IssueKeyRef | null
}

const keyOf = (wish: Pick<RelationWish, "kind" | "taskId" | "targetKey">) => (wish.kind === "sub_issue" ? subIssueRelationKey(wish.taskId, wish.targetKey.slice("task:".length)) : blockedByRelationKey(wish.taskId, wish.targetKey))

/** Registra o estado desejado (sem enviar). Devolve as chaves para o envio. */
export async function wantRelations(wishes: readonly RelationWish[]): Promise<string[]> {
    const keys: string[] = []
    for (const wish of wishes) {
        const key = keyOf(wish)
        const known = { ...(wish.issue ? { issue: wish.issue } : {}), ...(wish.targetIssue ? { targetIssue: wish.targetIssue } : {}) }
        await TaskRelationSync.updateOne(
            { key },
            {
                $set: { kind: wish.kind, taskId: wish.taskId, targetKey: wish.targetKey, targetLabel: wish.targetLabel, desired: wish.desired, status: "pending", divergence: null, error: null, attempts: 0, nextAttemptAt: null, ...known },
            },
            { upsert: true },
        )
        keys.push(key)
    }
    return keys
}

/** Envia as relações depois da resposta. */
export function pushRelationsLater(keys: readonly string[]): void {
    if (keys.length) runAfterResponse("epics-relations", () => pushRelations(keys))
}

/** Espera antes da próxima tentativa: 1, 2, 4… minutos, até 60. */
export const retryDelayMs = (attempts: number) => Math.min(60, 2 ** Math.max(0, attempts - 1)) * 60_000

/** Issues das duas pontas: o vínculo atual da tarefa vale mais que a referência gravada. */
async function resolveIssues(docs: readonly ITaskRelationSync[]): Promise<Map<string, { issue: IssueKeyRef | null; target: IssueKeyRef | null }>> {
    const taskIds = new Set<string>()
    for (const doc of docs) {
        taskIds.add(doc.taskId)
        const ref = parseBlockerKey(doc.targetKey)
        if (ref?.kind === "task") taskIds.add(ref.id)
    }
    const links = await GithubIssueLink.find({ taskId: { $in: [...taskIds] } }).sort({ createdAt: 1 }).lean()
    const byTask = new Map(links.map((link) => [link.taskId, { repo: link.repo, number: link.number }]))
    return new Map(
        docs.map((doc) => {
            const target = parseBlockerKey(doc.targetKey)
            return [
                doc.key,
                {
                    issue: byTask.get(doc.taskId) ?? doc.issue ?? null,
                    target: target?.kind === "issue" ? { repo: target.repo, number: target.number } : ((target?.kind === "task" ? byTask.get(target.id) : null) ?? doc.targetIssue ?? null),
                },
            ]
        }),
    )
}

/** A relação existe agora no GitHub? */
export function relationExists(kind: RelationKind, issue: IssueRelations, target: IssueKeyRef): boolean {
    const wanted = issueRefKey(target)
    return kind === "sub_issue" ? Boolean(issue.parent && issueRefKey(issue.parent) === wanted) : issue.blockedBy.some((item) => issueRefKey(item) === wanted)
}

/** Dá para confiar que a relação não existe? (Só se a lista dela veio inteira.) */
export const relationReadable = (kind: RelationKind, issue: IssueRelations): boolean => (kind === "sub_issue" ? issue.complete.parent : issue.complete.blockedBy)

async function apply(doc: ITaskRelationSync, issue: IssueKeyRef, target: IssueKeyRef, relations: ReadonlyMap<string, IssueRelations>): Promise<void> {
    const own = relations.get(issueRefKey(issue))
    if (!own) {
        if (doc.desired === "absent") return
        throw new Error(`Issue ${issue.repo}#${issue.number} não encontrada (ou o token não tem acesso)`)
    }
    const exists = relationExists(doc.kind, own, target)
    if (doc.desired === "present" ? exists : !exists && relationReadable(doc.kind, own)) return
    if (doc.kind === "sub_issue") {
        if (doc.desired === "present") await addSubIssue(target, own.databaseId)
        else await removeSubIssue(target, own.databaseId)
        return
    }
    const blocker = relations.get(issueRefKey(target))
    if (!blocker) {
        if (doc.desired === "absent") return
        throw new Error(`Issue ${target.repo}#${target.number} não encontrada (ou o token não tem acesso)`)
    }
    if (doc.desired === "present") await addBlockedBy(issue, blocker.databaseId)
    else await removeBlockedBy(issue, blocker.databaseId)
}

/** Grava o resultado só se o estado desejado não mudou durante o envio. */
async function settle(doc: ITaskRelationSync, set: Partial<ITaskRelationSync>): Promise<void> {
    await TaskRelationSync.updateOne({ key: doc.key, desired: doc.desired, updatedAt: doc.updatedAt }, { $set: set })
}

/** Envia as relações pendentes das chaves pedidas. Nunca lança. Devolve quantas falharam. */
export async function pushRelations(keys: readonly string[]): Promise<{ sent: number; failed: number }> {
    const result = { sent: 0, failed: 0 }
    if (!keys.length) return result
    const docs = (await TaskRelationSync.find({ key: { $in: [...keys] }, status: { $in: ["pending", "error"] } }).lean()) as ITaskRelationSync[]
    if (!docs.length) return result
    const issues = await resolveIssues(docs)
    const ready: { doc: ITaskRelationSync; issue: IssueKeyRef; target: IssueKeyRef }[] = []
    for (const doc of docs) {
        const { issue, target } = issues.get(doc.key)!
        if (issue && target) ready.push({ doc, issue, target })
        // Sem issue numa das pontas não há o que desfazer; o que falta criar espera a issue existir.
        else if (doc.desired === "absent") await TaskRelationSync.deleteOne({ key: doc.key, desired: "absent" })
    }
    let relations: Map<string, IssueRelations> | null = null
    let readError: string | null = null
    if (ready.length) {
        try {
            relations = await readIssueRelations(ready.flatMap(({ issue, target }) => [issue, target]))
        } catch (error) {
            readError = errorMessage(error)
        }
    }
    for (const { doc, issue, target } of ready) {
        try {
            if (!relations) throw new Error(readError ?? "GitHub indisponível")
            await apply(doc, issue, target, relations)
            if (doc.desired === "absent") await TaskRelationSync.deleteOne({ key: doc.key, desired: "absent", updatedAt: doc.updatedAt })
            else await settle(doc, { status: "synced", divergence: null, error: null, attempts: 0, nextAttemptAt: null, syncedAt: new Date(), issue, targetIssue: target })
            result.sent++
        } catch (error) {
            const attempts = doc.attempts + 1
            await settle(doc, { status: "error", error: errorMessage(error), attempts, nextAttemptAt: new Date(Date.now() + retryDelayMs(attempts)), issue, targetIssue: target })
            logger.warn({ err: error, relation: doc.key }, "[epics] Falha ao enviar a relação ao GitHub")
            result.failed++
        }
    }
    await publishRelationsChanged(docs)
    return result
}

/** Avisa as telas dos épicos e das tarefas das relações. */
export async function publishRelationsChanged(docs: readonly Pick<ITaskRelationSync, "kind" | "taskId" | "targetKey">[]): Promise<void> {
    const taskIds = [...new Set(docs.map((doc) => doc.taskId).filter((id) => /^[a-f0-9]{24}$/i.test(id)))]
    const tasks = taskIds.length ? await DevTask.find({ _id: { $in: taskIds } }).select({ epicId: 1 }).lean() : []
    const epicIds = new Set([...docs.filter((doc) => doc.kind === "sub_issue").map((doc) => doc.targetKey.slice("task:".length)), ...tasks.flatMap((task) => (task.epicId ? [task.epicId] : []))])
    for (const epicId of epicIds) await publishEpicUpdated(epicId, "sync")
    await publishDependenciesUpdated(docs.filter((doc) => doc.kind === "blocked_by").map((doc) => doc.taskId))
}

/** Envia o que ficou pendente de uma tarefa (ex.: a issue dela acabou de ser criada). */
export async function pushTaskRelations(taskId: string): Promise<void> {
    const docs = await TaskRelationSync.find({ $or: [{ taskId }, { targetKey: taskKey(taskId) }], status: { $in: ["pending", "error"] } }).select({ key: 1 }).lean()
    await pushRelations(docs.map((doc) => doc.key))
}

/** Situação de uma relação para a tela (`hasIssues`: as duas pontas têm issue). */
export function relationState(doc: Pick<ITaskRelationSync, "status"> | undefined, hasIssues: boolean): RelationSyncState {
    if (doc?.status === "divergent") return "divergent"
    if (!hasIssues) return "none"
    return doc?.status ?? "pending"
}

const SEVERITY: RelationSyncState[] = ["none", "synced", "stale", "pending", "divergent", "error"]
export const worstState = (states: readonly RelationSyncState[]): RelationSyncState => states.reduce<RelationSyncState>((worst, state) => (SEVERITY.indexOf(state) > SEVERITY.indexOf(worst) ? state : worst), "none")
