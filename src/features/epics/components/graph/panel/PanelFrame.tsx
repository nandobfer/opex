"use client"

import { useState, type ReactNode } from "react"
import { motion } from "framer-motion"
import { ChevronDown, ChevronUp, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { cn } from "@/lib/utils"

export interface PanelFrameProps {
    /** Identificação curta no topo (código da tarefa, "Análise", "Proposta"). */
    label: string
    title: string
    /** No celular o painel é uma folha que sobe de baixo. */
    mobile: boolean
    onClose: () => void
    children: ReactNode
}

/** Moldura do painel de qualquer nó, por cima do canvas (a câmera não se move ao abrir). */
export const PanelFrame = ({ mobile, ...props }: PanelFrameProps) => (mobile ? <PanelDrawer {...props} /> : <PanelAside {...props} />)

type FrameProps = Omit<PanelFrameProps, "mobile">

function PanelAside({ label, onClose, children }: FrameProps) {
    return (
        <motion.aside
            aria-label={`Detalhes de ${label}`}
            initial={{ x: 24, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 24, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="absolute inset-y-0 right-0 z-10 flex w-[min(380px,90%)] flex-col border-l bg-card shadow-xl"
            onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return
                event.preventDefault()
                onClose()
            }}
        >
            <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2">
                <span className="truncate font-mono text-xs font-semibold text-primary">{label}</span>
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Fechar detalhes" onClick={onClose}>
                    <X className="h-4 w-4" aria-hidden />
                </Button>
            </div>
            {children}
        </motion.aside>
    )
}

/** Folha com duas alturas. */
function PanelDrawer({ label, title, onClose, children }: FrameProps) {
    const [expanded, setExpanded] = useState(false)
    const Icon = expanded ? ChevronDown : ChevronUp
    return (
        <Sheet open onOpenChange={(open) => !open && onClose()}>
            <SheetContent className={cn("flex flex-col gap-0 overflow-hidden p-0 transition-[height] duration-200 motion-reduce:transition-none", expanded ? "h-[85dvh]" : "h-[55dvh]")}>
                <div className="flex shrink-0 items-center gap-2 pl-3 pr-12 pt-2">
                    <SheetTitle className="min-w-0 flex-1 truncate font-mono text-xs font-semibold text-primary">{label}</SheetTitle>
                    <SheetDescription className="sr-only">Detalhes de {title}</SheetDescription>
                    <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label={expanded ? "Reduzir detalhes" : "Expandir detalhes"} aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
                        <Icon className="h-5 w-5" aria-hidden />
                    </Button>
                </div>
                {children}
            </SheetContent>
        </Sheet>
    )
}
