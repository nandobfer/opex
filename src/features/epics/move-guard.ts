import type { TaskDto } from "@/features/tasks/types"
import type { EpicSummaryDto } from "./types"

/** Mover para a coluna de um épico (módulo puro): o que precisa de decisão antes de mover. */
export interface EpicMoveQuestion {
    epic: EpicSummaryDto
    /** Tarefas movidas que ainda não são deste épico. */
    outsiders: TaskDto[]
    /** Entre elas, as que já pertencem a outro épico (vincular = transferir). */
    transfers: TaskDto[]
}

export function epicMoveQuestion(tasks: readonly TaskDto[], epic: EpicSummaryDto | undefined): EpicMoveQuestion | null {
    if (!epic || epic.status !== "active") return null
    // Quem já está na coluna está só mudando de posição: a decisão já foi tomada.
    const outsiders = tasks.filter((task) => task.kind !== "epic" && task.epicId !== epic.id && task.columnId !== epic.columnKey)
    return outsiders.length ? { epic, outsiders, transfers: outsiders.filter((task) => task.epicId) } : null
}
