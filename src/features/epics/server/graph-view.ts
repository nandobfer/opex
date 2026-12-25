import { AgenticWorkbench, type IAgenticWorkbench } from "@/lib/db/models/Agentic"
import { DevTask } from "@/lib/db/models/DevTask"
import { TaskDependency, TaskRelationSync, type ITaskRelationSync } from "@/lib/db/models/Epic"
import { asAgenticFlow } from "@/features/agentic/logic"
import { loadEvolution } from "@/features/prognostic-agent/server/evolution"
import { slotQueuePositions } from "@/features/agentic/server/slots"
import { workbenchActivity, WORKBENCH_ACTIVITY_FIELDS } from "@/features/agentic/server/workbench-activity"
import { projectEdges, type DependencyLink } from "../graph/project"
import type { EpicGraphDto, GraphNodeDto, GraphWorkbenchDto } from "../graph/types"
import { blockedByRelationKey, linkVersion, parseBlockerKey, taskKey } from "../keys"
import { countsInProgress } from "../progress"
import type { DependencyStateDto } from "../types"
import { dependencyStatesFor, toTaskRef } from "./gate"
import { relationState } from "./relation-sync"
import { childSync, epicDivergences, loadContext, loadEpicData, toSummary, type EpicContext, type EpicData } from "./service"
import { loadNodeStates, type LeanTask, type NodeState } from "./states"
import { structureRevision } from "./structure"

/**
 * Leitura do grafo (OPE-273). Só o banco local, em lote para todos os épicos pedidos: o número de consultas não cresce com
 * o de nós. Prontidão, provas e progresso são os da E01.
 */

type QueuePlacements = Awaited<ReturnType<typeof import("@/features/agentic/server/queue").queuePlacements>>

export interface EpicGraphData extends Omit<EpicGraphDto, "evolution"> {
    /** Última mudança em qualquer tarefa ou mesa do épico. */
    lastActivityAt: string | null
}

interface GraphSources {
    context: EpicContext
    /** Situação de todos os nós, inclusive os de fora dos épicos. */
    states: Map<string, NodeState>
    dependencies: Map<string, DependencyStateDto[]>
    /** Nó de um épico → tarefas de fora que dependem dele. */
    dependents: Map<string, string[]>
    relations: Map<string, ITaskRelationSync>
    workbenches: Map<string, GraphWorkbenchDto>
    epicRoots: Map<string, { id: string; code: string; title: string }>
    queue: QueuePlacements
}

/** O cartão mostra uma linha; o texto inteiro fica no painel. */
const SUMMARY_LIMIT = 160

const isoOrNull = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null)

function toWorkbench(doc: IAgenticWorkbench, slots: ReadonlyMap<string, number>): GraphWorkbenchDto {
    const activity = workbenchActivity(doc, slots.get(String(doc._id)) ?? null)
    const finished = activity.stage === "done" && !activity.waitingSlot
    return {
        ...activity,
        ...(finished ? { running: false, waitingFor: null } : {}),
        id: String(doc._id),
        centralId: doc.centralId,
        error: doc.error ?? null,
        previewUrl: doc.previewUrl ?? null,
        pr: doc.pr ? { number: doc.pr.number, url: doc.pr.url, state: doc.pr.state } : null,
        flow: asAgenticFlow(doc.agenticFlow),
        startedAt: isoOrNull(doc.startedAt),
        turnStartedAt: isoOrNull(doc.turnStartedAt),
        updatedAt: new Date(doc.updatedAt).toISOString(),
    }
}

const taskIdOf = (key: string): string | null => {
    const ref = parseBlockerKey(key)
    return ref?.kind === "task" ? ref.id : null
}

async function loadSources(items: readonly EpicData[]): Promise<GraphSources> {
    const context = await loadContext(items)
    const ownKeys = new Set(items.flatMap((item) => [taskKey(String(item.root._id)), ...item.children.map((child) => taskKey(String(child._id)))]))
    const dependentLinks = ownKeys.size ? await TaskDependency.find({ blockerKey: { $in: [...ownKeys] } }).select({ taskId: 1, blockerKey: 1 }).lean() : []
    const dependents = new Map<string, string[]>()
    for (const link of dependentLinks) dependents.set(link.blockerKey, [...(dependents.get(link.blockerKey) ?? []), link.taskId])

    const blockerKeys = [...context.dependencies.values()].flat().map((dependency) => dependency.blockerKey)
    const extraKeys = [...new Set([...blockerKeys, ...dependentLinks.map((link) => taskKey(link.taskId))])].filter((key) => !ownKeys.has(key))
    const extraIds = extraKeys.flatMap((key) => taskIdOf(key) ?? [])
    const [extraStates, extraDependencies, extraRelations] = await Promise.all([
        loadNodeStates(extraKeys),
        dependencyStatesFor(extraIds),
        extraIds.length ? TaskRelationSync.find({ kind: "blocked_by", taskId: { $in: extraIds } }).lean() : [],
    ])
    const states = new Map([...extraStates, ...context.states])

    // Só as tarefas que aparecem no grafo (a situação de um épico externo traz também as filhas dele).
    const taskIds = [...ownKeys, ...extraKeys].flatMap((key) => taskIdOf(key) ?? [])
    const tasks = taskIds.flatMap((id) => states.get(taskKey(id))?.task ?? [])
    const epicIds = [...new Set(tasks.flatMap((task) => task.epicId ?? []))]
    const [docs, slots, roots, queue] = await Promise.all([
        AgenticWorkbench.find({ taskId: { $in: taskIds } })
            .select({ taskId: 1, centralId: 1, error: 1, previewUrl: 1, pr: 1, agenticFlow: 1, startedAt: 1, turnStartedAt: 1, updatedAt: 1, ...WORKBENCH_ACTIVITY_FIELDS })
            .lean(),
        slotQueuePositions(),
        epicIds.length ? DevTask.find({ _id: { $in: epicIds } }).select({ code: 1, title: 1 }).lean() : [],
        // Sob demanda: a fila carrega o fluxo inteiro das mesas.
        import("@/features/agentic/server/queue").then(({ queuePlacements }) => queuePlacements([...new Set(tasks.map((task) => task.projectId))])),
    ])
    return {
        context,
        states,
        dependencies: new Map([...extraDependencies, ...context.dependencies]),
        dependents,
        relations: new Map([...(extraRelations as ITaskRelationSync[]).map((item) => [item.key, item] as const), ...context.relations]),
        workbenches: new Map((docs as unknown as IAgenticWorkbench[]).map((doc) => [doc.taskId, toWorkbench(doc, slots)])),
        epicRoots: new Map(roots.map((root) => [String(root._id), { id: String(root._id), code: root.code, title: root.title }])),
        queue,
    }
}

const emptyNode = (key: string, label: string, title: string): GraphNodeDto => ({
    key,
    kind: "external",
    label,
    title,
    summary: null,
    task: null,
    issue: null,
    epic: null,
    projectId: null,
    projectName: null,
    repo: null,
    priority: null,
    taskType: null,
    order: 0,
    concluded: false,
    cancelled: false,
    archived: false,
    delivered: false,
    counted: false,
    pr: null,
    workbench: null,
    queue: null,
    estimateHours: null,
    blockers: [],
    sync: "none",
    syncError: null,
})

const pendingBlockers = (dependencies: readonly DependencyStateDto[] | undefined): GraphNodeDto["blockers"] => (dependencies ?? []).filter((item) => !item.satisfied).map((item) => ({ key: item.blockerKey, label: item.label, message: item.message ?? "" }))

const issueOf = (state: NodeState | undefined): GraphNodeDto["issue"] => (state?.issue ? { repo: state.issue.repo, number: state.issue.number, url: state.issue.url, state: state.issue.state } : null)

function taskNode(task: LeanTask, kind: GraphNodeDto["kind"], sources: GraphSources): GraphNodeDto {
    const id = String(task._id)
    const key = taskKey(id)
    const state = sources.states.get(key)
    const executable = kind !== "epic" && task.kind !== "epic"
    return {
        ...emptyNode(key, task.code, task.title),
        kind,
        summary: task.summary?.slice(0, SUMMARY_LIMIT) || null,
        task: toTaskRef(task),
        issue: issueOf(state),
        epic: kind !== "external" ? null : task.kind === "epic" ? { id, code: task.code, title: task.title } : ((task.epicId && sources.epicRoots.get(task.epicId)) || null),
        projectId: task.projectId,
        projectName: state?.project?.name ?? null,
        repo: state?.project?.repo ?? null,
        priority: task.priority,
        taskType: task.taskType ?? null,
        order: task.epicOrder ?? 0,
        concluded: state?.concluded ?? false,
        cancelled: state?.cancelled ?? false,
        archived: task.archived === true,
        delivered: state?.proof.delivered ?? false,
        pr: state?.proof.pr ?? null,
        workbench: executable ? (sources.workbenches.get(id) ?? null) : null,
        queue: executable ? (sources.queue.get(id) ?? null) : null,
        estimateHours: task.estimate?.hours ?? null,
        blockers: executable ? pendingBlockers(sources.dependencies.get(id)) : [],
    }
}

function externalNode(key: string, dependency: DependencyStateDto | undefined, sources: GraphSources): GraphNodeDto {
    const state = sources.states.get(key)
    if (state?.task) return taskNode(state.task, "external", sources)
    const label = dependency?.label ?? key
    if (!state) return emptyNode(key, label, "Tarefa excluída")
    return { ...emptyNode(key, label, dependency?.issue?.title || label), issue: issueOf(state), repo: state.issue?.repo ?? null, projectName: state.project?.name ?? null, cancelled: state.cancelled, delivered: state.proof.delivered, pr: state.proof.pr }
}

function linkOf(dependency: DependencyStateDto, sources: GraphSources): DependencyLink {
    const target = taskKey(dependency.taskId)
    const relation = sources.relations.get(blockedByRelationKey(dependency.taskId, dependency.blockerKey))
    const hasIssues = Boolean(sources.states.get(target)?.issue && sources.states.get(dependency.blockerKey)?.issue)
    return {
        source: dependency.blockerKey,
        target,
        satisfied: dependency.satisfied,
        via: dependency.via,
        reason: dependency.reason,
        message: dependency.message,
        exception: dependency.exception,
        version: linkVersion(dependency.id, dependency.exception?.at ?? null),
        sync: relationState(relation, hasIssues),
        syncError: relation?.error ?? null,
    }
}

function buildGraph(item: EpicData, sources: GraphSources): EpicGraphData {
    const { context } = sources
    const epicId = String(item.root._id)
    const rootKey = taskKey(epicId)
    const childIds = item.children.map((child) => String(child._id))
    const ownKeys = new Set([rootKey, ...childIds.map(taskKey)])

    const incoming = childIds.flatMap((id) => sources.dependencies.get(id) ?? [])
    const outgoingIds = [...new Set([...ownKeys].flatMap((key) => sources.dependents.get(key) ?? []))].filter((id) => !ownKeys.has(taskKey(id)))
    const outgoing = outgoingIds.flatMap((id) => (sources.dependencies.get(id) ?? []).filter((dependency) => ownKeys.has(dependency.blockerKey)))

    const externals = new Map<string, DependencyStateDto | undefined>()
    for (const dependency of incoming) if (!ownKeys.has(dependency.blockerKey) && !externals.has(dependency.blockerKey)) externals.set(dependency.blockerKey, dependency)
    // Dependência de uma tarefa que não existe mais não vira nó.
    for (const id of outgoingIds) if (sources.states.has(taskKey(id)) && !externals.has(taskKey(id))) externals.set(taskKey(id), undefined)

    const root = taskNode(item.root, "epic", sources)
    const nodes: GraphNodeDto[] = [
        root,
        ...item.children.map((child): GraphNodeDto => {
            const node = taskNode(child, "delivery", sources)
            return { ...node, counted: countsInProgress(node), ...childSync(child, epicId, context) }
        }),
        ...[...externals].map(([key, dependency]) => externalNode(key, dependency, sources)),
    ]
    const activity = [item.root, ...item.children].map((task) => new Date(task.updatedAt).getTime()).concat(childIds.flatMap((id) => sources.workbenches.get(id)?.updatedAt ?? []).map((at) => new Date(at).getTime())).filter(Number.isFinite)
    return {
        epic: { ...toSummary(item, context), repo: root.repo, projectName: root.projectName, issue: root.issue },
        nodes,
        edges: projectEdges(
            rootKey,
            nodes,
            [...incoming, ...outgoing].map((dependency) => linkOf(dependency, sources)),
        ),
        divergences: epicDivergences(item, context),
        structureRevision: structureRevision(childIds, sources.dependencies),
        fetchedAt: new Date().toISOString(),
        lastActivityAt: activity.length ? new Date(Math.max(...activity)).toISOString() : null,
    }
}

/** Grafos de vários épicos com uma só carga. */
export async function buildEpicGraphs(items: readonly EpicData[]): Promise<EpicGraphData[]> {
    if (!items.length) return []
    const sources = await loadSources(items)
    return items.map((item) => buildGraph(item, sources))
}

export async function getEpicGraph(epicId: string): Promise<EpicGraphDto> {
    const item = await loadEpicData(epicId)
    // Na mesma resposta: a tarefa aprovada nunca aparece antes da análise que a originou.
    const [[graph], evolution] = await Promise.all([buildEpicGraphs([item]), loadEvolution(epicId, item.children.map((child) => String(child._id)))])
    const { lastActivityAt: _, ...dto } = graph!
    return { ...dto, evolution }
}
