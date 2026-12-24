"use client"

import { useState } from "react"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { PAUSE_REASON_MAX } from "../../execution/constants"
import type { EpicSummaryDto } from "../../types"

interface ReopenEpicDialogProps {
    epic: EpicSummaryDto
    open: boolean
    /** A retomada foi pedida para acrescentar entregas. */
    adding?: boolean
    pending: boolean
    onConfirm: (reason: string | undefined) => void
    onClose: () => void
}

/** Retomar o desenvolvimento de um épico encerrado: mostra o impacto antes de confirmar. */
export function ReopenEpicDialog({ epic, open, adding = false, pending, onConfirm, onClose }: ReopenEpicDialogProps) {
    const [reason, setReason] = useState("")
    const effects = [
        epic.columnKey ? `A tarefa principal volta para a coluna "${epic.columnName}".` : `A coluna "${epic.columnName}" é criada de novo no quadro.`,
        "A issue do épico é reaberta no GitHub.",
        "Começa um novo ciclo. As entregas e as métricas dos ciclos anteriores são mantidas.",
        "Nenhuma mesa abre sozinha: a execução automática fica desligada até você iniciar o épico.",
    ]
    return (
        <ConfirmDialog
            open={open}
            onOpenChange={(next) => {
                if (next) return
                setReason("")
                onClose()
            }}
            title={`Retomar o desenvolvimento de ${epic.code}?`}
            description={adding ? "O épico está encerrado. Para adicionar trabalho, ele precisa voltar a ficar ativo." : "O épico volta a ficar ativo e pode receber novas entregas."}
            confirmLabel={adding ? "Retomar e adicionar trabalho" : "Retomar desenvolvimento"}
            pending={pending}
            onConfirm={() => onConfirm(reason.trim() || undefined)}
        >
            <div className="space-y-4">
                <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground" aria-label="O que muda">
                    {effects.map((effect) => (
                        <li key={effect}>{effect}</li>
                    ))}
                </ul>
                <Field id="epic-reopen-reason" label="Motivo (opcional)">
                    <Textarea id="epic-reopen-reason" rows={2} maxLength={PAUSE_REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Ex.: novos requisitos do cliente" disabled={pending} />
                </Field>
            </div>
        </ConfirmDialog>
    )
}
