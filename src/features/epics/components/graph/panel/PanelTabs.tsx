"use client"

import { useId, type KeyboardEvent, type ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { cn } from "@/lib/utils"
import { EPIC_PANEL_TAB_LABELS, type EpicPanelTab } from "../../../graph/node-kinds"

interface PanelTabsProps {
    tabs: readonly EpicPanelTab[]
    value: EpicPanelTab
    onChange: (tab: EpicPanelTab) => void
    children: ReactNode
}

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 }

/** Abas do painel do nó: setas trocam de aba, e só a ativa é montada. */
export function PanelTabs({ tabs, value, onChange, children }: PanelTabsProps) {
    const base = useId()
    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const step = STEPS[event.key]
        if (!step) return
        event.preventDefault()
        const next = tabs[(tabs.indexOf(value) + step + tabs.length) % tabs.length]!
        onChange(next)
        event.currentTarget.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus()
    }
    return (
        <>
            <div role="tablist" aria-label="Detalhes" onKeyDown={onKeyDown} className="flex shrink-0 gap-1 overflow-x-auto overflow-y-hidden border-b px-2">
                {tabs.map((tab) => {
                    const active = tab === value
                    return (
                        <button
                            key={tab}
                            id={`${base}-${tab}`}
                            data-tab={tab}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            aria-controls={`${base}-panel`}
                            tabIndex={active ? 0 : -1}
                            onClick={() => onChange(tab)}
                            className={cn(
                                "relative whitespace-nowrap rounded-t px-2 pb-2.5 pt-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                                active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                            )}
                        >
                            {EPIC_PANEL_TAB_LABELS[tab]}
                            {active && <span className="absolute inset-x-0 bottom-0 h-0.5 rounded bg-primary" aria-hidden />}
                        </button>
                    )
                })}
            </div>
            <div id={`${base}-panel`} role="tabpanel" aria-labelledby={`${base}-${value}`} className="min-h-0 flex-1 overflow-y-auto p-3">
                <AnimatePresence mode="wait" initial={false}>
                    <motion.div key={value} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.15 }}>
                        {children}
                    </motion.div>
                </AnimatePresence>
            </div>
        </>
    )
}
