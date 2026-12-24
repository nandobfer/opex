import { runAfterResponse } from "@/lib/after-response"
import { dbConnect } from "@/lib/db"
import { AgenticWorkbench } from "@/lib/db/models/Agentic"
import { Epic, type IEpic } from "@/lib/db/models/Epic"
import { EpicDispatch } from "@/lib/db/models/EpicExecution"
import { logger } from "@/lib/logger"
import type { ObservedHold } from "../../execution/constants"
import { executionOf, freeSlots } from "../../execution/eligibility"
import { createRotation, within } from "./budget"
import { holdsFor } from "./dispatches"
import { epicsWithHolds, flushHolds, hasHolds, noteHolds, type HoldReasons } from "./holds"
import { epicsToConduct, loadExecutionSnapshot, type ChildSnapshot, type ExecutionSnapshot } from "./snapshot"

/**
 * O que segura cada entrega agora, para a telemetria (OPE-274). Só lê o épico e a fila, e nunca faz parte da reconciliação: quem
 * conduz os cards, as filas e as retomadas não espera por nada daqui.
 */

/** Prazo para observar e, à parte, para gravar, em cada passada da rotina; os épicos que faltarem vão primeiro na próxima. */
export const OBSERVE_BUDGET_MS = 5_000

async function reasonsOf({ epic, execution, items, eligible, running, queued }: ExecutionSnapshot): Promise<HoldReasons> {
    if (epic.status !== "active") return {}
    const pending = items.filter((item) => !item.workbench && item.node.counted && !item.node.concluded && !item.node.delivered)
    const isOpen = (item: ChildSnapshot) => item.dispatch?.status === "queued" || item.dispatch?.status === "failed"
    const waiting = pending.filter((item) => isOpen(item) && !item.blocked && !item.central.problem).sort((a, b) => a.task.order - b.task.order)
    const queue = await holdsFor(waiting.map((item) => item.id))
    // Card que o épico não segura e já está na coluna da fila: se não abre, é por falta de vaga na central.
    const inQueue = waiting.filter((item) => item.dispatch!.status === "queued" && !queue.has(item.id) && item.task.columnId === item.central.queueColumn)
    // Sob demanda: a fila alcança o motor das mesas.
    const { tasksWaitingSlot } = await import("@/features/agentic/server/queue")
    const noSlot = new Set((await Promise.all([...new Set(inQueue.map((item) => item.central.centralId!))].map(tasksWaitingSlot))).flatMap((ids) => [...ids]))
    // Disponíveis que não cabem no limite do épico.
    const free = execution.state === "running" ? freeSlots({ maxParallel: execution.maxParallel, running, queued }) : Number.POSITIVE_INFINITY
    const overLimit = new Set(Number.isFinite(free) ? eligible.slice(free).map((item) => item.id) : [])
    const reasons: HoldReasons = {}
    for (const item of pending) {
        // Fora da fila, só interessa o que impede a execução em curso.
        if (!isOpen(item) && (execution.state === "idle" || item.ineligible === "withdrawn")) continue
        const reason: ObservedHold | null = item.blocked ? "dependency" : (item.central.problem ?? queue.get(item.id) ?? (overLimit.has(item.id) ? "epic_limit" : isOpen(item) && noSlot.has(item.id) ? "central_slots" : null))
        if (reason) reasons[item.id] = reason
    }
    // A fila pode ter aberto a mesa durante as leituras.
    const held = Object.keys(reasons)
    if (held.length) for (const { taskId } of await AgenticWorkbench.find({ taskId: { $in: held } }).select({ taskId: 1 }).lean()) delete reasons[taskId]
    return reasons
}

async function observe(epicId: string): Promise<void> {
    await dbConnect()
    const at = new Date()
    const epic = (await Epic.findOne({ taskId: epicId }).lean()) as IEpic | null
    if (!epic) {
        if (await hasHolds(epicId)) noteHolds(epicId, at, null, {})
        return
    }
    // Nada na fila, nada em curso e nenhuma espera a encerrar.
    if (executionOf(epic).state !== "running" && !(await EpicDispatch.exists({ epicId, status: { $in: ["queued", "failed"] } })) && !(await hasHolds(epicId))) return
    const snapshot = await loadExecutionSnapshot(epicId)
    noteHolds(epicId, at, snapshot.execution.mode, await reasonsOf(snapshot))
}

const failed = (error: unknown) => logger.warn({ err: error }, "[epicos] Esperas não observadas ou não gravadas; a próxima passada tenta de novo")

const scheduled = new Set<string>()

/** Observa um épico em segundo plano, depois de uma decisão. Pedidos que ainda não começaram se juntam. */
export function observeEpicLater(epicId: string): void {
    if (scheduled.has(epicId)) return
    scheduled.add(epicId)
    runAfterResponse("epics-holds", async () => {
        scheduled.delete(epicId)
        await observe(epicId).then(flushHolds).catch(failed)
    })
}

const rotation = createRotation()

/** Rotina, depois das filas e das retomadas: observa os épicos em curso e grava tudo de uma vez. Nunca lança. */
export async function observeRunningEpics(): Promise<void> {
    await within(OBSERVE_BUDGET_MS, async (until) => {
        try {
            const epicIds = new Set((await Promise.all([epicsToConduct(), epicsWithHolds()])).flat())
            for (const epicId of rotation.order(epicIds, (id) => id)) {
                if (Date.now() >= until) break
                rotation.mark(epicId)
                await observe(epicId).catch(failed)
            }
        } catch (error) {
            failed(error)
        }
    })
    // Prazo próprio: o épico que não responde não impede a gravação do que já foi observado nos outros.
    await within(OBSERVE_BUDGET_MS, () => flushHolds().catch(failed))
}
