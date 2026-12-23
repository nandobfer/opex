"use client"

import { useCallback, useState } from "react"
import type { TaskDto } from "@/features/tasks/types"
import { useEpics } from "../components/EpicsProvider"
import { epicMoveQuestion, type EpicMoveQuestion } from "../move-guard"
import { useEpicChildrenMutations } from "./useEpics"

interface PendingMove extends EpicMoveQuestion {
    run: () => void
}

/**
 * Antes de mover para a coluna de um épico, pergunta se a tarefa também passa a fazer parte dele. `guard` devolve `false`
 * quando a mudança ficou esperando a resposta (o quadro devolve o card ao lugar).
 */
export function useEpicMoveGuard() {
    const { byColumn } = useEpics()
    const { link } = useEpicChildrenMutations()
    const [pending, setPending] = useState<PendingMove | null>(null)

    const guard = useCallback(
        (tasks: readonly TaskDto[], target: string, run: () => void): boolean => {
            const question = epicMoveQuestion(tasks, byColumn.get(target))
            if (!question) {
                run()
                return true
            }
            setPending({ ...question, run })
            return false
        },
        [byColumn],
    )

    const moveOnly = () => {
        pending?.run()
        setPending(null)
    }
    const linkAndMove = async () => {
        if (!pending) return
        try {
            await link.mutateAsync({ epicId: pending.epic.id, taskIds: pending.outsiders.map((task) => task.id), transfer: pending.transfers.length > 0 })
            pending.run()
            setPending(null)
        } catch {
            // Toast já mostrado; o diálogo fica aberto para decidir de novo.
        }
    }

    return { guard, dialog: { question: pending, linking: link.isPending, onLinkAndMove: linkAndMove, onMoveOnly: moveOnly, onCancel: () => setPending(null) } }
}
