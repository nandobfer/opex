import type { IEpic, IEpicCycle, IEpicExecution } from "@/lib/db/models/Epic"
import { cyclesOf, executionOf } from "./eligibility"

/** Ciclos de desenvolvimento (módulo PURO): o que muda no épico ao encerrar e ao retomar. */

/** Campos ao concluir ou arquivar: a execução para e o ciclo fecha com o que foi entregue. */
export function closingFields(epic: IEpic, deliveredTaskIds: readonly string[], reason: string, now = new Date()): { execution: IEpicExecution; cycles: IEpicCycle[] } {
    const cycles = cyclesOf(epic)
    const last = cycles.at(-1)!
    return {
        execution: { ...executionOf(epic), state: "idle", runId: null, at: now, reason, suggestedTaskIds: null, releaseNotice: null },
        cycles: last.endedAt ? cycles : [...cycles.slice(0, -1), { ...last, endedAt: now, deliveredTaskIds: [...deliveredTaskIds] }],
    }
}

/** Campos ao retomar: ciclo novo, com a execução desligada. */
export function reopeningFields(epic: IEpic, actorId: string, reason: string | null, now = new Date()): { execution: IEpicExecution; cycles: IEpicCycle[] } {
    const { execution, cycles } = closingFields(epic, [], "", now)
    return { execution: { ...execution, reason: null }, cycles: [...cycles, { number: cycles.at(-1)!.number + 1, startedAt: now, endedAt: null, by: actorId, reason, deliveredTaskIds: [] }] }
}
