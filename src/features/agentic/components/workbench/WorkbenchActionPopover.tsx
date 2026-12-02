"use client"

import { Hammer } from "lucide-react"
import { REPLY_PRIORITY } from "@/components/agent-reply/ReplyTargetProvider"
import type { FieldAttachments } from "../../hooks/useWorkbenchFiles"
import { useWorkbenchDraft, type WorkbenchDraftField } from "../../hooks/useWorkbenchDraft"
import { FEEDBACK, type ActionItemId, type WorkbenchActionItem } from "../../workbench-action-items"
import { ActionFormPopover } from "./ActionFormPopover"
import { IMPLEMENT_HINT, IMPLEMENT_INFO_LABEL, IMPLEMENT_INFO_PLACEHOLDER } from "./ImplementInfoField"
import { WorkbenchActionButton } from "./WorkbenchActionButton"

/** Botões da linha do desktop que abrem o popover de formulário (OPE-245, D1): Implementar e os 4 feedbacks. */
export const hasActionPopover = (id: ActionItemId): id is WorkbenchDraftField => id === "implement" || id in FEEDBACK

const IMPLEMENT_COPY = { title: IMPLEMENT_INFO_LABEL, placeholder: IMPLEMENT_INFO_PLACEHOLDER, submit: "Implementar" }

interface WorkbenchActionPopoverProps {
    item: WorkbenchActionItem & { id: WorkbenchDraftField }
    workbenchId: string
    open: boolean
    onOpenChange: (open: boolean) => void
    reconnecting: boolean
    onSelect: (item: WorkbenchActionItem) => void
    attachments: FieldAttachments
    pending: boolean
    /**
     * Implementar: o que impede abrir o popover (ação em andamento ou decisões do Agente Sentinela). O anexo
     * subindo ou com erro NÃO impede: o popover é o único lugar para remover ou reenviar o arquivo no desktop.
     */
    implementOpenBlockReason?: string | null
    onSubmit: (text: string) => void
}

/**
 * Um botão da linha com o seu popover de formulário (desktop). Implementar: "Informações adicionais
 * (opcional)", envio vazio permitido, o clique do mouse no botão continua implementando e o primeiro toque
 * abre o popover. Feedbacks: o texto (mínimo 3 caracteres) vai ao planejador. O rascunho é da mesa e do campo.
 */
export function WorkbenchActionPopover({ item, workbenchId, open, onOpenChange, reconnecting, onSelect, attachments, pending, implementOpenBlockReason = null, onSubmit }: WorkbenchActionPopoverProps) {
    const draft = useWorkbenchDraft(workbenchId, item.id)
    const implement = item.id === "implement"
    // Com anexos na fila (subindo ou com erro), o popover do Implementar sempre abre para mostrá-los.
    const blocked = implement ? attachments.items.length === 0 && implementOpenBlockReason !== null : item.disabledReason !== null
    return (
        <ActionFormPopover
            open={open}
            onOpenChange={onOpenChange}
            trigger={<WorkbenchActionButton item={item} reconnecting={reconnecting} onSelect={onSelect} popoverOpen={open} />}
            id={implement ? "workbench-implement-info" : "workbench-feedback"}
            copy={implement ? IMPLEMENT_COPY : FEEDBACK[item.id as Exclude<WorkbenchDraftField, "implement">]}
            hint={implement ? IMPLEMENT_HINT : undefined}
            submitIcon={implement ? Hammer : undefined}
            minLength={implement ? 0 : 3}
            replyPriority={implement ? REPLY_PRIORITY.extra : REPLY_PRIORITY.message}
            value={draft.value}
            onValueChange={draft.setValue}
            attachments={attachments}
            pending={pending}
            disabled={blocked}
            touchOpensInsteadOfClick={implement}
            // Implementar: anexo subindo ou decisões do Sentinela também bloqueiam o envio pelo popover.
            blockReason={implement ? item.title : null}
            onSubmit={onSubmit}
        />
    )
}
