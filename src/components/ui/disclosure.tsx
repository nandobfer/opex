"use client"

import { useId, useState, type ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * Bloco recolhível: um botão com chevron (`aria-expanded`/`aria-controls`) que mostra ou esconde o conteúdo com a
 * altura animada pelo Framer Motion. Começa fechado; o conteúdo só existe no DOM enquanto aberto.
 * `forceOpen` abre e mantém aberto enquanto valer (ex.: há um erro dentro); depois, continua aberto até a pessoa fechar.
 */
export function Disclosure({ label, openLabel, defaultOpen = false, forceOpen = false, className, children }: { label: string; openLabel?: string; defaultOpen?: boolean; forceOpen?: boolean; className?: string; children: ReactNode }) {
    const [open, setOpen] = useState(defaultOpen)
    const panelId = useId()
    if (forceOpen && !open) setOpen(true)
    return (
        <div className={cn("space-y-2", className)}>
            <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((value) => !value)} className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground">
                <motion.span initial={false} animate={{ rotate: open ? 180 : 0 }} transition={{ duration: 0.18 }} className="inline-flex">
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                </motion.span>
                {open ? (openLabel ?? label) : label}
            </button>
            <AnimatePresence initial={false}>
                {open && (
                    <motion.div key="panel" id={panelId} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18 }} className="overflow-hidden">
                        {children}
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    )
}
