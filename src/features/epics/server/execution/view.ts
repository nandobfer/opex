import { occupiedSlots, waitingResumes } from "@/features/agentic/server/slots"
import { cyclesOf, toExecutionSummary } from "../../execution/eligibility"
import type { EpicCentralSlotsDto, EpicCycleDto, EpicExecutionDto, EpicTaskExecutionDto } from "../../execution/types"
import { holdsFor } from "./dispatches"
import { loadExecutionSnapshot, type ChildSnapshot } from "./snapshot"

/** Leitura da execução para a tela e para os agentes. */

const toCycle = ({ number, startedAt, endedAt, reason }: ReturnType<typeof cyclesOf>[number]): EpicCycleDto => ({ number, startedAt: new Date(startedAt).toISOString(), endedAt: endedAt ? new Date(endedAt).toISOString() : null, reason })

function dispatchOf(item: ChildSnapshot, holds: Awaited<ReturnType<typeof holdsFor>>): EpicTaskExecutionDto["dispatch"] {
    const { dispatch } = item
    if (!dispatch || item.workbench) return null
    const status = item.ineligible === "withdrawn" ? "withdrawn" : dispatch.status
    if (status !== "queued" && status !== "failed" && status !== "withdrawn") return null
    if (status === "withdrawn" && item.ineligible !== "withdrawn") return null
    return { status, origin: dispatch.origin, hold: status === "withdrawn" ? null : (holds.get(item.id) ?? null), attempts: dispatch.attempts ?? 0 }
}

async function centralSlots(items: readonly ChildSnapshot[]): Promise<EpicCentralSlotsDto[]> {
    const centrals = new Map(items.flatMap((item) => (item.central.centralId && item.central.problem === null ? [[item.task.projectId, item.central] as const] : [])))
    if (!centrals.size) return []
    // Sob demanda: a fila alcança o motor das mesas, que também lê a execução dos épicos.
    const { listCentralQueue } = await import("@/features/agentic/server/queue")
    return Promise.all(
        [...centrals].map(async ([projectId, { centralId, limit }]) => {
            const [occupied, resumes, queue] = await Promise.all([occupiedSlots(centralId!), waitingResumes(centralId!), listCentralQueue(centralId!)])
            return { projectId, limit, free: Math.max(0, limit - occupied - resumes.length - queue.filter((item) => item.position !== null).length) }
        }),
    )
}

export async function getEpicExecution(epicId: string): Promise<EpicExecutionDto> {
    const snapshot = await loadExecutionSnapshot(epicId)
    const { epic, execution } = snapshot
    // Na ordem dos cards: é ela que decide quem fica com as posições do limite.
    // Sem central para abrir a mesa, o card não fica com posição de ninguém.
    const waiting = snapshot.items.filter((item) => item.dispatch && !item.workbench && !item.blocked && (!item.central.problem || item.dispatch.status === "failed")).sort((a, b) => a.task.order - b.task.order)
    const [holds, centrals] = await Promise.all([holdsFor(waiting.map((item) => item.id)), centralSlots(snapshot.items)])
    return {
        epicId,
        ...toExecutionSummary(epic),
        active: epic.status === "active",
        by: execution.by,
        at: execution.at ? new Date(execution.at).toISOString() : null,
        reason: execution.reason,
        running: snapshot.running,
        queued: snapshot.queued,
        eligible: snapshot.eligible.map((item) => item.id),
        tasks: snapshot.items.map((item) => ({ taskId: item.id, ineligible: item.ineligible, dispatch: dispatchOf(item, holds) })),
        centrals,
        cycles: cyclesOf(epic).map(toCycle),
        fetchedAt: new Date().toISOString(),
    }
}
