import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { Epic, TaskDependency, TaskRelationSync, type ITaskRelationSync, type RelationKind } from "@/lib/db/models/Epic"
import { GithubIssueLink } from "@/lib/db/models/Github"
import { logger } from "@/lib/logger"
import { errorMessage } from "@/features/github/server/errors"
import { pushTaskToIssue } from "@/features/github/server/task-sync"
import { blockedByRelationKey, issueRefKey, parseBlockerKey, subIssueRelationKey, taskKey, type IssueKeyRef } from "../keys"
import type { ReconcileEpicInput } from "../schemas"
import type { EpicDetailDto, TaskDependenciesDto } from "../types"
import { linkChildren, loadEpic, unlinkChildren } from "./children"
import { epicDeliveryKeys, pendingDeliveryKeys, refreshDeliveries } from "./deliveries"
import { deliverPendingExceptionAudits, getTaskDependencies, listDependencies, taskIdsByIssue } from "./dependencies"
import { publishEpicUpdated } from "./events"
import { readIssueRelations, type IssueRelations, type RelatedIssue } from "./github-relations"
import { importIssue } from "./import"
import { publishRelationsChanged, pushRelations, relationExists, relationReadable, wantRelations, type RelationWish } from "./relation-sync"
import { concludeEpic, getEpic, reopenEpic } from "./service"
import { applyTaskLinks } from "./task-links"

/**
 * Comparação com o GitHub, reconciliação e a rotina `epics-sync`. O que só existe de um lado vira **divergência para
 * decidir**: o Opex nunca apaga nem recria sozinho uma relação mudada no GitHub.
 */

interface Expected {
    key: string
    kind: RelationKind
    taskId: string
    targetKey: string
    targetLabel: string
    issue: IssueKeyRef
    target: IssueKeyRef
}

/** Marca (ou desfaz) a divergência só se a relação não mudou desde a leitura. */
const settle = async (doc: ITaskRelationSync, set: Partial<ITaskRelationSync>) => (await TaskRelationSync.updateOne({ key: doc.key, status: doc.status, desired: doc.desired, updatedAt: doc.updatedAt }, { $set: set })).matchedCount > 0

/** Relação que o Opex espera: confere com o GitHub. Devolve o documento quando algo mudou. */
async function compareExpected(item: Expected, doc: ITaskRelationSync | undefined, relations: ReadonlyMap<string, IssueRelations>, wishes: RelationWish[]): Promise<boolean> {
    const own = relations.get(issueRefKey(item.issue))
    // Pendente ou com erro: quem resolve é o envio. Issue ilegível: não dá para afirmar nada.
    if (!own || doc?.status === "pending" || doc?.status === "error") return false
    const exists = relationExists(item.kind, own, item.target)
    if (!exists && !relationReadable(item.kind, own)) return false
    if (!doc || doc.desired === "absent") {
        wishes.push({ kind: item.kind, taskId: item.taskId, targetKey: item.targetKey, targetLabel: item.targetLabel, desired: "present" })
        return false
    }
    if (doc.status === "synced" && !exists) return settle(doc, { status: "divergent", divergence: "missing_on_github" })
    if (doc.status === "divergent" && exists) return settle(doc, { status: "synced", divergence: null, syncedAt: new Date() })
    return false
}

/** Relação que só existe no GitHub. */
async function recordExtra(item: Expected): Promise<boolean> {
    if (await TaskRelationSync.exists({ key: item.key })) return false
    // Gravada no Opex enquanto o GitHub era lido: não é divergência.
    const inOpex = item.kind === "sub_issue" ? await DevTask.exists({ _id: item.taskId.startsWith("issue:") ? null : item.taskId, epicId: item.targetKey.slice("task:".length) }) : await TaskDependency.exists({ taskId: item.taskId, blockerKey: item.targetKey })
    if (inOpex) return false
    const { target, ...rest } = item
    const created = await TaskRelationSync.updateOne({ key: item.key }, { $setOnInsert: { ...rest, targetIssue: target, desired: "absent", status: "divergent", divergence: "extra_on_github", error: null, attempts: 0, nextAttemptAt: null, syncedAt: null } }, { upsert: true })
    return created.matchedCount === 0
}

interface Comparison {
    changed: number
    /** Issues que não puderam ser lidas por inteiro, por épico. */
    unread: Map<string, string[]>
}

/**
 * Compara as filhas dos épicos e as dependências das tarefas pedidas com o GitHub. Só conclui sobre o que foi lido por
 * inteiro; o resto volta em `unread`. Lança se o GitHub não responder.
 */
export async function compareRelations(epicIds: readonly string[], extraTaskIds: readonly string[] = []): Promise<Comparison> {
    // Opex antes do GitHub: uma mudança feita no meio é descartada na gravação, e não lida como divergência.
    const children = epicIds.length ? await DevTask.find({ epicId: { $in: [...epicIds] } }).select({ epicId: 1, code: 1 }).lean() : []
    const taskIds = [...new Set([...children.map((child) => String(child._id)), ...extraTaskIds])]
    const dependencies = taskIds.length ? await TaskDependency.find({ taskId: { $in: taskIds } }).lean() : []
    const rootKeys = epicIds.map(taskKey)
    const docs = (await TaskRelationSync.find({ $or: [{ taskId: { $in: taskIds } }, { targetKey: { $in: rootKeys } }] }).lean()) as ITaskRelationSync[]
    const docByKey = new Map(docs.map((doc) => [doc.key, doc]))
    const linkIds = [...new Set([...epicIds, ...taskIds, ...dependencies.flatMap((item) => (item.blockerTaskId ? [item.blockerTaskId] : []))])]
    const links = linkIds.length ? await GithubIssueLink.find({ taskId: { $in: linkIds } }).sort({ createdAt: 1 }).lean() : []
    const issueOf = new Map(links.map((link) => [link.taskId, { repo: link.repo.toLowerCase(), number: link.number }]))
    const roots = epicIds.length ? await DevTask.find({ _id: { $in: [...epicIds] } }).select({ code: 1 }).lean() : []
    const rootCode = new Map(roots.map((root) => [String(root._id), root.code]))

    const expected: Expected[] = []
    for (const child of children) {
        const taskId = String(child._id)
        const [issue, target] = [issueOf.get(taskId), issueOf.get(child.epicId!)]
        if (issue && target) expected.push({ key: subIssueRelationKey(taskId, child.epicId!), kind: "sub_issue", taskId, targetKey: taskKey(child.epicId!), targetLabel: rootCode.get(child.epicId!) ?? "", issue, target })
    }
    for (const item of dependencies) {
        const ref = parseBlockerKey(item.blockerKey)
        const issue = issueOf.get(item.taskId)
        const target = ref?.kind === "issue" ? { repo: ref.repo, number: ref.number } : ref?.kind === "task" ? issueOf.get(ref.id) : undefined
        if (issue && target) expected.push({ key: blockedByRelationKey(item.taskId, item.blockerKey), kind: "blocked_by", taskId: item.taskId, targetKey: item.blockerKey, targetLabel: item.blockerLabel, issue, target })
    }

    const readable = [...epicIds, ...taskIds].flatMap((id) => issueOf.get(id) ?? [])
    const unread = new Map<string, string[]>()
    if (!readable.length) return { changed: 0, unread }
    const relations = await readIssueRelations(readable)
    const check = (epicId: string, taskId: string, fields: ("parent" | "blockedBy" | "subIssues")[]) => {
        const issue = issueOf.get(taskId)
        const read = issue && relations.get(issueRefKey(issue))
        if (issue && !(read && fields.every((field) => read.complete[field]))) unread.set(epicId, [...(unread.get(epicId) ?? []), `${issue.repo}#${issue.number}`])
    }
    for (const epicId of epicIds) check(epicId, epicId, ["subIssues"])
    for (const child of children) check(child.epicId!, String(child._id), ["parent", "blockedBy"])
    const expectedKeys = new Set(expected.map((item) => item.key))
    const changed: Pick<ITaskRelationSync, "kind" | "taskId" | "targetKey">[] = []
    const wishes: RelationWish[] = []
    for (const item of expected) if (await compareExpected(item, docByKey.get(item.key), relations, wishes)) changed.push(item)

    // O que só existe no GitHub.
    const foreign: { item: Omit<Expected, "key" | "taskId" | "targetKey" | "targetLabel">; related: RelatedIssue; owner: string }[] = []
    for (const epicId of epicIds) {
        const target = issueOf.get(epicId)
        for (const related of (target && relations.get(issueRefKey(target))?.subIssues) || []) foreign.push({ item: { kind: "sub_issue", issue: { repo: related.repo, number: related.number }, target: target! }, related, owner: epicId })
    }
    for (const taskId of taskIds) {
        const issue = issueOf.get(taskId)
        for (const related of (issue && relations.get(issueRefKey(issue))?.blockedBy) || []) foreign.push({ item: { kind: "blocked_by", issue: issue!, target: { repo: related.repo, number: related.number } }, related, owner: taskId })
    }
    const byIssue = await taskIdsByIssue(foreign.map(({ related }) => related))
    const codes = new Map((byIssue.size ? await DevTask.find({ _id: { $in: [...new Set(byIssue.values())] } }).select({ code: 1 }).lean() : []).map((task) => [String(task._id), task.code]))
    const seen = new Set<string>()
    for (const { item, related, owner } of foreign) {
        const linked = byIssue.get(issueRefKey(related))
        const other = linked ? taskKey(linked) : issueRefKey(related)
        const full: Expected =
            item.kind === "sub_issue"
                ? { ...item, taskId: linked ?? other, targetKey: taskKey(owner), targetLabel: rootCode.get(owner) ?? "", key: subIssueRelationKey(linked ?? other, owner) }
                : { ...item, taskId: owner, targetKey: other, targetLabel: (linked && codes.get(linked)) || `${related.repo}#${related.number}`, key: blockedByRelationKey(owner, other) }
        seen.add(full.key)
        if (!expectedKeys.has(full.key) && (await recordExtra(full))) changed.push(full)
    }

    // Divergência resolvida direto no GitHub: a relação a mais já não existe.
    for (const doc of docs) {
        if (doc.status !== "divergent" || doc.divergence !== "extra_on_github" || seen.has(doc.key)) continue
        const source = doc.kind === "sub_issue" ? doc.targetIssue : doc.issue
        if (!source || !relations.get(issueRefKey(source))?.complete[doc.kind === "sub_issue" ? "subIssues" : "blockedBy"]) continue
        await TaskRelationSync.deleteOne({ key: doc.key, status: "divergent", updatedAt: doc.updatedAt })
        changed.push(doc)
    }
    if (wishes.length) await pushRelations(await wantRelations(wishes))
    if (changed.length) await publishRelationsChanged(changed)
    return { changed: changed.length + wishes.length, unread }
}

const UNREAD_SHOWN = 5
const unreadMessage = (issues: readonly string[]) => `Leitura incompleta no GitHub (sem acesso ou resposta parcial): ${issues.slice(0, UNREAD_SHOWN).join(", ")}${issues.length > UNREAD_SHOWN ? ` e mais ${issues.length - UNREAD_SHOWN}` : ""}`

/** Compara e registra o resultado em cada épico: só o lido por inteiro conta como conferido. Nunca lança. */
async function compareEpics(epicIds: readonly string[], extraTaskIds: readonly string[] = []): Promise<{ changed: number; error: string | null }> {
    try {
        const { changed, unread } = await compareRelations(epicIds, extraTaskIds)
        const complete = epicIds.filter((id) => !unread.has(id))
        if (complete.length) await Epic.updateMany({ taskId: { $in: complete } }, { $set: { checkedAt: new Date(), checkError: null } })
        for (const [taskId, issues] of unread) await Epic.updateOne({ taskId }, { $set: { checkError: unreadMessage(issues) } })
        return { changed, error: unread.size ? `${unread.size} épico(s) com leitura incompleta` : null }
    } catch (error) {
        const message = errorMessage(error)
        if (epicIds.length) await Epic.updateMany({ taskId: { $in: [...epicIds] } }, { $set: { checkError: message } })
        return { changed: 0, error: message }
    }
}

/** Relações que faltam enviar das tarefas pedidas (e as que apontam para os épicos). */
async function unsentKeys(taskIds: readonly string[], targetKeys: readonly string[] = []): Promise<string[]> {
    const docs = await TaskRelationSync.find({ $or: [{ taskId: { $in: [...taskIds] } }, { targetKey: { $in: [...targetKeys] } }], status: { $in: ["pending", "error"] } }).select({ key: 1 }).lean()
    return docs.map((doc) => doc.key)
}

/** "Tentar novamente"/"Sincronizar": reenvia o que falta, compara com o GitHub e verifica as entregas do épico. */
export async function syncEpic(epicId: string): Promise<EpicDetailDto> {
    await loadEpic(epicId)
    const children = (await DevTask.find({ epicId }).select({ _id: 1 }).lean()).map((child) => String(child._id))
    await pushRelations(await unsentKeys(children, [taskKey(epicId)]))
    await compareEpics([epicId])
    await refreshDeliveries(await epicDeliveryKeys([epicId]))
    await publishEpicUpdated(epicId, "sync")
    return getEpic(epicId)
}

/** "Verificar de novo" nas dependências de uma tarefa. */
export async function syncTaskDependencies(taskId: string): Promise<TaskDependenciesDto> {
    const { blockers } = await getTaskDependencies(taskId)
    await pushRelations(await unsentKeys([taskId]))
    await compareEpics([], [taskId])
    await refreshDeliveries(blockers.filter((item) => !item.satisfied || item.via === "exception").map((item) => item.blockerKey))
    return getTaskDependencies(taskId)
}

async function reconcileRoot(epicId: string, side: ReconcileEpicInput["side"], actorId: string): Promise<void> {
    const { epic } = await loadEpic(epicId)
    const concluded = Boolean(epic.concludedAt)
    if (side === "opex") {
        const { pushed } = await pushTaskToIssue(epicId, { state: concluded ? "closed" : "open" })
        if (!pushed) throw new DomainError(502, "Não foi possível atualizar a issue no GitHub. Tente novamente.", "GITHUB_ERROR")
    } else if (concluded) await reopenEpic(epicId, actorId)
    else await concludeEpic(epicId, { removeColumn: false }, actorId)
}

/** Decide uma divergência: aplicar o Opex no GitHub ou trazer do GitHub. */
export async function reconcileEpic(epicId: string, { key, side }: ReconcileEpicInput, actorId: string): Promise<EpicDetailDto> {
    await loadEpic(epicId)
    if (key === "root_state") {
        await reconcileRoot(epicId, side, actorId)
        await publishEpicUpdated(epicId, "sync")
        return getEpic(epicId)
    }
    const doc = (await TaskRelationSync.findOne({ key }).lean()) as ITaskRelationSync | null
    const mine = doc && (doc.kind === "sub_issue" ? doc.targetKey === taskKey(epicId) : Boolean(await DevTask.exists({ _id: doc.taskId, epicId })))
    if (!doc || !mine || doc.status !== "divergent") throw new DomainError(404, "Esta divergência já foi resolvida", "DIVERGENCE_NOT_FOUND")
    const missing = doc.divergence === "missing_on_github"
    if (side === "opex") {
        await pushRelations(await wantRelations([{ kind: doc.kind, taskId: doc.taskId, targetKey: doc.targetKey, targetLabel: doc.targetLabel, desired: missing ? "present" : "absent", issue: doc.issue, targetIssue: doc.targetIssue }]))
    } else if (doc.kind === "sub_issue") {
        if (missing) await unlinkChildren(epicId, [doc.taskId], actorId)
        else {
            const { epic } = await loadEpic(epicId)
            const external = parseBlockerKey(doc.taskId)
            const taskId = external?.kind === "issue" ? (await importIssue(external, { openColumnId: epic.columnKey }, actorId)).taskId : doc.taskId
            await linkChildren(epicId, [taskId], actorId, { transfer: true })
            if (taskId !== doc.taskId) await TaskRelationSync.deleteOne({ key })
        }
    } else {
        const current = (await listDependencies(doc.taskId)).map((item) => item.blockerKey)
        await applyTaskLinks(doc.taskId, { blockers: missing ? current.filter((item) => item !== doc.targetKey) : [...current, doc.targetKey] }, actorId)
    }
    await publishEpicUpdated(epicId, "sync")
    return getEpic(epicId)
}

/** Uma relação recém-gravada é enviada logo depois da resposta; a rotina só pega a que ficou para trás. */
const PENDING_GRACE_MS = 60_000

/** Rotina `epics-sync`: reenvia falhas, detecta divergências e atualiza as entregas que faltam comprovar. */
export async function runEpicsSync(): Promise<string> {
    await dbConnect()
    const now = Date.now()
    const audits = await deliverPendingExceptionAudits().catch((error: unknown) => {
        logger.warn({ err: error }, "[epicos] Registros de exceção ainda não entregues à auditoria")
        return 0
    })
    const due = await TaskRelationSync.find({ $or: [{ status: "error", nextAttemptAt: { $lte: new Date(now) } }, { status: "pending", updatedAt: { $lte: new Date(now - PENDING_GRACE_MS) } }] }).select({ key: 1 }).lean()
    const { sent, failed } = await pushRelations(due.map((doc) => doc.key))
    const epicIds = (await Epic.find({ status: "active" }).select({ taskId: 1 }).lean()).map((epic) => epic.taskId)
    const blocked = [...new Set((await TaskDependency.find({ parked: null }).select({ taskId: 1 }).lean()).map((item) => item.taskId))]
    const standalone = blocked.length ? (await DevTask.find({ _id: { $in: blocked }, epicId: null, archived: { $ne: true } }).select({ _id: 1 }).lean()).map((task) => String(task._id)) : []
    const compared = await compareEpics(epicIds, standalone)
    const deliveries = await refreshDeliveries(await pendingDeliveryKeys())
    const parts = [`${epicIds.length} épico(s) conferido(s)`, `${sent} relação(ões) enviada(s)`, `${deliveries.checked} entrega(s) consultada(s)`]
    if (audits) parts.push(`${audits} registro(s) de exceção entregue(s) à auditoria`)
    if (failed) parts.push(`${failed} envio(s) com falha`)
    if (deliveries.failed) parts.push(`${deliveries.failed} entrega(s) sem resposta`)
    if (compared.error) parts.push(`comparação com falha: ${compared.error}`)
    return parts.join("; ")
}
