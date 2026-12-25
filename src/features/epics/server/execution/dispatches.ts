import { DomainError } from "@/lib/api/route"
import { AgenticWorkbench, type IAgenticWorkbench } from "@/lib/db/models/Agentic"
import { DevTask } from "@/lib/db/models/DevTask"
import { Epic, type IEpic } from "@/lib/db/models/Epic"
import { EpicDispatch, type IEpicDispatch } from "@/lib/db/models/EpicExecution"
import { PrognosticProposal } from "@/lib/db/models/Prognostic"
import { logger } from "@/lib/logger"
import { publishAppEvent, publishAppEventStrict } from "@/lib/pusher/channels"
import { NOT_OCCUPYING_STAGES } from "@/features/agentic/constants"
import type { TaskAgenticFlow } from "@/features/tasks/constants"
import { DISPATCH_MAX_ATTEMPTS, DISPATCH_RETRY_MS, EPIC_EXECUTION_ERROR, EPIC_EXECUTION_UPDATED_EVENT, HOLD_REASONS, type EpicExecutionChange, type HoldReason } from "../../execution/constants"
import { countsTowardLimit, currentCycle, executionOf } from "../../execution/eligibility"
import { taskKey } from "../../keys"
import { loadNodeStates } from "../states"
import { recordExecutionMetric } from "./telemetry"

/**
 * Encaminhamentos (OPE-274): quem pôs cada card na fila da central. A fila e a abertura da mesa consultam daqui o que o
 * épico segura; o card que o dono arrastou não tem encaminhamento e segue como sempre.
 */

export type LeanDispatch = IEpicDispatch & { _id: unknown }

/** Ainda respondem por um card: na fila ou parado depois das tentativas. */
const OPEN = ["queued", "failed"] as const

export async function publishExecution(epicId: string, kind: EpicExecutionChange): Promise<void> {
    await publishAppEvent(EPIC_EXECUTION_UPDATED_EVENT, { epicId, kind })
}

/** Aviso de entrega liberada. Lança se não saiu: ele só deixa de estar pendente depois de publicado. */
export async function publishReleased(epicId: string, key: string): Promise<void> {
    await publishAppEventStrict(EPIC_EXECUTION_UPDATED_EVENT, { epicId, kind: "released" satisfies EpicExecutionChange, key })
}

/** A mesa ocupa uma posição do limite do épico? */
export const occupiesLimit = (doc: Pick<IAgenticWorkbench, "stage" | "runState"> & { pendingTurn?: unknown; restart?: { status: string } | null }) => countsTowardLimit({ stage: doc.stage, runState: doc.runState, waitingSlot: Boolean(doc.pendingTurn) || doc.restart?.status === "pending" })

/** Mesas do épico que ocupam posição no limite dele. */
export async function runningInEpic(epicId: string): Promise<number> {
    const children = await DevTask.find({ epicId }).select({ _id: 1 }).lean()
    if (!children.length) return 0
    const docs = await AgenticWorkbench.find({ taskId: { $in: children.map((child) => String(child._id)) }, $or: [{ stage: { $nin: [...NOT_OCCUPYING_STAGES] } }, { pendingTurn: { $ne: null } }] })
        .select({ stage: 1, runState: 1, pendingTurn: 1, restart: 1 })
        .lean()
    return docs.filter(occupiesLimit).length
}

/**
 * Tarefas aprovadas numa análise que o dono ainda não liberou, por qualquer caminho até a fila (OPE-278). Fora de um épico a retenção
 * não vale: não haveria onde liberá-la. Durante a criação vale sempre.
 */
async function retainedTasks(taskIds: readonly string[]): Promise<ReadonlySet<string>> {
    const proposals = await PrognosticProposal.find({ createdTaskId: { $in: [...taskIds] }, releasedAt: null }).select({ createdTaskId: 1, status: 1 }).lean()
    if (!proposals.length) return new Set()
    const inEpic = await DevTask.find({ _id: { $in: proposals.map((proposal) => proposal.createdTaskId) }, epicId: { $ne: null } }).select({ _id: 1 }).lean()
    const children = new Set(inEpic.map((task) => String(task._id)))
    return new Set(proposals.flatMap(({ createdTaskId, status }) => (createdTaskId && (status === "converting" || children.has(createdTaskId)) ? [createdTaskId] : [])))
}

/** A tarefa aprovada numa análise passa a valer como qualquer outra entrega. */
export const releaseTasks = (taskIds: readonly string[]) => PrognosticProposal.updateMany({ createdTaskId: { $in: taskIds }, releasedAt: null }, { $set: { releasedAt: new Date() } })

/** O que segura cada card na fila: a retenção da tarefa aprovada ou o épico que o pôs lá. Passe as tarefas na ordem da fila. */
export async function holdsFor(taskIds: readonly string[], now = new Date()): Promise<Map<string, HoldReason>> {
    const holds = new Map<string, HoldReason>()
    if (!taskIds.length) return holds
    const [open, retained] = await Promise.all([EpicDispatch.find({ taskId: { $in: [...taskIds] }, status: { $in: [...OPEN] } }).lean(), retainedTasks(taskIds)])
    for (const taskId of retained) holds.set(taskId, "awaiting_release")
    const dispatches = (open as LeanDispatch[]).filter(({ taskId }) => !retained.has(taskId))
    if (!dispatches.length) return holds
    const byTask = new Map(dispatches.map((dispatch) => [dispatch.taskId, dispatch]))
    const epicIds = [...new Set(dispatches.map((dispatch) => dispatch.epicId))]
    const epics = new Map((await Epic.find({ taskId: { $in: epicIds } }).lean()).map((epic) => [epic.taskId, epic as IEpic]))
    const states = await loadNodeStates(dispatches.map((dispatch) => taskKey(dispatch.taskId)))
    const free = new Map<string, number>()
    const freeIn = async (epicId: string, maxParallel: number | null) => {
        if (maxParallel === null) return Number.POSITIVE_INFINITY
        if (!free.has(epicId)) free.set(epicId, Math.max(0, maxParallel - (await runningInEpic(epicId))))
        return free.get(epicId)!
    }
    for (const taskId of taskIds) {
        const dispatch = byTask.get(taskId)
        if (!dispatch) continue
        const epic = epics.get(dispatch.epicId)
        const execution = epic ? executionOf(epic) : null
        const state = states.get(taskKey(taskId))
        // Entregue ou encerrada enquanto esperava (PR mesclado fora da mesa): não há mais o que abrir.
        if (state && (state.concluded || state.cancelled || state.proof.delivered || state.task?.archived)) holds.set(taskId, "finished")
        else if (dispatch.status === "failed") holds.set(taskId, "attempts")
        else if (epic?.status !== "active") holds.set(taskId, "epic_paused")
        // Sobrou de antes do encerramento do épico: a reconciliação devolve o card.
        else if (dispatch.cycle !== currentCycle(epic).number) holds.set(taskId, "old_cycle")
        else if (dispatch.nextAttemptAt && new Date(dispatch.nextAttemptAt) > now) holds.set(taskId, "retry")
        // A seleção é uma escolha do dono: só a automação para na pausa e no limite do épico.
        else if (dispatch.origin === "selection") continue
        else if (execution!.state !== "running") holds.set(taskId, "epic_paused")
        else if ((await freeIn(dispatch.epicId, execution!.maxParallel)) < 1) holds.set(taskId, "epic_limit")
        else free.set(dispatch.epicId, (await freeIn(dispatch.epicId, execution!.maxParallel)) - 1)
    }
    return holds
}

/** Conferência final da abertura pela fila. Rode sob `withLinksLock`: a pausa e o limite não mudam até a mesa existir. */
export async function assertNotHeld(taskId: string): Promise<void> {
    const hold = (await holdsFor([taskId])).get(taskId)
    if (hold) throw new DomainError(409, `Aguardando na fila: ${HOLD_REASONS[hold].toLowerCase()}`, EPIC_EXECUTION_ERROR.held)
}

/**
 * Registra a mesa criada no encaminhamento da tarefa, na mesma trava da criação. Não lança: a mesa já existe, e a
 * reconciliação completa o registro que faltar.
 */
export async function settleOpened(taskId: string, workbenchId: string | null, origin: "manual" | "queue"): Promise<void> {
    try {
        // Abrir a mesa à mão vale como liberação, mesmo que ela seja desfeita depois.
        if (origin === "manual") await releaseTasks([taskId])
        const dispatch = (await EpicDispatch.findOneAndUpdate({ taskId, status: { $in: [...OPEN] } }, { $set: { status: "started", workbenchId, reason: origin === "queue" ? "opened" : "opened_by_owner", endedAt: new Date() } }).lean()) as LeanDispatch | null
        if (dispatch) announceOpened(dispatch, origin === "queue" ? "opened" : "opened_by_owner")
    } catch (error) {
        logger.warn({ err: error, taskId }, "[epicos] Encaminhamento não atualizado na abertura da mesa")
    }
}

/** Contador e evento fora da trava. */
function announceOpened(dispatch: LeanDispatch, reason: "opened" | "opened_by_owner"): void {
    void (async () => {
        const epic = await Epic.findOne({ taskId: dispatch.epicId }).lean()
        if (epic) recordExecutionMetric({ mode: executionOf(epic as IEpic).mode, event: "opened", reason, durationMs: Date.now() - new Date(dispatch.createdAt).getTime() })
        await publishExecution(dispatch.epicId, "opened")
    })().catch(() => undefined)
}

/** A fila não conseguiu abrir a mesa: agenda a próxima tentativa ou para e pede a atenção do dono. */
export async function recordStartFailure(taskId: string, now = new Date()): Promise<void> {
    const dispatch = (await EpicDispatch.findOne({ taskId }).sort({ createdAt: -1 }).lean()) as LeanDispatch | null
    if (!dispatch || !["queued", "started"].includes(dispatch.status)) return
    if (await AgenticWorkbench.exists({ taskId })) return
    // A abertura pelo refinamento desfaz a mesa quando ele não começa: o encaminhamento volta para a fila.
    if (dispatch.status === "started" && (await DevTask.findById(taskId).select({ columnId: 1 }).lean())?.columnId !== dispatch.queueColumn) return
    const attempts = (dispatch.attempts ?? 0) + 1
    const exhausted = attempts >= DISPATCH_MAX_ATTEMPTS
    await EpicDispatch.updateOne(
        { _id: dispatch._id, status: dispatch.status },
        { $set: { status: exhausted ? "failed" : "queued", attempts, reason: "start_failed", workbenchId: null, endedAt: exhausted ? now : null, nextAttemptAt: exhausted ? null : new Date(now.getTime() + DISPATCH_RETRY_MS[Math.min(attempts, DISPATCH_RETRY_MS.length) - 1]!) } },
    )
    if (exhausted) {
        const epic = await Epic.findOne({ taskId: dispatch.epicId }).lean()
        if (epic) recordExecutionMetric({ mode: executionOf(epic as IEpic).mode, event: "failed", reason: "start_failed", durationMs: now.getTime() - new Date(dispatch.createdAt).getTime() })
    }
    await publishExecution(dispatch.epicId, exhausted ? "failed" : "dispatched")
}

/** Fluxo escolhido no épico para as filhas sem escolha própria. */
export async function epicFlowOf(epicId: string | null | undefined): Promise<TaskAgenticFlow | null> {
    if (!epicId) return null
    const epic = await Epic.findOne({ taskId: epicId }).lean()
    return epic ? executionOf(epic as IEpic).flow : null
}
