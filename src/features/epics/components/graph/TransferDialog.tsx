"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import type { EpicSummaryDto } from "../../types"
import { useEpics } from "../EpicsProvider"
import { EpicPicker } from "../fields/EpicPicker"

interface TransferDialogProps {
    /** Código da tarefa. */
    label: string
    fromEpicId: string
    pending: boolean
    onConfirm: (epic: EpicSummaryDto) => void
    onClose: () => void
}

/** Transferência de uma entrega para outro épico ativo. */
export function TransferDialog({ label, fromEpicId, pending, onConfirm, onClose }: TransferDialogProps) {
    const { epics, byId } = useEpics()
    const [target, setTarget] = useState<string | null>(null)
    const epic = target ? byId.get(target) : undefined
    return (
        <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Transferir {label} para outro épico</DialogTitle>
                    <DialogDescription>A tarefa sai deste épico e vai para a coluna do novo. As dependências dela continuam valendo.</DialogDescription>
                </DialogHeader>
                <Field id="epic-graph-transfer" label="Épico de destino">
                    <EpicPicker id="epic-graph-transfer" epics={epics.filter((item) => item.id !== fromEpicId)} value={target} onChange={setTarget} disabled={pending} />
                </Field>
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                        Cancelar
                    </Button>
                    <Button type="button" disabled={!epic || pending} onClick={() => epic && onConfirm(epic)}>
                        {pending ? "Transferindo…" : "Transferir"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
