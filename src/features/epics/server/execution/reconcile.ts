import { randomUUID } from "node:crypto"
import { runAfterResponse } from "@/lib/after-response"
import { dbConnect } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { Epic, type IEpic, type IEpicExecution, type IEpicHoldEvent } from "@/lib/db/models/Epic"
import { EpicDispatch, type EpicDispatchOrigin } from "@/lib/db/models/EpicExecution"
import { Project } from "@/lib/db/models/Project"
import { logger } from "@/lib/logger"
import { getBoard } from "@/features/tasks/server/columns"
import { moveTask } from "@/features/tasks/server/service"
import type { DispatchEndReason, EpicExecutionChange, ObservedHold } from "../../execution/constants"
import { currentCycle, executionOf, freeSlots } from "../../execution/eligibility"
import { publishEpicUpdated } from "../events"
import { withLinksLock } from "../lock"
import { holdsFor, publishExecution, publishReleased, type LeanDispatch } from "./dispatches"
import { isComplete, loadExecutionSnapshot, type ChildSnapshot, type ExecutionSnapshot } from "./snapshot"
import { applyHoldEvents, deliverHoldBatches, executionMetricKey, HOLD_EVENTS_MAX, recordExecutionMetric, storeHoldBatches } from "./telemetry"

/**
 * Motor da execução (OPE-274). Uma função só, idempotente: conserta os encaminhamentos com o que aconteceu de verdade,
 * encaminha as próximas entregas e move os cards. Roda a cada evento que pode liberar algo e na rotina da fila, então um
 * evento perdido ou o reinício do Opex só atrasam a decisão. Quem abre as mesas é a fila da central.
 */

/** Tempo para mover um card antes de outro processo assumir. */
const PLACING_MS = 60_000

interface Decisions {
    /** Cards a levar para a fila. */
    place: LeanDispatch[]
    /** Encaminhamentos a cancelar, com o card de volta à coluna de origem. */
    giveBack: { dispatch: LeanDispatch; reason: DispatchEndReason }[]
    changes: Set<EpicExecutionChange>
    metrics: Omit<Parameters<typeof recordExecutionMetric>[0], "mode">[]
    execution: IEpicExecution
    /** Cards já na fila que podem ter sido soltos. */
    wake: string[]
    /** Disponíveis que não foram para a fila por falta de posição no limite do épico. */
    overLimit: Set<string>
}

export async function createDispatch(snapshot: Pick<ExecutionSnapshot, "epic" | "execution">, item: ChildSnapshot, origin: EpicDispatchOrigin, actorId: string): Promise<LeanDispatch | null> {
    // A falha anterior termina aqui: a nova tentativa começa do zero.
    await EpicDispatch.updateMany({ taskId: item.id, status: "failed" }, { $set: { status: "cancelled", endedAt: new Date() } })
    try {
        const doc = await EpicDispatch.create({
            epicId: snapshot.epic.taskId,
            taskId: item.id,
            runId: origin === "automatic" ? snapshot.execution.runId : null,
            cycle: currentCycle(snapshot.epic).number,
            origin,
            status: "queued",
            queueColumn: item.central.queueColumn!,
            // O card da tentativa anterior continua na fila: a origem é a de lá.
            fromColumn: item.task.columnId === item.central.queueColumn ? (item.dispatch?.fromColumn ?? null) : item.task.columnId,
            placedAt: null,
            placingUntil: null,
            attempts: 0,
            nextAttemptAt: null,
            reason: null,
            workbenchId: null,
            actorId,
            endedAt: null,
        })
        return doc.toObject() as LeanDispatch
    } catch (error) {
        // Outro processo encaminhou a mesma tarefa agora.
        if ((error as { code?: number }).code === 11000) return null
        throw error
    }
}

const ageOf = (dispatch: LeanDispatch) => Date.now() - new Date(dispatch.createdAt).getTime()

/** Acerta os encaminhamentos abertos com a mesa, a coluna e a filiação atuais. */
async function settleOpen(snapshot: ExecutionSnapshot, decisions: Decisions): Promise<void> {
    const byId = new Map(snapshot.items.map((item) => [item.id, item]))
    const now = new Date()
    const closed = snapshot.epic.status !== "active"
    const cycle = currentCycle(snapshot.epic).number
    for (const dispatch of snapshot.open) {
        const item = byId.get(dispatch.taskId)
        const finish = (set: Record<string, unknown>) => EpicDispatch.updateOne({ _id: dispatch._id, status: dispatch.status }, { $set: { ...set, endedAt: now } })
        if (item?.workbench) {
            await finish({ status: "started", workbenchId: item.workbench.id, reason: "opened" })
            decisions.changes.add("opened")
            decisions.metrics.push({ event: "opened", reason: "opened", durationMs: ageOf(dispatch) })
            continue
        }
        const reason: DispatchEndReason | null = closed || dispatch.cycle !== cycle ? "epic_closed" : !item ? "left_epic" : !item.node.counted || item.node.concluded || item.node.delivered ? "finished" : null
        if (reason) {
            decisions.giveBack.push({ dispatch, reason })
            continue
        }
        const inColumn = item!.task.columnId === dispatch.queueColumn
        if (dispatch.placedAt && !inColumn) {
            // O card saiu da fila sem abrir mesa: foi o dono, e a automação não o recoloca.
            await finish({ status: "withdrawn", reason: "withdrawn_by_owner" })
            decisions.changes.add("withdrawn")
            decisions.metrics.push({ event: "withdrawn", reason: "withdrawn_by_owner", durationMs: ageOf(dispatch) })
            continue
        }
        if (dispatch.status !== "queued") continue
        const target = item!.central.queueColumn
        if (target && target !== dispatch.queueColumn && !item!.central.problem) {
            await EpicDispatch.updateOne({ _id: dispatch._id }, { $set: { queueColumn: target, placedAt: null, placingUntil: null } })
            decisions.place.push({ ...dispatch, queueColumn: target, placedAt: null, placingUntil: null })
        } else if (dispatch.placedAt) decisions.wake.push(dispatch.taskId)
        // Encaminhado antes da pausa e ainda sem mover: espera a retomada.
        else if (dispatch.origin === "selection" || snapshot.execution.state === "running") decisions.place.push(dispatch)
    }
}

/** Encaminha as próximas entregas ou encerra a execução. */
async function advance(snapshot: ExecutionSnapshot, decisions: Decisions): Promise<void> {
    const { epic, execution } = snapshot
    if (epic.status !== "active") return
    const save = async (values: Partial<IEpicExecution>) => {
        decisions.execution = { ...decisions.execution, ...values }
        await Epic.updateOne({ taskId: epic.taskId }, { $set: { execution: decisions.execution } })
    }
    if (execution.state === "running") {
        if (isComplete(snapshot)) {
            await save({ state: "idle", runId: null, at: new Date(), reason: "Todas as entregas terminaram" })
            decisions.changes.add("completed")
            decisions.metrics.push({ event: "completed", durationMs: execution.at ? Date.now() - new Date(execution.at).getTime() : 0 })
            return
        }
        const free = freeSlots({ maxParallel: execution.maxParallel, running: snapshot.running, queued: snapshot.queued })
        if (Number.isFinite(free)) for (const item of snapshot.eligible.slice(free)) decisions.overLimit.add(item.id)
        for (const item of snapshot.eligible.slice(0, free)) {
            const dispatch = await createDispatch(snapshot, item, "automatic", execution.by ?? "opex")
            if (!dispatch) continue
            decisions.place.push(dispatch)
            decisions.changes.add("dispatched")
            decisions.metrics.push({ event: "dispatched" })
        }
        return
    }
    if (execution.mode !== "assisted") return
    const known = execution.suggestedTaskIds && new Set(execution.suggestedTaskIds)
    const fresh = snapshot.eligible.filter((item) => !known?.has(item.id))
    if (known && !fresh.length && snapshot.eligible.length === known.size) return
    // Do aviso que ainda não saiu, só interessa o que continua disponível.
    const owed = execution.releaseNotice?.taskIds ?? []
    const pending = snapshot.eligible.some((item) => owed.includes(item.id))
    // A primeira conferência só registra o que já estava disponível.
    const released = known ? fresh.filter((item) => item.unlocked) : []
    // Na mesma gravação: se o Opex cair antes de publicar, a próxima passada encontra o aviso pendente.
    const releaseNotice = released.length ? { key: randomUUID(), taskIds: snapshot.eligible.filter((item) => owed.includes(item.id) || released.includes(item)).map((item) => item.id) } : pending ? execution.releaseNotice : null
    await save({ suggestedTaskIds: snapshot.eligible.map((item) => item.id), releaseNotice })
}

/**
 * Guarda o que segura cada entrega e, na mesma gravação, as mudanças a contar: conferir de novo a mesma espera não soma nada, e
 * o Opex que cair antes dos contadores não perde a duração. Com os contadores fora do ar, as mudanças antigas dão lugar às novas e
 * vão para lotes próprios: o épico não cresce sem limite.
 */
async function observeHolds(snapshot: ExecutionSnapshot, decisions: Decisions, tasksWaitingSlot: (centralId: string) => Promise<Set<string>>): Promise<void> {
    const { epic, items } = snapshot
    const now = new Date()
    const before = decisions.execution.holds ?? {}
    const pending = epic.status === "active" ? items.filter((item) => !item.workbench && item.node.counted && !item.node.concluded && !item.node.delivered) : []
    const isOpen = (item: ChildSnapshot) => item.dispatch?.status === "queued" || item.dispatch?.status === "failed"
    const waiting = pending.filter((item) => isOpen(item) && !item.blocked && !item.central.problem).sort((a, b) => a.task.order - b.task.order)
    const queue = await holdsFor(waiting.map((item) => item.id))
    // Card que o épico não segura e já está na coluna da fila: se não abre, é por falta de vaga na central.
    const inQueue = waiting.filter((item) => item.dispatch!.status === "queued" && !queue.has(item.id) && item.task.columnId === item.central.queueColumn)
    const noSlot = new Set((await Promise.all([...new Set(inQueue.map((item) => item.central.centralId!))].map(tasksWaitingSlot))).flatMap((ids) => [...ids]))
    const after: typeof before = {}
    for (const item of pending) {
        // Fora da fila, só interessa o que impede a execução em curso.
        if (!isOpen(item) && (decisions.execution.state === "idle" || item.ineligible === "withdrawn")) continue
        const reason: ObservedHold | null = item.blocked ? "dependency" : (item.central.problem ?? queue.get(item.id) ?? (decisions.overLimit.has(item.id) ? "epic_limit" : isOpen(item) && noSlot.has(item.id) ? "central_slots" : null))
        if (reason) after[item.id] = before[item.id]?.reason === reason ? before[item.id]! : { reason, since: now }
    }
    const started = Object.entries(after).filter(([id, hold]) => before[id] !== hold)
    const ended = Object.entries(before).filter(([id, hold]) => after[id] !== hold)
    if (!started.length && !ended.length) return
    const toEvent = (event: "held" | "unheld", hold: { reason: string }, durationMs: number): IEpicHoldEvent => ({ id: randomUUID(), metric: executionMetricKey({ mode: decisions.execution.mode, event, reason: hold.reason as ObservedHold }, now), durationMs })
    const events = [...started.map(([, hold]) => toEvent("held", hold, 0)), ...ended.map(([, hold]) => toEvent("unheld", hold, now.getTime() - new Date(hold.since).getTime()))]
    let owed = decisions.execution.holdEvents ?? []
    if (owed.length + events.length > HOLD_EVENTS_MAX) {
        await storeHoldBatches(owed)
        owed = []
    }
    const execution = { ...decisions.execution, holds: after, holdEvents: [...owed, ...events] }
    await Epic.updateOne({ taskId: epic.taskId }, { $set: { execution } })
    decisions.execution = execution
}

/** Soma as esperas pendentes e tira do épico as que entraram. O que falhar volta na próxima passada, sem contar de novo. */
async function deliverHoldEvents(epicId: string, { holdEvents }: IEpicExecution): Promise<void> {
    if (!holdEvents?.length) return
    try {
        const done = await applyHoldEvents(holdEvents)
        if (!done.size) return
        // Sob a trava, como o aviso de entrega liberada: os comandos regravam a execução inteira.
        await withLinksLock(async () => {
            const epic = await Epic.findOne({ taskId: epicId }).select({ execution: 1 }).lean()
            const left = (epic?.execution?.holdEvents ?? []).filter((event) => !done.has(event.id))
            await Epic.updateOne({ taskId: epicId }, { $set: { "execution.holdEvents": left } })
        })
    } catch (error) {
        logger.warn({ err: error, epicId }, "[epicos] Esperas contadas ainda no épico; a próxima passada as tira")
    }
}

/** Leva o card para a coluna da fila. Só um processo move cada card. */
async function placeCard(dispatch: LeanDispatch): Promise<void> {
    const now = new Date()
    const claimed = await EpicDispatch.updateOne({ _id: dispatch._id, status: "queued", placedAt: null, $or: [{ placingUntil: null }, { placingUntil: { $lte: now } }] }, { $set: { placingUntil: new Date(now.getTime() + PLACING_MS) } })
    if (!claimed.modifiedCount) return
    try {
        await moveTask(dispatch.taskId, { targetColumn: dispatch.queueColumn }, dispatch.actorId)
        await EpicDispatch.updateOne({ _id: dispatch._id, status: "queued" }, { $set: { placedAt: new Date(), placingUntil: null } })
    } catch (error) {
        // Se o card chegou a mudar de coluna, a próxima passada só registra; senão, tenta de novo.
        await EpicDispatch.updateOne({ _id: dispatch._id }, { $set: { placingUntil: null } })
        throw error
    }
}

/** A coluna de origem ou, se ela sumiu do quadro, a de entrada do projeto. */
async function returnColumn(dispatch: LeanDispatch, projectId: string): Promise<string | null> {
    const [board, project] = await Promise.all([getBoard(), Project.findById(projectId).select({ entryColumnKey: 1 }).lean()])
    const keys = new Set(board.columns.map((column) => column.key))
    return [dispatch.fromColumn, project?.entryColumnKey].find((key): key is string => Boolean(key) && key !== dispatch.queueColumn && keys.has(key!)) ?? null
}

/**
 * Devolve o card e só então cancela: até lá o épico o segura, e a fila não o abre como se fosse do dono. O da entrega que já
 * terminou também sai da fila, sem mexer na issue: o merge pode tê-la fechado, e a coluna de origem a reabriria.
 */
async function giveCardBack(dispatch: LeanDispatch, reason: DispatchEndReason, mode: IEpicExecution["mode"]): Promise<void> {
    const task = await DevTask.findById(dispatch.taskId).select({ columnId: 1, projectId: 1 }).lean()
    if (task && task.columnId === dispatch.queueColumn) {
        const target = await returnColumn(dispatch, task.projectId)
        // Sem para onde voltar, o registro continua aberto: é ele que impede a fila de abrir a mesa.
        if (!target) return
        // Se o dono moveu o card nesse meio-tempo, vale a decisão dele, e só o registro termina.
        await moveTask(dispatch.taskId, { targetColumn: target }, dispatch.actorId, { syncIssue: reason !== "finished", fromColumn: dispatch.queueColumn })
    }
    const cancelled = await EpicDispatch.updateOne({ _id: dispatch._id, status: dispatch.status }, { $set: { status: "cancelled", reason, endedAt: new Date() } })
    if (cancelled.modifiedCount) await recordExecutionMetric({ mode, event: "stopped", reason, durationMs: ageOf(dispatch) })
}

/**
 * Publica o aviso gravado com a liberação e só então o dá por entregue. Se a publicação falhar ou o Opex cair no meio, a rotina
 * repete com a mesma chave, e a tela ignora a repetição.
 */
async function deliverRelease(epicId: string, { mode, releaseNotice }: IEpicExecution): Promise<void> {
    if (!releaseNotice) return
    try {
        await publishReleased(epicId, releaseNotice.key)
    } catch (error) {
        logger.warn({ err: error, epicId }, "[epicos] Aviso de entrega liberada não publicado; a próxima passada tenta de novo")
        return
    }
    // Sob a trava: os comandos regravam a execução inteira e trariam o aviso de volta.
    const delivered = await withLinksLock(() => Epic.updateOne({ taskId: epicId, "execution.releaseNotice.key": releaseNotice.key }, { $set: { "execution.releaseNotice": null } }))
    if (delivered.modifiedCount) await recordExecutionMetric({ mode, event: "released" })
}

async function reconcile(epicId: string): Promise<void> {
    await dbConnect()
    const epic = (await Epic.findOne({ taskId: epicId }).lean()) as IEpic | null
    if (!epic) return
    const execution = executionOf(epic)
    // Nada a decidir: poupa a trava dos épicos parados.
    if (execution.state !== "running" && (execution.mode !== "assisted" || epic.status !== "active") && !Object.keys(execution.holds ?? {}).length && !execution.holdEvents?.length && !(await EpicDispatch.exists({ epicId, status: { $in: ["queued", "failed"] } }))) return

    // Sob demanda (a fila alcança o motor das mesas) e antes da trava, que tem prazo.
    const { tasksWaitingSlot } = await import("@/features/agentic/server/queue")
    const decisions = await withLinksLock(async () => {
        const snapshot = await loadExecutionSnapshot(epicId)
        const result: Decisions = { place: [], giveBack: [], changes: new Set(), metrics: [], execution: snapshot.execution, wake: [], overLimit: new Set() }
        await settleOpen(snapshot, result)
        await advance(snapshot, result)
        try {
            await observeHolds(snapshot, result, tasksWaitingSlot)
        } catch (error) {
            // Medir a espera não pode segurar os cards nem a contagem das que já terminaram.
            logger.warn({ err: error, epicId }, "[epicos] Esperas não observadas; a próxima passada tenta de novo")
        }
        return result
    })

    const attempt = async (taskId: string, run: () => Promise<void>) => {
        try {
            await run()
        } catch (error) {
            logger.warn({ err: error, epicId, taskId }, "[epicos] Card da execução não movido; a próxima passada tenta de novo")
        }
    }
    for (const { dispatch, reason } of decisions.giveBack) await attempt(dispatch.taskId, () => giveCardBack(dispatch, reason, decisions.execution.mode))
    for (const dispatch of decisions.place) await attempt(dispatch.taskId, () => placeCard(dispatch))
    for (const metric of decisions.metrics) await recordExecutionMetric({ mode: decisions.execution.mode, ...metric })
    for (const kind of decisions.changes) await publishExecution(epicId, kind)
    await deliverHoldEvents(epicId, decisions.execution)
    await deliverRelease(epicId, decisions.execution)
    if (decisions.changes.has("completed")) await publishEpicUpdated(epicId, "updated")
}

const running = new Map<string, Promise<void>>()
const waiting = new Map<string, Promise<void>>()

/** Reconcilia um épico. Pedidos simultâneos se juntam: um em andamento e um na espera. Nunca lança. */
export function reconcileEpicExecution(epicId: string): Promise<void> {
    const start = () => {
        const promise = reconcile(epicId)
            .catch((error: unknown) => logger.error({ err: error, epicId }, "[epicos] Falha ao conduzir a execução do épico"))
            .finally(() => {
                if (running.get(epicId) === promise) running.delete(epicId)
            })
        running.set(epicId, promise)
        return promise
    }
    const next = waiting.get(epicId)
    if (next) return next
    const current = running.get(epicId)
    if (!current) return start()
    const promise = current.then(() => {
        waiting.delete(epicId)
        return start()
    })
    waiting.set(epicId, promise)
    return promise
}

export async function reconcileEpics(epicIds: readonly (string | null | undefined)[]): Promise<void> {
    await Promise.all([...new Set(epicIds.filter((id): id is string => Boolean(id)))].map(reconcileEpicExecution))
}

export function reconcileEpicsLater(epicIds: readonly (string | null | undefined)[]): void {
    if (epicIds.some(Boolean)) runAfterResponse("epics-execution", () => reconcileEpics(epicIds))
}

/** A mesa de uma tarefa mudou de etapa ou parou: pode ter liberado uma posição do limite do épico. */
export async function reconcileTaskEpic(taskId: string): Promise<void> {
    await dbConnect()
    const task = await DevTask.findById(taskId).select({ epicId: 1 }).lean()
    if (task?.epicId) await reconcileEpicExecution(task.epicId)
}

/**
 * Rotina da fila: épicos em execução, os assistidos ativos (o aviso de entrega liberada também pode ter se perdido), os que têm
 * esperas a encerrar ou a contar e os que têm cards encaminhados. Um por vez: todos disputam a mesma trava. No fim, conta as
 * esperas que não couberam nos épicos.
 */
export async function reconcileRunningEpics(): Promise<void> {
    await dbConnect()
    const [epics, open] = await Promise.all([Epic.find({ $or: [{ "execution.state": "running" }, { status: "active", "execution.mode": { $nin: ["manual", "automatic"] } }, { "execution.holds": { $nin: [null, {}] } }, { "execution.holdEvents.0": { $exists: true } }] }).select({ taskId: 1 }).lean(), EpicDispatch.distinct("epicId", { status: { $in: ["queued", "failed"] } })])
    for (const epicId of new Set([...epics.map((epic) => epic.taskId), ...(open as string[])])) await reconcileEpicExecution(epicId)
    await deliverHoldBatches()
}
