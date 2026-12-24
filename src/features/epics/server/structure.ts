import { createHash } from "node:crypto"
import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { TaskDependency, type IStructureLink, type IStructurePlan, type IStructureStep, type ITaskDependency } from "@/lib/db/models/Epic"
import { publishTasksUpdated, TASK_AUDIT_ENTITY } from "@/features/tasks/server/service"
import { EPIC_ERROR, TASK_MAX_BLOCKERS } from "../constants"
import type { DependencyEdge } from "../dependency-graph"
import { parseBlockerKey, taskKey } from "../keys"
import { assertChildCapacity, assertOrigins, epicLabel, loadActiveEpic, nextChildOrder, writeMembership } from "./children"
import { refreshDeliveriesLater, refreshEpicDeliveriesLater } from "./deliveries"
import { deliverExceptionAudits, diffBlockers, recordAuditOnce, resolveBlockers, type ResolvedBlocker } from "./dependencies"
import { publishDependenciesUpdated, publishEpicUpdated, wakeQueues } from "./events"
import { assertLinkChange, loadLinkGraph } from "./graph"
import { withLinksLock } from "./lock"
import { pushRelationsLater, wantRelations, type RelationWish } from "./relation-sync"

/** Edição estrutural do grafo (OPE-273): vínculos e dependências conferidos e gravados de uma vez, com retomada. */

type RevisionLink = Pick<IStructureLink, "id" | "blockerKey" | "exceptionAt">

const linkToken = (link: RevisionLink) => `${link.blockerKey}@${link.id}@${link.exceptionAt ?? ""}`
const linksToken = (links: readonly RevisionLink[]) => links.map(linkToken).sort().join(",")

/**
 * Impressão da estrutura editável: as filhas e o que cada uma espera. Uma dependência recriada ou com outra exceção conta como
 * mudança; progresso, ordem e posição não entram.
 */
export function structureRevision(childIds: readonly string[], dependencies: ReadonlyMap<string, readonly { id: string; blockerKey: string; exception: { at: Date | string } | null }[]>): string {
    const lines = [...childIds].sort().map((id) => `${id}<${linksToken((dependencies.get(id) ?? []).map((item) => ({ ...item, exceptionAt: item.exception ? new Date(item.exception.at).getTime() : null })))}`)
    return createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 24)
}

type StoredDependency = ITaskDependency & { id: string }

async function dependenciesOf(taskIds: readonly string[]): Promise<Map<string, StoredDependency[]>> {
    const docs = await TaskDependency.find({ taskId: { $in: [...taskIds] } }).sort({ createdAt: 1 }).lean()
    const map = new Map<string, StoredDependency[]>()
    for (const doc of docs) map.set(doc.taskId, [...(map.get(doc.taskId) ?? []), { ...doc, id: String(doc._id) }])
    return map
}

const toLink = (item: StoredDependency): IStructureLink => ({ id: item.id, blockerKey: item.blockerKey, label: item.blockerLabel, exceptionAt: item.exception ? new Date(item.exception.at).getTime() : null })

const structureChanged = () => new DomainError(409, "A estrutura do épico mudou enquanto você editava. Reveja o rascunho sobre a versão atual.", EPIC_ERROR.structureChanged)

/** Recusa a edição feita sobre uma estrutura que já mudou. `created`: tarefas criadas pela própria operação. */
export async function assertStructureRevision(epicId: string, revision: string, created: readonly string[] = []): Promise<void> {
    const own = new Set(created)
    const childIds = (await DevTask.find({ epicId }).select({ _id: 1 }).lean()).map((task) => String(task._id)).filter((id) => !own.has(id))
    if (structureRevision(childIds, await dependenciesOf(childIds)) !== revision) throw structureChanged()
}

/** Diferença pedida para uma tarefa do épico (e não a lista inteira): o que outra pessoa mudou nela é preservado. */
export interface DependencyChange {
    taskId: string
    added: readonly string[]
    removed: readonly string[]
}

export interface StructureRequest {
    revision: string
    /** Tarefas criadas pela própria operação antes deste passo. */
    created: readonly string[]
    changes: readonly DependencyChange[]
    /** Tarefas que entram no épico, com a origem confirmada (`null` = avulsa) e o que muda nos pré-requisitos delas. */
    joining: readonly (DependencyChange & { from: string | null })[]
}

/** Confere o resultado final (na trava) e monta as gravações, sem gravar nada. */
async function planStructure(epicId: string, { revision, created, changes, joining }: StructureRequest, resolved: ReadonlyMap<string, ResolvedBlocker>): Promise<IStructurePlan> {
    await loadActiveEpic(epicId)
    await assertStructureRevision(epicId, revision, created)
    const ids = [...changes, ...joining].map((item) => item.taskId)
    const tasks = new Map((await DevTask.find({ _id: { $in: ids } }).select({ code: 1, kind: 1, epicId: 1 }).lean()).map((task) => [String(task._id), task]))
    if (changes.some((change) => tasks.get(change.taskId)?.epicId !== epicId)) throw new DomainError(409, "Uma das tarefas não faz mais parte deste épico", EPIC_ERROR.childInvalid)
    if (joining.some((item) => !tasks.has(item.taskId))) throw new DomainError(400, "Uma das tarefas não existe mais", EPIC_ERROR.childInvalid)
    const entering = joining.map((item) => tasks.get(item.taskId)!)
    const nested = entering.filter((task) => task.kind === "epic")
    if (nested.length) throw new DomainError(400, `${nested.map((task) => task.code).join(", ")}: um épico não pode ficar dentro de outro`, EPIC_ERROR.childInvalid)
    assertOrigins(entering, Object.fromEntries(joining.map((item) => [item.taskId, item.from])))
    for (const from of new Set(joining.flatMap((item) => (item.from ? [item.from] : [])))) await loadActiveEpic(from)
    await assertChildCapacity(epicId, joining.length)

    const current = await dependenciesOf(ids)
    const diffs = [...changes, ...joining].map((change) => {
        const task = tasks.get(change.taskId)!
        const before = current.get(change.taskId) ?? []
        const gone = new Set(change.removed)
        const next = [...before.filter((item) => !gone.has(item.blockerKey)), ...change.added.map((key) => resolved.get(key)!)]
        const diff = diffBlockers(change.taskId, before, [...new Map(next.map((item) => [item.blockerKey, item])).values()])
        if (before.length + diff.added.length - diff.removed.length > TASK_MAX_BLOCKERS) throw new DomainError(400, `${task.code}: no máximo ${TASK_MAX_BLOCKERS} dependências por tarefa`, EPIC_ERROR.dependencyInvalid)
        return { id: change.taskId, task, before, diff }
    })
    const memberships = joining.map((item) => ({ child: taskKey(item.taskId), epic: taskKey(epicId) }))
    await assertLinkChange(await loadLinkGraph(), { memberships, added: diffs.flatMap((item) => item.diff.addedEdges), removed: diffs.flatMap((item) => item.diff.removedEdges) })

    const first = joining.length ? await nextChildOrder(epicId) : 0
    const only = ({ blockerKey, blockerTaskId, blockerIssue, blockerLabel }: ResolvedBlocker): ResolvedBlocker => ({ blockerKey, blockerTaskId, blockerIssue, blockerLabel })
    return {
        at: new Date(),
        written: false,
        tasks: diffs.map(({ id, task, before }) => ({ id, code: task.code, epicId: task.epicId ?? null, links: before.map(toLink), auditId: new Types.ObjectId().toHexString() })),
        // Inclusões, filiação e só então remoções: no meio do caminho há bloqueios a mais, nunca uma tarefa liberada antes da hora.
        steps: [
            ...diffs.flatMap(({ id, diff }) => diff.added.map((item): IStructureStep => ({ type: "add", taskId: id, dependencyId: new Types.ObjectId().toHexString(), blocker: only(item) }))),
            ...joining.map((item, index): IStructureStep => ({ type: "join", taskId: item.taskId, from: item.from, order: first + index })),
            ...diffs.flatMap(({ id, diff }) => diff.removed.map((item): IStructureStep => ({ type: "remove", taskId: id, dependencyId: (item as StoredDependency).id, blocker: only(item) }))),
        ],
    }
}

async function write(epicId: string, steps: readonly IStructureStep[]): Promise<void> {
    for (const step of steps) {
        if (step.type === "add") await TaskDependency.insertMany([{ _id: step.dependencyId, taskId: step.taskId, ...step.blocker, exception: null }])
        else if (step.type === "join") await writeMembership(step.taskId, epicId, step.order)
        else await TaskDependency.deleteOne({ _id: step.dependencyId })
    }
}

interface CurrentState {
    /** Épico de cada tarefa que ainda existe. */
    epicOf: Map<string, string | null>
    links: Map<string, StoredDependency[]>
}

async function currentState(plan: IStructurePlan): Promise<CurrentState> {
    const ids = plan.tasks.map((task) => task.id)
    const [tasks, links] = await Promise.all([DevTask.find({ _id: { $in: ids } }).select({ epicId: 1 }).lean(), dependenciesOf(ids)])
    return { epicOf: new Map(tasks.map((task) => [String(task._id), task.epicId ?? null])), links }
}

/** Gravações do plano que já estão no banco (as desta operação, reconhecidas pelo id da dependência). */
function appliedSteps(epicId: string, plan: IStructurePlan, state: CurrentState): IStructureStep[] {
    const stored = new Set([...state.links.values()].flat().map((item) => item.id))
    return plan.steps.filter((step) => (step.type === "join" ? state.epicOf.get(step.taskId) === epicId : stored.has(step.dependencyId) === (step.type === "add")))
}

/** Na retomada, o banco precisa estar exatamente como a própria operação o deixou, e o que falta ainda precisa ser válido. */
async function assertResumable(epicId: string, plan: IStructurePlan, applied: readonly IStructureStep[], state: CurrentState): Promise<void> {
    if (applied.some((step, index) => step !== plan.steps[index])) throw structureChanged()
    for (const task of plan.tasks) {
        const own = applied.filter((step) => step.taskId === task.id)
        const removed = new Set(own.flatMap((step) => (step.type === "remove" ? [step.dependencyId] : [])))
        const links = [...task.links.filter((link) => !removed.has(link.id)), ...own.flatMap((step) => (step.type === "add" ? [{ id: step.dependencyId, blockerKey: step.blocker.blockerKey, exceptionAt: null }] : []))]
        const epic = own.some((step) => step.type === "join") ? epicId : task.epicId
        if (state.epicOf.get(task.id) !== epic || linksToken((state.links.get(task.id) ?? []).map(toLink)) !== linksToken(links)) throw structureChanged()
    }
    const pending = plan.steps.slice(applied.length)
    const joins = pending.filter((step) => step.type === "join")
    for (const id of new Set([epicId, ...joins.flatMap((step) => (step.from ? [step.from] : []))])) await loadActiveEpic(id)
    await assertChildCapacity(epicId, joins.length)
    const edges = (type: "add" | "remove") => pending.flatMap((step): DependencyEdge[] => (step.type !== "join" && step.type === type ? [{ blocked: taskKey(step.taskId), blocker: step.blocker.blockerKey }] : []))
    await assertLinkChange(await loadLinkGraph(), { memberships: joins.map((step) => ({ child: taskKey(step.taskId), epic: taskKey(epicId) })), added: edges("add"), removed: edges("remove") })
}

/**
 * Efeitos do que foi gravado. Pode repetir: o estado desejado no GitHub é o do banco agora (e não o do plano, que alguém pode
 * ter mudado depois) e cada registro de auditoria tem id fixo.
 */
async function settle(epicId: string, plan: IStructurePlan, applied: readonly IStructureStep[], actorId: string): Promise<void> {
    if (!applied.length) return
    const epicIds = [...new Set([epicId, ...applied.flatMap((step) => (step.type === "join" && step.from ? [step.from] : []))])]
    const roots = new Map((await DevTask.find({ _id: { $in: epicIds } }).select({ code: 1, title: 1 }).lean()).map((root) => [String(root._id), root]))
    const relations = await withLinksLock(async () => {
        const state = await currentState(plan)
        const wishes = applied.flatMap((step): RelationWish[] => {
            // Tarefa excluída no intervalo: a exclusão já cuidou das relações dela.
            if (!state.epicOf.has(step.taskId)) return []
            if (step.type === "join") return [step.from, epicId].flatMap((id): RelationWish[] => (id ? [{ kind: "sub_issue", taskId: step.taskId, targetKey: taskKey(id), targetLabel: roots.get(id)?.code ?? "", desired: state.epicOf.get(step.taskId) === id ? "present" : "absent" }] : []))
            const { blockerKey, blockerLabel } = step.blocker
            if (parseBlockerKey(blockerKey)?.kind === "deleted") return []
            const present = (state.links.get(step.taskId) ?? []).some((item) => item.blockerKey === blockerKey)
            return [{ kind: "blocked_by", taskId: step.taskId, targetKey: blockerKey, targetLabel: blockerLabel, desired: present ? "present" : "absent" }]
        })
        return wantRelations(wishes)
    })
    const label = (id: string | null) => (id && roots.get(id) ? epicLabel(roots.get(id)!) : null)
    for (const task of plan.tasks) {
        const own = applied.filter((step) => step.taskId === task.id)
        if (!own.length) continue
        const removed = new Set(own.flatMap((step) => (step.type === "remove" ? [step.dependencyId] : [])))
        const names = (labels: readonly string[]) => labels.join(", ") || null
        const after = [...task.links.filter((link) => !removed.has(link.id)).map((link) => link.label), ...own.flatMap((step) => (step.type === "add" ? [step.blocker.blockerLabel] : []))]
        const joined = own.find((step) => step.type === "join")
        const linked = own.some((step) => step.type !== "join")
        await recordAuditOnce({
            id: task.auditId,
            timestamp: plan.at,
            userId: actorId,
            entidade: TASK_AUDIT_ENTITY,
            entidadeId: task.id,
            acao: AcaoAuditoria.ATUALIZAR,
            antes: { codigo: task.code, ...(joined ? { epico: label(joined.from) } : {}), ...(linked ? { dependencias: names(task.links.map((link) => link.label)) } : {}) },
            depois: { codigo: task.code, ...(joined ? { epico: label(epicId) } : {}), ...(linked ? { dependencias: names(after) } : {}) },
        })
    }
    const idsOf = (...types: IStructureStep["type"][]) => [...new Set(applied.filter((step) => types.includes(step.type)).map((step) => step.taskId))]
    const joined = idsOf("join")
    pushRelationsLater(relations)
    refreshDeliveriesLater(applied.flatMap((step) => (step.type === "add" ? [step.blocker.blockerKey] : [])))
    await publishDependenciesUpdated(idsOf("add", "remove"))
    for (const id of epicIds) await publishEpicUpdated(id, joined.length ? "children" : "updated")
    if (joined.length) {
        await publishTasksUpdated(joined)
        refreshEpicDeliveriesLater(epicId)
    }
    wakeQueues(idsOf("remove"))
}

/**
 * Aplica a edição numa só passagem pela trava. O plano é guardado (`store`) antes da primeira gravação; numa retomada (`saved`)
 * só continua se ninguém mexeu nas tarefas dele. Se alguém mexeu, entrega os efeitos do que entrou e recusa o resto.
 */
export async function applyStructure(epicId: string, request: StructureRequest, actorId: string, saved: IStructurePlan | null, store: (plan: IStructurePlan | null) => Promise<void>): Promise<void> {
    const requested = saved ? [] : [...new Set([...request.changes, ...request.joining].flatMap((change) => change.added))]
    const resolved = new Map(await Promise.all(requested.map(async (key) => [key, (await resolveBlockers([key]))[0]!] as const)))
    const result = await withLinksLock(async () => {
        if (saved?.written) return { plan: saved, applied: saved.steps, conflict: null }
        let plan = saved
        let applied: IStructureStep[] = []
        if (plan) {
            const state = await currentState(plan)
            applied = appliedSteps(epicId, plan, state)
            try {
                await assertResumable(epicId, plan, applied, state)
            } catch (error) {
                if (!(error instanceof DomainError)) throw error
                return { plan, applied, conflict: error }
            }
        } else {
            plan = await planStructure(epicId, request, resolved)
            // Antes de qualquer gravação do lote: se a auditoria falhar, nada da edição entrou.
            const leaving = plan.steps.flatMap((step) => (step.type === "remove" ? [step.dependencyId] : []))
            if (leaving.length) await deliverExceptionAudits(await TaskDependency.find({ _id: { $in: leaving } }).lean())
            await store(plan)
        }
        await write(epicId, plan.steps.slice(applied.length))
        await store({ ...plan, written: true })
        return { plan, applied: plan.steps, conflict: null }
    })
    await settle(epicId, result.plan, result.applied, actorId)
    if (!result.conflict) return
    await store(null)
    throw result.conflict
}
