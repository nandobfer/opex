"use client"

import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { AlertTriangle } from "lucide-react"

/** Aviso discreto quando o layout do mural deu erro de JavaScript (OPE-255). */
export function MuralErrorNotice({ message }: { message: string | null }) {
    const reduce = useReducedMotion()
    return (
        <AnimatePresence initial={false}>
            {message && (
                <motion.p
                    key="mural-error"
                    role="status"
                    data-testid="mural-error-notice"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: reduce ? 0 : 0.2 }}
                    className="flex items-start gap-2 overflow-hidden border-b border-border bg-warning/10 px-4 py-2 text-xs text-warning"
                >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>
                        O layout deste mural teve um erro: {message.slice(0, 300)}. O agente vê esse erro na próxima execução.
                    </span>
                </motion.p>
            )}
        </AnimatePresence>
    )
}
