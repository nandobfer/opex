"use client"

import { useState } from "react"
import Link from "next/link"
import { Loader2, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { FieldTrigger } from "@/components/ui/field-trigger"
import { TASK_NEW_PATH } from "@/features/tasks/constants"
import type { TaskDto } from "@/features/tasks/types"
import { useEpicChildrenMutations } from "../../hooks/useEpics"
import { parseIssueRef } from "../../keys"
import type { EpicSummaryDto } from "../../types"
import { useEpics } from "../EpicsProvider"
import { TaskMultiPicker } from "../fields/TaskMultiPicker"

interface EpicAddChildrenProps {
    epic: EpicSummaryDto
    tasks: readonly TaskDto[]
    importing: boolean
    onImport: (issue: string) => void
}

/** Acrescenta tarefas ao épico: as que já existem, uma issue sem tarefa ou uma tarefa nova. */
export function EpicAddChildren({ epic, tasks, importing, onImport }: EpicAddChildrenProps) {
    const { byId } = useEpics()
    const { link } = useEpicChildrenMutations()
    const [selected, setSelected] = useState<string[]>([])
    const [confirming, setConfirming] = useState(false)
    const transfers = tasks.filter((task) => selected.includes(task.id) && task.epicId && task.epicId !== epic.id)
    const submit = async (transfer: boolean) => {
        try {
            await link.mutateAsync({ epicId: epic.id, taskIds: selected, transfer })
            setSelected([])
            setConfirming(false)
        } catch {
            // Toast já mostrado; a seleção fica para tentar de novo.
        }
    }

    return (
        <div className="flex flex-col gap-2 sm:flex-row">
            <div className="min-w-0 flex-1">
                <TaskMultiPicker
                    trigger={<FieldTrigger id="epic-add-children" aria-label="Vincular tarefas ao épico" placeholder={importing ? "Importando a issue..." : "Vincular tarefas ou uma issue"} value={selected.length ? `${selected.length} ${selected.length === 1 ? "escolhida" : "escolhidas"}` : undefined} />}
                    tasks={tasks.filter((task) => task.id !== epic.id && task.epicId !== epic.id)}
                    selected={selected}
                    onToggle={(task) => setSelected((current) => (current.includes(task.id) ? current.filter((id) => id !== task.id) : [...current, task.id]))}
                    disabledReason={(task) => (task.kind === "epic" ? "Um épico não pode ficar dentro de outro" : false)}
                    createOption={{ label: (term) => `Trazer a issue ${term}`, visible: (term) => parseIssueRef(term) !== null, onCreate: onImport }}
                    placeholder="Código, título ou dono/repo#123"
                />
            </div>
            {selected.length > 0 && (
                <Button type="button" className="h-9" disabled={link.isPending} onClick={() => (transfers.length ? setConfirming(true) : void submit(false))}>
                    {link.isPending && <Loader2 className="animate-spin" aria-hidden />} Vincular {selected.length}
                </Button>
            )}
            <Button asChild variant="outline" className="h-9">
                <Link href={`${TASK_NEW_PATH}?epico=${epic.id}`}>
                    <Plus className="h-4 w-4" aria-hidden /> Nova tarefa
                </Link>
            </Button>
            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title={`Transferir para o épico ${epic.code}?`}
                description="Estas tarefas saem do épico atual e passam a contar neste. A coluna delas não muda."
                items={transfers.map((task) => `${task.code} · sai de ${byId.get(task.epicId!)?.code ?? "outro épico"}`)}
                confirmLabel="Transferir e vincular"
                pending={link.isPending}
                onConfirm={() => void submit(true)}
            />
        </div>
    )
}
