"use client"

import { useTaskBoard } from "@/features/tasks/hooks/useTaskBoard"
import { useTaskList } from "@/features/tasks/hooks/useTasks"
import { apiErrorMessage } from "@/lib/api"
import { useEpicMutations } from "../../hooks/useEpics"
import type { EpicSummaryDto } from "../../types"
import { CloseEpicDialog } from "../dialogs/CloseEpicDialog"
import { EpicEditDialog } from "../dialogs/EpicEditDialog"

interface EpicRootDialogsProps {
    type: "edit-epic" | "conclude-epic"
    epic: EpicSummaryDto
    onClose: () => void
    onFailure: (message: string) => void
}

/** Editar e concluir o épico a partir da raiz, com os mesmos diálogos da página dele. */
export function EpicRootDialogs({ type, epic, onClose, onFailure }: EpicRootDialogsProps) {
    const { update, conclude } = useEpicMutations(epic.id)
    const { columns } = useTaskBoard()
    const tasks = useTaskList(false).data?.tasks ?? []
    if (type === "edit-epic")
        return (
            <EpicEditDialog
                epic={epic}
                open
                submitting={update.isPending}
                onClose={onClose}
                onSubmit={async (values) => {
                    try {
                        await update.mutateAsync(values)
                        onClose()
                    } catch (error) {
                        onFailure(apiErrorMessage(error, "Não foi possível salvar o épico"))
                    }
                }}
            />
        )
    return (
        <CloseEpicDialog
            epic={epic}
            mode="conclude"
            columns={columns}
            remaining={tasks.filter((task) => task.columnId === epic.columnKey && task.id !== epic.id).length}
            pending={conclude.isPending}
            onClose={onClose}
            onConfirm={(_mode, input) => conclude.mutate(input, { onSuccess: onClose, onError: (error) => onFailure(apiErrorMessage(error, "Não foi possível concluir o épico")) })}
        />
    )
}
