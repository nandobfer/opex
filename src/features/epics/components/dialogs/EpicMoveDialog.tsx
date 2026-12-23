"use client"

import { useState } from "react"
import { Loader2 } from "lucide-react"
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import type { EpicMoveQuestion } from "../../move-guard"
import { useEpics } from "../EpicsProvider"

interface EpicMoveDialogProps {
    question: EpicMoveQuestion | null
    linking: boolean
    onLinkAndMove: () => void
    onMoveOnly: () => void
    onCancel: () => void
}

/** Mover para a coluna de um épico: vincular também, só mover ou desistir. */
export function EpicMoveDialog({ question, linking, onLinkAndMove, onMoveOnly, onCancel }: EpicMoveDialogProps) {
    const { byId } = useEpics()
    // Mantém o texto durante a animação de saída.
    const [last, setLast] = useState(question)
    if (question && question !== last) setLast(question)
    const shown = question ?? last
    if (!shown) return null
    const { epic, outsiders, transfers } = shown
    const one = outsiders.length === 1
    const subject = one ? outsiders[0]!.code : `${outsiders.length} tarefas`
    const from = [...new Set(transfers.map((task) => byId.get(task.epicId!)?.code ?? "outro épico"))].join(", ")

    return (
        <AlertDialog open={question !== null} onOpenChange={(open) => !open && !linking && onCancel()}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{transfers.length ? `Transferir para o épico ${epic.code}?` : `Vincular ao épico ${epic.code}?`}</AlertDialogTitle>
                    <AlertDialogDescription>
                        {`${subject} ${one ? "vai" : "vão"} para a coluna "${epic.columnName}". `}
                        {transfers.length
                            ? `${transfers.length === outsiders.length ? (one ? "Ela já faz" : "Elas já fazem") : `${transfers.length} já ${transfers.length === 1 ? "faz" : "fazem"}`} parte de ${from}: vincular transfere para ${epic.code}. "Só mover" mantém o vínculo atual.`
                            : `Vincular inclui no progresso de "${epic.title}". "Só mover" muda apenas a coluna.`}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel disabled={linking}>Cancelar</AlertDialogCancel>
                    <Button type="button" variant="outline" onClick={onMoveOnly} disabled={linking}>
                        Só mover
                    </Button>
                    <Button type="button" onClick={onLinkAndMove} disabled={linking}>
                        {linking && <Loader2 className="animate-spin" aria-hidden />} {transfers.length ? "Transferir e mover" : "Vincular e mover"}
                    </Button>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}
