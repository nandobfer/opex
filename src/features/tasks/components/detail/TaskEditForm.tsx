"use client"

import { useState, type ComponentProps } from "react"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { useEpics } from "@/features/epics/components/EpicsProvider"
import { useUpdateTask } from "../../hooks/useTasks"
import type { TaskFormValues } from "../../schemas"
import type { TaskDetailDto } from "../../types"
import { TaskForm } from "../TaskForm"

type TaskEditFormProps = Omit<ComponentProps<typeof TaskForm>, "mode" | "task" | "submitting" | "onSubmit" | "onCancel"> & { task: TaskDetailDto; onClose: () => void }

/** Edição da tarefa. Trocar um épico por outro é uma transferência: só é salva depois de confirmada. */
export function TaskEditForm({ task, onClose, ...form }: TaskEditFormProps) {
    const { byId } = useEpics()
    const update = useUpdateTask()
    const [transfer, setTransfer] = useState<{ values: TaskFormValues; from: string; to: string } | null>(null)
    const codeOf = (epicId: string) => byId.get(epicId)?.code ?? "outro épico"

    const save = async (values: TaskFormValues, transferFrom?: string) => {
        try {
            await update.mutateAsync({ task, body: transferFrom ? { ...values, transferFrom } : values, success: `Tarefa ${task.code} salva` })
            onClose()
        } catch {
            // Toast já mostrado; o formulário fica aberto para corrigir.
            setTransfer(null)
        }
    }
    const submit = async (values: TaskFormValues) => {
        if (task.epicId && values.epicId && values.epicId !== task.epicId) setTransfer({ values, from: task.epicId, to: values.epicId })
        else await save(values)
    }

    return (
        <>
            <TaskForm {...form} mode="edit" task={task} submitting={update.isPending} onSubmit={submit} onCancel={onClose} />
            <ConfirmDialog
                open={transfer !== null}
                onOpenChange={(open) => !open && setTransfer(null)}
                title={transfer ? `Transferir ${task.code} para o épico ${codeOf(transfer.to)}?` : "Transferir a tarefa?"}
                description={transfer ? `Ela já faz parte de ${codeOf(transfer.from)}: sai do progresso dele e passa a contar em ${codeOf(transfer.to)}, também no GitHub. As outras alterações do formulário são salvas junto.` : undefined}
                confirmLabel="Transferir e salvar"
                pending={update.isPending}
                onConfirm={() => transfer && void save(transfer.values, transfer.from)}
            />
        </>
    )
}
