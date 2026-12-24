import { cyclesOf, toExecutionSummary } from "../../execution/eligibility"
import type { EpicCycleDto, EpicExecutionDto, EpicTaskExecutionDto } from "../../execution/types"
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

export async function getEpicExecution(epicId: string): Promise<EpicExecutionDto> {
    const snapshot = await loadExecutionSnapshot(epicId)
    const { epic, execution } = snapshot
    // Na ordem dos cards: é ela que decide quem fica com as posições do limite.
    const waiting = snapshot.items.filter((item) => item.dispatch && !item.workbench && !item.blocked).sort((a, b) => a.task.order - b.task.order)
    const holds = await holdsFor(waiting.map((item) => item.id))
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
        cycles: cyclesOf(epic).map(toCycle),
        fetchedAt: new Date().toISOString(),
    }
}
