import { DevTask } from "@/lib/db/models/DevTask"
import { DomainError } from "@/lib/api/route"
import { EPIC_ERROR } from "../constants"
import { issueRefKey, taskKey, type IssueKeyRef } from "../keys"
import type { RelationSyncState } from "../constants"
import { linkChildren, unlinkChildren } from "./children"
import { getTaskDependencies, listDependencies, taskIdsByIssue } from "./dependencies"
import { pushTaskRelations } from "./relation-sync"
import { getEpic } from "./service"
import { applyTaskLinks } from "./task-links"

/**
 * Relações pedidas por issue (ferramentas de issues dos agentes) quando a issue já tem tarefa: valem as regras do Opex
 * (ciclos, limite, trava de início) e o GitHub recebe o envio na hora. `null`: o caso não é do Opex, segue só no GitHub.
 */

export interface BridgeResult {
    sync: RelationSyncState
    error: string | null
}

async function blockerKeyOf(blocker: IssueKeyRef): Promise<string> {
    const taskId = (await taskIdsByIssue([blocker])).get(issueRefKey(blocker))
    return taskId ? taskKey(taskId) : issueRefKey(blocker)
}

export async function addIssueBlocker(taskId: string, blocker: IssueKeyRef, actorId: string): Promise<BridgeResult> {
    const key = await blockerKeyOf(blocker)
    const current = (await listDependencies(taskId)).map((item) => item.blockerKey)
    if (!current.includes(key)) await applyTaskLinks(taskId, { blockers: [...current, key] }, actorId)
    await pushTaskRelations(taskId)
    const saved = (await getTaskDependencies(taskId)).blockers.find((item) => item.blockerKey === key)
    return { sync: saved?.sync ?? "pending", error: saved?.syncError ?? null }
}

export async function removeIssueBlocker(taskId: string, blocker: IssueKeyRef, actorId: string): Promise<BridgeResult | null> {
    const key = await blockerKeyOf(blocker)
    const current = (await listDependencies(taskId)).map((item) => item.blockerKey)
    if (!current.includes(key)) return null
    await applyTaskLinks(taskId, { blockers: current.filter((item) => item !== key) }, actorId)
    await pushTaskRelations(taskId)
    return { sync: "synced", error: null }
}

async function epicPair(parentTaskId: string, childTaskId: string) {
    const [parent, child] = await Promise.all([DevTask.findById(parentTaskId).select({ kind: 1 }).lean(), DevTask.findById(childTaskId).select({ epicId: 1, code: 1 }).lean()])
    return parent?.kind === "epic" && child ? child : null
}

export async function addIssueChild(epicId: string, childTaskId: string, actorId: string, options: { transfer?: boolean } = {}): Promise<BridgeResult | null> {
    if (!(await epicPair(epicId, childTaskId))) return null
    await linkChildren(epicId, [childTaskId], actorId, options)
    await pushTaskRelations(childTaskId)
    const saved = (await getEpic(epicId)).children.find((item) => item.task.id === childTaskId)
    return { sync: saved?.sync ?? "pending", error: saved?.syncError ?? null }
}

export async function removeIssueChild(epicId: string, childTaskId: string, actorId: string): Promise<BridgeResult | null> {
    const child = await epicPair(epicId, childTaskId)
    if (!child) return null
    if (child.epicId !== epicId) {
        if (!child.epicId) return null
        throw new DomainError(409, `${child.code} é de outro épico no Opex: sincronize o épico para decidir a diferença`, EPIC_ERROR.childOtherEpic)
    }
    await unlinkChildren(epicId, [childTaskId], actorId)
    await pushTaskRelations(childTaskId)
    return { sync: "synced", error: null }
}
