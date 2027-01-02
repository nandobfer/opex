"use client"

import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { ArrowUp, Loader2, Square } from "lucide-react"
import { AttachButton, pasteFiles } from "@/components/chat-attachments/AttachButton"
import type { OpexUploadItem } from "../../hooks/useOpexUploads"
import { OpexAttachmentChips } from "./OpexAttachmentChips"
import { OpexReturnedMessages } from "./OpexReturnedMessages"
import { Button } from "@/components/ui/button"
import { ReplyTextarea } from "@/components/agent-reply/ReplyTextarea"
import { REPLY_PRIORITY } from "@/components/agent-reply/ReplyTargetProvider"
import { useIsTouch } from "@/hooks/useMediaQuery"
import { cn } from "@/lib/utils"
import { OPEX_MESSAGE_MAX } from "../../constants"
import { useOpexScope } from "../OpexScopeProvider"
import { joinDrafts, useComposerDraft, useReturnedDrafts } from "../../hooks/useComposerDraft"


export interface OpexComposerHandle {
    focus: () => void
    setText: (text: string) => void
    getText: () => string
    /** Devolve o texto de um envio que falhou, sem apagar o que foi digitado depois: no campo ou, se não couber, acima dele. */
    restoreText: (text: string) => void
}

/** Arquivos da próxima mensagem (fila de envio da sessão). */
export interface OpexComposerAttachments {
    items: OpexUploadItem[]
    onFiles: (files: File[]) => void
    onRetry: (localId: string) => void
    onRemove: (localId: string) => void
    /** Anexos ligados (padrão). Desligado, o botão de anexar e a colagem de arquivos somem (OPE-160). */
    enabled?: boolean
}

interface OpexComposerProps {
    onSend: (text: string) => void
    attachments: OpexComposerAttachments
    onStop: () => void
    /** O agente está respondendo: mostra Parar ao lado de Enviar (a mensagem entra no turno em andamento, OPE-280). */
    running: boolean
    sending: boolean
    stopping: boolean
    disabledReason?: string | null
    /** Texto inicial (ex.: digitado na "Nova sessão" antes de anexar um arquivo). */
    initialText?: string
    /** Aba do rascunho guardado no navegador (id da sessão ou a "Nova sessão"); sem ela, nada é guardado. */
    draftId?: string
    /** Mudar o valor devolve o foco ao campo já montado (ex.: "Nova sessão" pelo Ctrl+O, OPE-198). */
    focusKey?: number
}

const MAX_HEIGHT = 180

/** Campo do chat: Enter envia e Shift+Enter quebra linha; no toque, Enter quebra linha e o botão envia. Cresce até ~7 linhas. */
export const OpexComposer = forwardRef<OpexComposerHandle, OpexComposerProps>(function OpexComposer({ onSend, attachments, onStop, running, sending, stopping, disabledReason, initialText, draftId, focusKey }, ref) {
    const agentLabel = useOpexScope().agent.label
    const touch = useIsTouch()
    const draft = useComposerDraft(draftId)
    const [text, setTextState] = useState(() => initialText ?? draft.initial)
    // Toda mudança do campo grava o rascunho da aba: fechar o popover desmonta o chat (OPE-195).
    const saveDraft = draft.save
    const setText = useCallback(
        (value: string) => {
            setTextState(value)
            saveDraft(value)
        },
        [saveDraft],
    )
    const textRef = useRef(text)
    useEffect(() => {
        textRef.current = text
    }, [text])
    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const returned = useReturnedDrafts(draftId)
    const { change: changeReturned, absorb: absorbReturned } = returned

    // Envio que falhou com o chat fechado: volta ao campo ao reabrir.
    useEffect(() => {
        const value = absorbReturned(textRef.current)
        if (value !== null) setText(value)
    }, [absorbReturned, setText])

    /** Leva o envio devolvido para o campo; se os dois não couberem, trocam de lugar. */
    const takeReturned = (index: number) => {
        const value = returned.texts[index]
        if (value === undefined) return
        const joined = joinDrafts(value, text)
        changeReturned((texts) => texts.flatMap((item, position) => (position !== index ? [item] : joined === null ? [text] : [])))
        setText(joined ?? value)
        textareaRef.current?.focus()
    }

    useImperativeHandle(
        ref,
        () => ({
            focus: () => textareaRef.current?.focus(),
            setText: (value: string) => setText(value),
            getText: () => textRef.current,
            restoreText: (value: string) => {
                const joined = joinDrafts(value, textRef.current)
                if (joined === null) changeReturned((texts) => [...texts, value])
                else setText(joined)
            },
        }),
        [setText, changeReturned],
    )

    useEffect(() => {
        textareaRef.current?.focus({ preventScroll: true })
    }, [focusKey])

    useLayoutEffect(() => {
        const element = textareaRef.current
        if (!element) return
        element.style.height = "auto"
        element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT)}px`
    }, [text])

    const blocked = Boolean(disabledReason)
    const uploading = attachments.items.some((item) => item.status === "uploading" || item.status === "confirming")
    const failed = attachments.items.some((item) => item.status === "error")
    const ready = attachments.items.filter((item) => item.status === "done").length
    const hasContent = text.trim().length > 0 || ready > 0
    const canSend = !blocked && !sending && !uploading && !failed && hasContent
    const sendHint = uploading ? "Aguarde o envio dos arquivos" : failed ? "Remova ou reenvie os arquivos com erro" : `${running ? "Enviar para a resposta em andamento" : "Enviar"}${touch ? "" : " (Enter)"}`

    const canAttach = attachments.enabled !== false
    const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
        if (canAttach) pasteFiles(event, attachments.onFiles, blocked)
    }

    const submit = () => {
        if (!canSend) return
        onSend(text.trim())
        setText("")
    }

    const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
        // No toque, só o atalho de um teclado físico envia (Ctrl/⌘+Enter).
        const sends = touch ? event.ctrlKey || event.metaKey : !event.shiftKey
        if (event.key === "Enter" && sends && !event.nativeEvent.isComposing) {
            event.preventDefault()
            submit()
        }
    }

    return (
        <div className="border-t bg-background/60 px-3 pb-3 pt-2.5">
            <OpexReturnedMessages texts={returned.texts} onUse={takeReturned} onDiscard={(index) => changeReturned((texts) => texts.filter((_, position) => position !== index))} />
            <OpexAttachmentChips items={attachments.items} onRetry={attachments.onRetry} onRemove={attachments.onRemove} />
            <div className={cn("flex items-end gap-2 rounded-xl border bg-card px-3 py-2 shadow-sm transition-colors focus-within:border-primary/60", blocked && "opacity-70")}>
                {canAttach && <AttachButton onFiles={attachments.onFiles} disabled={blocked} title="Anexar arquivos (ou cole/arraste no chat)" />}
                <ReplyTextarea
                    ref={textareaRef}
                    vim={false}
                    rows={1}
                    value={text}
                    onValueChange={(value) => setText(value.slice(0, OPEX_MESSAGE_MAX))}
                    replyPriority={REPLY_PRIORITY.chat}
                    maxLength={OPEX_MESSAGE_MAX}
                    disabled={blocked}
                    onKeyDown={onKeyDown}
                    enterKeyHint={touch ? "enter" : undefined}
                    onPaste={onPaste}
                    placeholder={blocked ? (disabledReason ?? "") : `Peça algo ao ${agentLabel}…`}
                    aria-label={`Mensagem para o ${agentLabel}`}
                    data-ctrl-enter-ignore
                    className="max-h-[180px] min-h-[24px] flex-1 resize-none border-0 bg-transparent p-0 text-sm shadow-none focus-visible:ring-0"
                />
                <AnimatePresence initial={false}>
                    {running && (
                        <motion.span key="stop" className="shrink-0" initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.7 }} transition={{ duration: 0.15 }}>
                            <Button type="button" size="icon" variant="secondary" className="h-8 w-8 rounded-full" onClick={onStop} disabled={stopping} aria-label="Parar resposta" title="Parar resposta">
                                {stopping ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Square className="h-3.5 w-3.5 fill-current" aria-hidden />}
                            </Button>
                        </motion.span>
                    )}
                </AnimatePresence>
                <Button type="button" size="icon" className="h-8 w-8 shrink-0 rounded-full" onClick={submit} disabled={!canSend} aria-label="Enviar mensagem" title={sendHint}>
                    {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ArrowUp className="h-4 w-4" aria-hidden />}
                </Button>
            </div>
            <p className="mt-1.5 px-1 text-[10px] text-muted-foreground/70">{touch ? "Enter quebra linha · toque na seta para enviar" : `Enter envia · Shift+Enter quebra linha${canAttach ? " · cole ou arraste arquivos" : ""}`} · ações destrutivas pedem sua confirmação</p>
        </div>
    )
})
