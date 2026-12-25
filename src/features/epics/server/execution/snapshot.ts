import { AgenticCentral, AgenticWorkbench } from "@/lib/db/models/Agentic"
import { EpicDispatch } from "@/lib/db/models/EpicExecution"
import { Epic, type IEpicExecution } from "@/lib/db/models/Epic"
import { PrognosticProposal } from "@/lib/db/models/Prognostic"
import { parseCentralConfig, resolveCentralColumns } from "@/features/agentic/logic"
import { loadAgenticSettings } from "@/features/agentic/server/settings"
import { executionOf, ineligibleReason, type EligibilityInput, type IneligibleReason } from "../../execution/eligibility"
import { planEpic, type PlanningNode } from "../../graph/planning"
import type { WaveEdge } from "../../graph/waves"
import { taskKey } from "../../keys"
import { countsInProgress } from "../../progress"
import { dependencyStatesFor } from "../gate"
import { loadEpicData, type EpicData } from "../service"
import { loadNodeStates, type LeanTask } from "../states"
import { occupiesLimit, type LeanDispatch } from "./dispatches"

/**
 * Retrato do épico para decidir a execução: só o banco local, para poder rodar dentro da trava. A tela, a reconciliação e
 * os comandos partem dele, então a elegibilidade e a ordem são as mesmas em todos.
 */

export interface CentralTarget {
    centralId: string | null
    queueColumn: string | null
    /** Mesas ao mesmo tempo na central. */
    limit: number
    problem: EligibilityInput["centralProblem"]
}

export interface ChildSnapshot {
    id: string
    task: LeanTask
    node: PlanningNode
    cancelled: boolean
    blocked: boolean
    /** Tinha pré-requisito e ele foi entregue. */
    unlocked: boolean
    /** Merge que comprova a entrega. */
    mergedAt: string | null
    workbench: { id: string; stage: string } | null
    central: CentralTarget
    /** Encaminhamento mais recente. */
    dispatch: LeanDispatch | null
    ineligible: IneligibleReason | null
}

export interface ExecutionSnapshot extends EpicData {
    execution: IEpicExecution
    children: LeanTask[]
    items: ChildSnapshot[]
    /** Dependências entre as entregas e das externas para elas. */
    edges: WaveEdge[]
    /** Na fila ou parados depois das tentativas, inclusive de tarefas que já saíram do épico. */
    open: LeanDispatch[]
    /** Podem começar agora, na ordem recomendada. */
    eligible: ChildSnapshot[]
    running: number
    /** Encaminhadas que ainda vão abrir mesa (a bloqueada na fila e a de central indisponível não reservam posição). */
    queued: number
}

const NO_CENTRAL: CentralTarget = { centralId: null, queueColumn: null, limit: 0, problem: "no_central" }

export async function centralsByProject(projectIds: readonly string[]): Promise<Map<string, CentralTarget>> {
    if (!projectIds.length) return new Map()
    const [docs, { settings }] = await Promise.all([AgenticCentral.find({ projectId: { $in: [...new Set(projectIds)] } }).select({ projectId: 1, config: 1 }).lean(), loadAgenticSettings()])
    return new Map(
        docs.map((doc): [string, CentralTarget] => {
            const config = parseCentralConfig(doc.config)
            const queueColumn = resolveCentralColumns(settings.columns, config.columns).queue || null
            return [doc.projectId, { centralId: String(doc._id), queueColumn, limit: config.maxConcurrent, problem: !config.enabled ? "central_disabled" : !queueColumn ? "no_queue" : null }]
        }),
    )
}

/** Situação do último encaminhamento para a elegibilidade. Mesa aberta pela automação e excluída conta como retirada. */
function lastDispatchOf(dispatch: LeanDispatch | null, runId: string | null, hasWorkbench: boolean): EligibilityInput["lastDispatch"] {
    if (dispatch?.status === "failed") return "failed"
    if (!dispatch || !runId || dispatch.runId !== runId) return null
    if (dispatch.status === "withdrawn" || (dispatch.status === "started" && !hasWorkbench)) return "withdrawn"
    return null
}

export async function loadExecutionSnapshot(epicId: string): Promise<ExecutionSnapshot> {
    const data = await loadEpicData(epicId)
    const execution = executionOf(data.epic)
    const ids = data.children.map((child) => String(child._id))
    const [states, dependencies, docs, own, orphans, centrals, retained] = await Promise.all([
        loadNodeStates(ids.map(taskKey)),
        dependencyStatesFor(ids),
        ids.length ? AgenticWorkbench.find({ taskId: { $in: ids } }).select({ taskId: 1, stage: 1, runState: 1, pendingTurn: 1, restart: 1 }).lean() : [],
        ids.length ? EpicDispatch.find({ epicId, taskId: { $in: ids } }).sort({ createdAt: 1 }).lean() : [],
        EpicDispatch.find({ epicId, status: { $in: ["queued", "failed"] } }).lean(),
        centralsByProject(data.children.map((child) => child.projectId)),
        // Aprovar uma proposta não inicia nada: a tarefa espera a liberação do dono, mesmo com o épico em execução.
        ids.length ? PrognosticProposal.find({ createdTaskId: { $in: ids }, releasedAt: null }).select({ createdTaskId: 1 }).lean() : [],
    ])
    const awaitingRelease = new Set(retained.map((proposal) => proposal.createdTaskId))
    const workbenches = new Map(docs.map((doc) => [doc.taskId, doc]))
    const latest = new Map((own as LeanDispatch[]).map((dispatch) => [dispatch.taskId, dispatch]))

    const items = data.children.map((task): ChildSnapshot => {
        const id = String(task._id)
        const state = states.get(taskKey(id))
        const workbench = workbenches.get(id)
        const central = centrals.get(task.projectId) ?? NO_CENTRAL
        const flags = { concluded: state?.concluded ?? false, delivered: state?.proof.delivered ?? false, archived: task.archived === true, cancelled: state?.cancelled ?? false }
        const counted = countsInProgress(flags)
        const blocked = (dependencies.get(id) ?? []).some((dependency) => !dependency.satisfied)
        const unlocked = !blocked && (dependencies.get(id) ?? []).some((dependency) => dependency.via === "delivery" || dependency.via === "epic")
        const dispatch = latest.get(id) ?? null
        return {
            id,
            task,
            node: { key: taskKey(id), label: task.code, kind: "delivery", priority: task.priority, order: task.epicOrder ?? 0, counted, concluded: flags.concluded, delivered: flags.delivered, estimateHours: task.estimate?.hours ?? null },
            cancelled: flags.cancelled,
            blocked,
            unlocked,
            mergedAt: state?.proof.delivered ? state.proof.pr.mergedAt : null,
            workbench: workbench ? { id: String(workbench._id), stage: workbench.stage } : null,
            central,
            dispatch,
            ineligible: ineligibleReason({
                counted,
                concluded: flags.concluded,
                delivered: flags.delivered,
                hasWorkbench: Boolean(workbench),
                inQueue: dispatch?.status === "queued" || (Boolean(central.queueColumn) && central.problem === null && task.columnId === central.queueColumn),
                blocked,
                awaitingRelease: awaitingRelease.has(id),
                centralProblem: central.problem,
                lastDispatch: lastDispatchOf(dispatch, execution.runId, Boolean(workbench)),
            }),
        }
    })

    const edges = [...dependencies.values()].flat().map((dependency): WaveEdge => ({ source: dependency.blockerKey, target: taskKey(dependency.taskId), type: "code_dependency", satisfied: dependency.satisfied, via: dependency.via }))
    const byKey = new Map(items.map((item) => [item.node.key, item]))
    const planning = planEpic(items.map((item) => item.node), edges)
    return {
        ...data,
        execution,
        items,
        edges,
        open: orphans as LeanDispatch[],
        eligible: planning.order.flatMap((key) => {
            const item = byKey.get(key)!
            return item.ineligible === null ? [item] : []
        }),
        running: docs.filter(occupiesLimit).length,
        queued: items.filter((item) => item.dispatch?.status === "queued" && !item.workbench && !item.blocked && !item.central.problem).length,
    }
}

/** Épicos que a rotina conduz: em execução, assistidos ativos (o aviso de entrega liberada também pode ter se perdido) e com cards encaminhados. */
export async function epicsToConduct(): Promise<string[]> {
    const [epics, open] = await Promise.all([Epic.find({ $or: [{ "execution.state": "running" }, { status: "active", "execution.mode": { $nin: ["manual", "automatic"] } }] }).select({ taskId: 1 }).lean(), EpicDispatch.distinct("epicId", { status: { $in: ["queued", "failed"] } })])
    return [...new Set([...epics.map((epic) => epic.taskId), ...(open as string[])])]
}

/** Todas as entregas que contam terminaram com merge comprovado (nunca no épico vazio). */
export function isComplete(snapshot: Pick<ExecutionSnapshot, "items">): boolean {
    const counted = snapshot.items.filter((item) => item.node.counted)
    return counted.length > 0 && counted.every((item) => item.node.concluded && item.node.delivered)
}
