"use client"

import { AnimatePresence, motion } from "framer-motion"
import { useTabStripScroll } from "@/hooks/useTabStripScroll"
import { cn } from "@/lib/utils"

export interface WorkbenchTab<T extends string> {
    id: T
    label: string
    disabled?: boolean
    hidden?: boolean
}

interface WorkbenchTabsProps<T extends string> {
    tabs: readonly WorkbenchTab<T>[]
    value: T
    onChange: (value: T) => void
    /** Nome acessível da faixa. */
    label: string
    /** `layoutId` do sublinhado animado (único por faixa visível ao mesmo tempo). */
    indicatorId: string
    className?: string
}

/**
 * Faixa de abas da mesa de trabalho (sublinhado primário animado): usada na mesa em andamento, na mesa
 * no refinamento e no bloco da tarefa da tela inicial (OPE-137). Quando não cabe (celular, OPE-166), rola
 * na horizontal: a aba ativa entra na área visível sozinha e, abaixo de `lg`, um esmaecido na borda (no
 * lugar da barra de rolagem) avisa que há mais abas.
 */
export function WorkbenchTabs<T extends string>({ tabs, value, onChange, label, indicatorId, className }: WorkbenchTabsProps<T>) {
    const { listRef, edges, measure } = useTabStripScroll(value, tabs.length)

    return (
        <div className="relative border-b">
            <div ref={listRef} role="tablist" aria-label={label} onScroll={measure} className={cn("relative flex gap-1 overflow-x-auto px-4 max-lg:[scrollbar-width:none] max-lg:[&::-webkit-scrollbar]:hidden", className)}>
                {tabs
                    .filter((tab) => !tab.hidden)
                    .map((tab) => (
                        <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={value === tab.id}
                            disabled={tab.disabled}
                            onClick={() => onChange(tab.id)}
                            className={cn("relative shrink-0 whitespace-nowrap px-3 pb-2 pt-1 text-sm transition-colors disabled:opacity-40", value === tab.id ? "text-foreground" : "text-muted-foreground hover:text-foreground")}
                        >
                            {tab.label}
                            {value === tab.id && <motion.span layoutId={indicatorId} className="absolute inset-x-0 bottom-0 h-0.5 rounded bg-primary" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
                        </button>
                    ))}
            </div>
            <AnimatePresence initial={false}>
                {edges.start && <motion.span key="start" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-background to-transparent lg:hidden" aria-hidden data-testid="tabs-fade-start" />}
                {edges.end && <motion.span key="end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent lg:hidden" aria-hidden data-testid="tabs-fade-end" />}
            </AnimatePresence>
        </div>
    )
}
