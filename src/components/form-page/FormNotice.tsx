"use client"

import type { ReactNode } from "react"
import { motion } from "framer-motion"
import type { LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** Caixa dos avisos do topo das páginas de formulário (salvo, alterado em outro lugar, identidade mudou...). */
export const FORM_NOTICE_CLASS = "flex flex-col gap-3 rounded-lg border px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
export const formNoticeMotion = { initial: { opacity: 0, y: -6 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -6 }, transition: { duration: 0.2 } }

const TONES = {
    success: { border: "border-success/40", icon: "text-success" },
    warning: { border: "border-warning/50", icon: "text-warning" },
    destructive: { border: "border-destructive/50", icon: "text-destructive" },
} as const

/**
 * Aviso animado no topo de uma página de formulário: ícone e texto à esquerda, ações à direita. Use dentro de
 * um `AnimatePresence` (entra e sai deslizando).
 */
export function FormNotice({ tone, icon: Icon, children, actions, role = tone === "success" ? "status" : "alert" }: { tone: keyof typeof TONES; icon: LucideIcon; children: ReactNode; actions?: ReactNode; role?: "status" | "alert" }) {
    const colors = TONES[tone]
    return (
        <motion.div {...formNoticeMotion} role={role} className={cn(FORM_NOTICE_CLASS, colors.border)}>
            <span className="flex items-center gap-2">
                <Icon className={cn("h-4 w-4 shrink-0", colors.icon)} aria-hidden /> <span>{children}</span>
            </span>
            {actions ? <span className="flex items-center gap-1">{actions}</span> : null}
        </motion.div>
    )
}

/** Recarregar ou manter o que está sendo editado (aviso "alterado em outro lugar"). */
export function ChangedElsewhereActions({ onReload, onKeep }: { onReload: () => void; onKeep: () => void }) {
    return (
        <>
            <Button type="button" variant="outline" size="sm" onClick={onReload}>
                Recarregar
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={onKeep}>
                Manter o que estou editando
            </Button>
        </>
    )
}
