"use client"

import { AnimatePresence, motion } from "framer-motion"
import { AlertCircle, CheckCircle2 } from "lucide-react"
import type { FormStatus } from "./form-status"

/** Status ao lado do Salvar das páginas de formulário (o de erro leva à primeira seção com erro). */
export function FormStatusText<S extends string>({ status, onGoTo }: { status: FormStatus<S>; onGoTo: (section: S) => void }) {
    return (
        <AnimatePresence mode="wait" initial={false}>
            <motion.span key={status.kind === "saved" ? "saved" : status.text} initial={{ opacity: 0, y: 2 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -2 }} transition={{ duration: 0.15 }} role="status" className="text-xs">
                {status.kind === "error" ? (
                    <button type="button" className="flex items-center gap-1.5 text-destructive hover:underline" onClick={() => onGoTo(status.section)}>
                        <AlertCircle className="h-3.5 w-3.5" aria-hidden /> {status.text}
                    </button>
                ) : status.kind === "dirty" ? (
                    <span className="text-muted-foreground">{status.text}</span>
                ) : (
                    <span className="flex items-center gap-1.5 text-muted-foreground">
                        <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden /> Tudo salvo
                    </span>
                )}
            </motion.span>
        </AnimatePresence>
    )
}
