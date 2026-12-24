"use client"

import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { FieldTrigger } from "@/components/ui/field-trigger"
import { useTaskList } from "@/features/tasks/hooks/useTasks"
import type { TaskDto } from "@/features/tasks/types"
import { useEpics } from "../../EpicsProvider"
import { TaskMultiPicker } from "../../fields/TaskMultiPicker"

export interface PickTaskDialogProps {
    title: string
    description: string
    confirmLabel: string
    /** Motivo de a tarefa não poder ser escolhida. */
    problem: (task: TaskDto) => string | false
    /** Avisa quando a tarefa sai de outro épico. */
    warnTransfer?: boolean
    onSubmit: (task: TaskDto) => void
    onClose: () => void
}

/** Escolha de uma tarefa que já existe: filha nova do épico ou pré-requisito. */
export function PickTaskDialog({ title, description, confirmLabel, problem, warnTransfer = false, onSubmit, onClose }: PickTaskDialogProps) {
    const list = useTaskList(false)
    const { byId } = useEpics()
    const [picked, setPicked] = useState<TaskDto | null>(null)
    const tasks = useMemo(() => list.data?.tasks ?? [], [list.data])
    const from = warnTransfer && picked?.epicId ? byId.get(picked.epicId) : undefined
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>
                <Field id="epic-graph-pick-task" label="Tarefa">
                    <TaskMultiPicker
                        trigger={<FieldTrigger id="epic-graph-pick-task" placeholder={list.isLoading ? "Carregando tarefas…" : "Escolha uma tarefa"} value={picked ? `${picked.code} · ${picked.title}` : undefined} />}
                        tasks={tasks}
                        selected={picked ? [picked.id] : []}
                        onToggle={(task) => setPicked((current) => (current?.id === task.id ? null : task))}
                        disabledReason={problem}
                    />
                </Field>
                {from && (
                    <p role="status" className="text-sm text-warning">
                        {picked!.code} faz parte de {from.code} e será transferida para este épico ao salvar.
                    </p>
                )}
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button type="button" disabled={!picked} onClick={() => picked && onSubmit(picked)}>
                        {confirmLabel}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
