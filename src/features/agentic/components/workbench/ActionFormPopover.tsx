"use client"

import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { StickyHoverPopover } from "@/components/ui/sticky-hover-popover"
import type { FieldAttachments } from "../../hooks/useWorkbenchFiles"
import { FeedbackComposer, type FeedbackCopy } from "./FeedbackComposer"

/** `data-testid` comum aos popovers da barra (Implementar e os feedbacks usam o mesmo componente). */
export const ACTION_FORM_POPOVER_TEST_ID = "workbench-action-form-popover"

export interface ActionFormPopoverProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    trigger: ReactNode
    id: string
    copy: FeedbackCopy
    hint?: string
    submitIcon?: LucideIcon
    /** 0 = pode enviar vazio (Implementar); 3 nos feedbacks. */
    minLength: number
    replyPriority?: number
    value: string
    onValueChange: (value: string) => void
    attachments: FieldAttachments
    pending: boolean
    /** Não abre (hover, foco, toque) com o botão bloqueado; um painel já aberto continua aberto. */
    disabled?: boolean
    touchOpensInsteadOfClick?: boolean
    /** Bloqueio do envio além dos anexos (o motivo vai no `title` do botão). */
    blockReason?: string | null
    onSubmit: (text: string) => void
}

/**
 * Popover de formulário dos botões da barra da mesa (OPE-245): título, campo com anexos, dica e
 * Cancelar/enviar, aberto no hover do botão e fechado só por clique fora, Esc ou Cancelar. O texto vive fora
 * (rascunho da mesa, `useWorkbenchDraft`): fechar não perde o que foi digitado. Usado pelo Implementar
 * ("Informações adicionais") e pelos quatro feedbacks ao planejador.
 */
export function ActionFormPopover({ open, onOpenChange, trigger, id, copy, hint, submitIcon, minLength, replyPriority, value, onValueChange, attachments, pending, disabled, touchOpensInsteadOfClick, blockReason, onSubmit }: ActionFormPopoverProps) {
    return (
        <StickyHoverPopover open={open} onOpenChange={onOpenChange} trigger={trigger} label={copy.title} disabled={disabled} touchOpensInsteadOfClick={touchOpensInsteadOfClick} testId={ACTION_FORM_POPOVER_TEST_ID}>
            <FeedbackComposer
                inline={false}
                id={id}
                copy={copy}
                hint={hint}
                submitIcon={submitIcon}
                minLength={minLength}
                replyPriority={replyPriority}
                value={value}
                onValueChange={onValueChange}
                attachments={attachments}
                pending={pending}
                blockReason={blockReason}
                onCancel={() => onOpenChange(false)}
                onSubmit={onSubmit}
            />
        </StickyHoverPopover>
    )
}
