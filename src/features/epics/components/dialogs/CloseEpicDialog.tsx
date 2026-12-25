"use client"

import { useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Field } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import type { BoardColumnView } from "@/features/tasks/board"
import { BoardColumnPicker } from "@/features/tasks/components/BoardColumnPicker"
import type { CloseEpicInput } from "../../schemas"
import type { EpicSummaryDto } from "../../types"

export type CloseEpicMode = "conclude" | "archive"

interface CloseEpicDialogProps {
    epic: EpicSummaryDto
    mode: CloseEpicMode | null
    columns: readonly BoardColumnView[]
    /** Tarefas que ainda estão na coluna do épico. */
    remaining: number
    pending: boolean
    onConfirm: (mode: CloseEpicMode, input: CloseEpicInput) => void
    onClose: () => void
}

/** Concluir ou arquivar o épico, com a remoção opcional da coluna e o destino dos cards que restarem. */
export function CloseEpicDialog({ epic, mode, columns, remaining, pending, onConfirm, onClose }: CloseEpicDialogProps) {
    const [removeColumn, setRemoveColumn] = useState(false)
    const [target, setTarget] = useState<string | null>(null)
    const [keepMonitoring, setKeepMonitoring] = useState(true)
    // Mantém o texto durante a animação de saída.
    const [shown, setShown] = useState<CloseEpicMode>("conclude")
    const [previous, setPrevious] = useState<CloseEpicMode | null>(null)
    if (mode !== previous) {
        setPrevious(mode)
        if (mode) {
            setShown(mode)
            setRemoveColumn(false)
            setTarget(null)
            setKeepMonitoring(true)
        }
    }
    const conclude = shown === "conclude"
    const monitored = epic.monitoring !== "disabled"
    const missingTarget = removeColumn && remaining > 0 && !target

    return (
        <ConfirmDialog
            open={mode !== null}
            onOpenChange={(open) => !open && onClose()}
            title={conclude ? `Concluir o épico ${epic.code}?` : `Arquivar o épico ${epic.code}?`}
            description={conclude ? "A tarefa principal vai para a coluna de conclusão do projeto e a issue dela é fechada." : "O épico sai das listas ativas. As tarefas continuam vinculadas e ele pode ser reaberto."}
            confirmLabel={conclude ? "Concluir épico" : "Arquivar épico"}
            pending={pending}
            onConfirm={() => !missingTarget && mode && onConfirm(mode, { removeColumn, moveRemainingTo: removeColumn ? target : null, ...(conclude && monitored ? { keepMonitoring } : {}) })}
        >
            {monitored &&
                (conclude ? (
                    <div className="mb-3 flex items-center justify-between gap-3 rounded-md border p-3">
                        <div className="min-w-0 space-y-1">
                            <Label htmlFor="epic-keep-monitoring" className="text-sm">
                                Manter o acompanhamento
                            </Label>
                            <p className="text-xs text-muted-foreground">O Opex continua reavaliando o épico em produção depois da entrega.</p>
                        </div>
                        <Switch id="epic-keep-monitoring" checked={keepMonitoring} onCheckedChange={setKeepMonitoring} disabled={pending} />
                    </div>
                ) : (
                    <p className="mb-3 text-sm">O acompanhamento é desativado e a análise automática em andamento é cancelada. Reabrir o épico não o ativa de novo.</p>
                ))}
            {epic.columnKey && (
                <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3 rounded-md border p-3">
                        <Label htmlFor="epic-remove-column" className="text-sm">
                            Remover a coluna &quot;{epic.columnName}&quot; do quadro
                        </Label>
                        <Switch id="epic-remove-column" checked={removeColumn} onCheckedChange={setRemoveColumn} disabled={pending} />
                    </div>
                    <AnimatePresence initial={false}>
                        {removeColumn && (
                            <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.15 }}>
                                <Field
                                    id="epic-remaining"
                                    label={remaining ? `Para onde vão ${remaining === 1 ? "a tarefa que ainda está" : `as ${remaining} tarefas que ainda estão`} na coluna` : "Destino do que restar na coluna (opcional)"}
                                    error={missingTarget ? "Escolha a coluna de destino" : undefined}
                                >
                                    <BoardColumnPicker id="epic-remaining" columns={columns.filter((column) => column.key !== epic.columnKey)} value={target} onChange={setTarget} placeholder="Escolha a coluna" searchLabel="Buscar coluna" invalid={missingTarget} />
                                </Field>
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>
            )}
        </ConfirmDialog>
    )
}
