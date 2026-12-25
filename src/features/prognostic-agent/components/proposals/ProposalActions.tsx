"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowRight, Check, Loader2, Pencil, RotateCcw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ReasonButton } from "@/components/ui/reason-button"
import { ResumeEpicButton } from "@/features/epics/components/dialogs/ResumeEpicButton"
import { useWithReturn } from "@/features/observability/hooks/useWithReturn"
import { taskPath } from "@/features/tasks/constants"
import { useProposalActions } from "../../hooks/useProposals"
import type { ProposalDto } from "../../types"
import { ApproveProposalsDialog } from "./ApproveProposalsDialog"
import { DiscardProposalDialog } from "./DiscardProposalDialog"
import { ProposalEditDialog } from "./ProposalEditDialog"

type OpenDialog = "approve" | "edit" | "discard"

interface ProposalActionsProps {
    proposal: ProposalDto
    /** Por que o épico não aceita tarefas agora. */
    blocked?: string | null
    /** Quem mostra abre a aprovação; ausente = o diálogo abre aqui. */
    onApprove?: () => void
}

/** Decisões possíveis na situação atual. */
export function ProposalActions({ proposal, blocked = null, onApprove }: ProposalActionsProps) {
    const [dialog, setDialog] = useState<OpenDialog | null>(null)
    const { reopen } = useProposalActions(proposal.id)
    const withReturn = useWithReturn()
    const { status, task } = proposal
    const close = () => setDialog(null)
    const approve = onApprove ?? (() => setDialog("approve"))
    return (
        <div className="flex flex-wrap items-center gap-2">
            {status === "open" && (
                <>
                    <ReasonButton size="sm" disabledReason={blocked ?? (proposal.brief ? null : "Edite a proposta e complete a experiência, o aceite e os testes")} onClick={approve}>
                        <Check aria-hidden /> Aprovar
                    </ReasonButton>
                    {blocked && <ResumeEpicButton epicId={proposal.epicId} />}
                    <Button type="button" size="sm" variant="outline" onClick={() => setDialog("edit")}>
                        <Pencil aria-hidden /> Editar
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setDialog("discard")}>
                        <Trash2 aria-hidden /> Descartar
                    </Button>
                </>
            )}
            {status === "converting" && (
                <Button type="button" size="sm" variant="outline" onClick={approve}>
                    <Loader2 className="motion-safe:animate-spin" aria-hidden /> Ver a criação da tarefa
                </Button>
            )}
            {status === "accepted" &&
                (task ? (
                    <Button asChild size="sm" variant="outline">
                        <Link href={withReturn(taskPath(task))}>
                            Abrir {task.code} <ArrowRight aria-hidden />
                        </Link>
                    </Button>
                ) : (
                    <p className="text-sm text-muted-foreground">A tarefa criada foi excluída.</p>
                ))}
            {status === "discarded" && (
                <Button type="button" size="sm" variant="outline" disabled={reopen.isPending} onClick={() => reopen.mutate(proposal.version)}>
                    <RotateCcw aria-hidden /> Reabrir
                </Button>
            )}
            {dialog === "approve" && <ApproveProposalsDialog epicId={proposal.epicId} ids={[proposal.id]} operationKey={status === "converting" ? proposal.operationKey : null} onClose={close} />}
            {dialog === "edit" && <ProposalEditDialog proposal={proposal} onClose={close} />}
            {dialog === "discard" && <DiscardProposalDialog proposal={proposal} onClose={close} />}
        </div>
    )
}
