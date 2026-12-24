"use client"

import { AnimatePresence, motion } from "framer-motion"
import { AlertTriangle, CornerDownRight } from "lucide-react"
import type { OpexFileDto, OpexSteerState } from "../../types"
import { OpexMessageFiles } from "./OpexMessageFiles"

/** Balão de uma mensagem do usuário: arquivos e texto. */
export function UserBubble({ text, files }: { text: string; files: OpexFileDto[] }) {
    return (
        <>
            <OpexMessageFiles files={files} />
            {text && <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm border border-primary/30 bg-primary/15 px-3.5 py-2 text-sm text-foreground">{text}</div>}
        </>
    )
}

/** Marca discreta da mensagem enviada durante a execução (OPE-280): esperando a entrega, entregue ou sem turno. */
export function SteerNote({ state, error }: { state: OpexSteerState; error?: string | null }) {
    if (state === "failed") {
        return (
            <p className="flex max-w-[85%] items-start gap-1 text-[11px] text-destructive" role="alert">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">Não respondida: {error ?? "o agente não pôde começar"}. Ela entra junto da próxima mensagem.</span>
            </p>
        )
    }
    return (
        <p className="flex items-center gap-1 text-[10px] text-muted-foreground/80" data-testid="opex-steer-note" data-state={state}>
            <CornerDownRight className="h-3 w-3 shrink-0" aria-hidden />
            Enviada durante a execução
            <AnimatePresence initial={false}>
                {state === "pending" && (
                    <motion.span key="waiting" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                        · aguardando a próxima etapa
                    </motion.span>
                )}
            </AnimatePresence>
        </p>
    )
}

/**
 * Mensagem enviada durante a execução, dentro da resposta. A entrada só desloca (sem opacidade): para quem enviou, ela
 * toma o lugar da mensagem otimista, que já estava na tela.
 */
export function SteerBubble({ text, files, state }: { text: string; files: OpexFileDto[]; state: OpexSteerState }) {
    return (
        <motion.div initial={{ y: 6 }} animate={{ y: 0 }} transition={{ duration: 0.2, ease: "easeOut" }} className="flex flex-col items-end gap-1 py-1" data-testid="opex-steer-message">
            <UserBubble text={text} files={files} />
            <SteerNote state={state} />
        </motion.div>
    )
}
