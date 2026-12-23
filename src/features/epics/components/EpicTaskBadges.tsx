"use client"

import { Lock, LockOpen } from "lucide-react"
import { cn } from "@/lib/utils"
import type { TaskDto } from "@/features/tasks/types"
import { useEpics } from "./EpicsProvider"
import { EpicBadge } from "./EpicBadge"

const chip = "inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium leading-none"

/** Pré-requisitos pendentes (`Bloqueada`) ou prontos para começar (`Disponível`). */
export function TaskAvailabilityBadge({ taskId, className }: { taskId: string; className?: string }) {
    const { blocks, available } = useEpics()
    const pending = blocks[taskId]
    if (pending?.length) {
        const detail = pending.map((item) => `${item.label}: ${item.message}`).join("\n")
        return (
            <span className={cn(chip, "border-warning/40 bg-warning/10 text-warning", className)} title={detail} data-testid="task-blocked">
                <Lock className="h-3 w-3" aria-hidden /> Bloqueada por {pending.length === 1 ? pending[0]!.label : pending.length}
            </span>
        )
    }
    if (!available.has(taskId)) return null
    return (
        <span className={cn(chip, "border-success/40 bg-success/10 text-success", className)} title="Sem pré-requisito pendente: pode começar" data-testid="task-available">
            <LockOpen className="h-3 w-3" aria-hidden /> Disponível
        </span>
    )
}

/** Épico da tarefa (em qualquer coluna) e a situação dos pré-requisitos. Nada nas tarefas sem épico. */
export function EpicTaskBadges({ task, className }: { task: Pick<TaskDto, "id" | "kind" | "epicId">; className?: string }) {
    const { byId } = useEpics()
    if (task.kind === "epic") {
        const own = byId.get(task.id)
        return (
            <span className={cn("inline-flex min-w-0 items-center gap-1", className)}>
                <span className={cn(chip, "border-primary/40 bg-primary/10 text-primary")}>Épico</span>
                {own && own.progress.percent !== null && <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{own.progress.percent}%</span>}
            </span>
        )
    }
    const epic = task.epicId ? byId.get(task.epicId) : undefined
    if (!epic) return null
    return (
        <span className={cn("inline-flex min-w-0 flex-wrap items-center gap-1", className)} data-testid="task-epic">
            <EpicBadge epic={epic} />
            <TaskAvailabilityBadge taskId={task.id} />
        </span>
    )
}
