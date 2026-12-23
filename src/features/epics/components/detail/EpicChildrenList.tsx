"use client"

import { useMemo, useState } from "react"
import { Target } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { SortableList } from "@/components/ui/sortable-list"
import type { BoardColumnView } from "@/features/tasks/board"
import { useEpicChildrenMutations } from "../../hooks/useEpics"
import type { EpicChildDto, EpicDetailDto } from "../../types"
import { EpicChildRow } from "./EpicChildRow"

/** Índice das tarefas do épico, reordenável (no máximo 100, o limite de sub-issues do GitHub). */
export function EpicChildrenList({ epic, columns }: { epic: EpicDetailDto; columns: readonly BoardColumnView[] }) {
    const { reorder, unlink } = useEpicChildrenMutations()
    const [removing, setRemoving] = useState<EpicChildDto | null>(null)
    const byKey = useMemo(() => new Map(columns.map((column) => [column.key, column])), [columns])
    if (!epic.children.length) return <EmptyState icon={Target} title="Nenhuma tarefa neste épico" description="Crie uma tarefa nova ou vincule as que já existem." />
    return (
        <>
            <SortableList
                items={epic.children}
                getId={(child) => child.task.id}
                onReorder={(next) => reorder.mutate({ epicId: epic.id, order: next.map((child) => child.task.id) })}
                handleLabel={(child) => `Reordenar ${child.task.code}`}
                disabled={reorder.isPending}
                className="space-y-1.5"
                renderItem={(child, { handle }) => <EpicChildRow child={child} column={byKey.get(child.task.columnId)} handle={handle} onUnlink={() => setRemoving(child)} />}
            />
            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => !open && setRemoving(null)}
                title={`Desvincular ${removing?.task.code ?? "a tarefa"} do épico?`}
                description="A tarefa continua na coluna em que está. As dependências dela passam a ser só informativas."
                confirmLabel="Desvincular"
                variant="destructive"
                onConfirm={() => {
                    if (removing) unlink.mutate({ epicId: epic.id, taskIds: [removing.task.id] })
                    setRemoving(null)
                }}
            />
        </>
    )
}
