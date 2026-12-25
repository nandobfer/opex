"use client"

import { Loader2, PlayCircle, RotateCw, Undo2, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DISPATCH_MAX_ATTEMPTS } from "../../execution/constants"
import type { IneligibleReason } from "../../execution/eligibility"
import type { EpicTaskExecutionAction } from "../../execution/schemas"
import type { EpicTaskExecutionDto } from "../../execution/types"
import { useEpicExecutionMutations } from "../../hooks/useEpicExecution"

interface Notice {
    message: string
    action: EpicTaskExecutionAction
    button: string
    describe: (label: string) => string
    icon: LucideIcon
}

const NOTICES: Partial<Record<IneligibleReason, Notice>> = {
    withdrawn: { message: "Retirada por você. A automação não coloca esta entrega na fila de novo sozinha.", action: "return", button: "Devolver à automação", describe: (label) => `Devolver ${label} à automação`, icon: Undo2 },
    failed: { message: `Não foi possível abrir a mesa depois de ${DISPATCH_MAX_ATTEMPTS} tentativas.`, action: "retry", button: "Tentar novamente", describe: (label) => `Tentar abrir a mesa de ${label} novamente`, icon: RotateCw },
    awaiting_release: { message: "Aprovada na análise: aguarda sua liberação. Nada começa sozinho até você liberar ou abrir a mesa.", action: "release", button: "Liberar para o automático", describe: (label) => `Liberar ${label} para o automático`, icon: PlayCircle },
}

/** Entrega que a automação não toca: retirada pelo dono, mesa que não abriu ou aprovada numa análise e ainda não liberada. */
export function TaskExecutionNotice({ epicId, label, task }: { epicId: string; label: string; task: EpicTaskExecutionDto }) {
    const { changeTask } = useEpicExecutionMutations(epicId)
    const notice = task.ineligible && NOTICES[task.ineligible]
    if (!notice) return null
    const Icon = changeTask.isPending ? Loader2 : notice.icon
    return (
        <div role="status" className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
            <p>{notice.message}</p>
            <Button type="button" variant="outline" size="sm" className="h-8 w-full bg-transparent" disabled={changeTask.isPending} aria-label={notice.describe(label)} onClick={() => changeTask.mutate({ taskId: task.taskId, action: notice.action })}>
                <Icon className={changeTask.isPending ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} aria-hidden /> {notice.button}
            </Button>
        </div>
    )
}
