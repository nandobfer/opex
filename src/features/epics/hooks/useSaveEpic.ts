"use client"

import type { EpicExecutionConfig } from "../execution/schemas"
import type { EpicIdentityInput } from "../schemas"
import type { EpicSummaryDto } from "../types"
import { useEpicExecutionMutations } from "./useEpicExecution"
import { useEpicMutations } from "./useEpics"

export type EpicEditValues = Pick<EpicIdentityInput, "title" | "color" | "icon" | "columnName"> & { execution: EpicExecutionConfig }

const changed = <T extends object>(before: T, after: T) => (Object.keys(after) as (keyof T)[]).some((key) => before[key] !== after[key])

/** Salva identidade e execução do épico, só o que mudou. Rejeita quando uma das partes falha. */
export function useSaveEpic(epic: EpicSummaryDto) {
    const { update } = useEpicMutations(epic.id)
    const { configure } = useEpicExecutionMutations(epic.id)
    const save = async ({ execution, ...identity }: EpicEditValues) => {
        const { title, color, icon, columnName } = epic
        const { mode, maxParallel, flow } = epic.execution
        if (changed({ title, color, icon, columnName }, identity)) await update.mutateAsync(identity)
        if (changed({ mode, maxParallel, flow }, execution)) await configure.mutateAsync(execution)
    }
    return { save, pending: update.isPending || configure.isPending }
}
