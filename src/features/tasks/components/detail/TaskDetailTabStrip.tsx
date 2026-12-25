"use client"

import { AnimatePresence, motion } from "framer-motion"
import { useHorizontalWheelScroll } from "@/hooks/useHorizontalWheelScroll"
import { useTabStripScroll } from "@/hooks/useTabStripScroll"
import { cn } from "@/lib/utils"

interface TaskDetailTabStripProps<T extends string> {
    tabs: ReadonlyArray<{ id: T; label: string; count?: number | null }>
    value: T
    onValueChange: (tab: T) => void
    /** Prefixo dos ids da aba e do painel (`tabElementId`/`panelElementId`). */
    baseId: string
    /** `layoutId` do sublinhado animado. */
    indicatorId: string
}

/**
 * Faixa de abas da página da tarefa (dono e portal). Quando não cabe, rola na horizontal dentro dela mesma, sem alargar o
 * conteúdo; abaixo de `lg`, um esmaecido na borda (no lugar da barra de rolagem) avisa que há mais abas.
 */
export function TaskDetailTabStrip<T extends string>({ tabs, value, onValueChange, baseId, indicatorId }: TaskDetailTabStripProps<T>) {
    const { listRef, edges, measure, revealActive } = useTabStripScroll(value, tabs.length)
    useHorizontalWheelScroll(listRef)

    return (
        <div className="relative">
            <div ref={listRef} role="tablist" aria-label="Seções da tarefa" onScroll={measure} className="relative flex gap-1 overflow-x-auto overflow-y-hidden border-b pb-px max-lg:[scrollbar-width:none] max-lg:[&::-webkit-scrollbar]:hidden">
                {tabs.map(({ id, label, count }) => {
                    const isActive = value === id
                    return (
                        <button
                            key={id}
                            id={tabElementId(baseId, id)}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            aria-controls={panelElementId(baseId, id)}
                            onClick={() => (isActive ? revealActive() : onValueChange(id))}
                            className={cn("relative shrink-0 whitespace-nowrap px-3 pb-2.5 pt-1 text-sm transition-colors", isActive ? "text-foreground" : "text-muted-foreground hover:text-foreground")}
                        >
                            {label}
                            {count ? <span className="ml-1.5 rounded bg-muted px-1.5 font-mono text-[11px]">{count}</span> : null}
                            {isActive && <motion.span layoutId={indicatorId} className="absolute inset-x-0 -bottom-px h-0.5 rounded bg-primary" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
                        </button>
                    )
                })}
            </div>
            <AnimatePresence initial={false}>
                {edges.start && <motion.span key="start" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="pointer-events-none absolute bottom-px left-0 top-0 w-8 bg-gradient-to-r from-card to-transparent lg:hidden" aria-hidden data-testid="tabs-fade-start" />}
                {edges.end && <motion.span key="end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="pointer-events-none absolute bottom-px right-0 top-0 w-8 bg-gradient-to-l from-card to-transparent lg:hidden" aria-hidden data-testid="tabs-fade-end" />}
            </AnimatePresence>
        </div>
    )
}

export const tabElementId = (baseId: string, id: string) => `${baseId}-tab-${id}`
export const panelElementId = (baseId: string, id: string) => `${baseId}-panel-${id}`
