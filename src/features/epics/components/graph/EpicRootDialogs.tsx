"use client"

import { useTaskBoard } from "@/features/tasks/hooks/useTaskBoard"
import { useTaskList } from "@/features/tasks/hooks/useTasks"
import { apiErrorMessage } from "@/lib/api"
import { useEpicMutations } from "../../hooks/useEpics"
import { useSaveEpic } from "../../hooks/useSaveEpic"
import type { EpicSummaryDto } from "../../types"
import { CloseEpicDialog } from "../dialogs/CloseEpicDialog"
import { EpicEditDialog } from "../dialogs/EpicEditDialog"
import { ReopenEpicDialog } from "../dialogs/ReopenEpicDialog"

interface EpicRootDialogsProps {
    type: "edit-epic" | "conclude-epic" | "reopen-epic"
    epic: EpicSummaryDto
    onClose: () => void
    onFailure: (message: string) => void
}

/** Editar, concluir e retomar o épico a partir da raiz, com os mesmos diálogos da página dele. */
export function EpicRootDialogs({ type, epic, onClose, onFailure }: EpicRootDialogsProps) {
    const { conclude, reopen } = useEpicMutations(epic.id)
    const { save, pending } = useSaveEpic(epic)
    const { columns } = useTaskBoard()
    const tasks = useTaskList(false).data?.tasks ?? []
    if (type === "edit-epic")
        return (
            <EpicEditDialog
                epic={epic}
                open
                submitting={pending}
                onClose={onClose}
                onSubmit={async (values) => {
                    try {
                        await save(values)
                        onClose()
                    } catch (error) {
                        onFailure(apiErrorMessage(error, "Não foi possível salvar o épico"))
                    }
                }}
            />
        )
    if (type === "reopen-epic") return <ReopenEpicDialog epic={epic} open pending={reopen.isPending} onClose={onClose} onConfirm={(reason) => reopen.mutate(reason, { onSuccess: onClose, onError: (error) => onFailure(apiErrorMessage(error, "Não foi possível reabrir o épico")) })} />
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
