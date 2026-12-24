"use client"

import { Loader2, RotateCw, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DISPATCH_MAX_ATTEMPTS } from "../../execution/constants"
import type { EpicTaskExecutionDto } from "../../execution/types"
import { useEpicExecutionMutations } from "../../hooks/useEpicExecution"

/** Entrega que a automação deixou parada: retirada da fila pelo dono ou mesa que não abriu. */
export function TaskExecutionNotice({ epicId, label, task }: { epicId: string; label: string; task: EpicTaskExecutionDto }) {
    const { changeTask } = useEpicExecutionMutations(epicId)
    if (task.ineligible !== "withdrawn" && task.ineligible !== "failed") return null
    const withdrawn = task.ineligible === "withdrawn"
    const Icon = changeTask.isPending ? Loader2 : withdrawn ? Undo2 : RotateCw
    return (
        <div role="status" className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
            <p>{withdrawn ? "Retirada por você. A automação não coloca esta entrega na fila de novo sozinha." : `Não foi possível abrir a mesa depois de ${DISPATCH_MAX_ATTEMPTS} tentativas.`}</p>
            <Button type="button" variant="outline" size="sm" className="h-8 w-full bg-transparent" disabled={changeTask.isPending} aria-label={withdrawn ? `Devolver ${label} à automação` : `Tentar abrir a mesa de ${label} novamente`} onClick={() => changeTask.mutate({ taskId: task.taskId, action: withdrawn ? "return" : "retry" })}>
                <Icon className={changeTask.isPending ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} aria-hidden /> {withdrawn ? "Devolver à automação" : "Tentar novamente"}
            </Button>
        </div>
    )
}
