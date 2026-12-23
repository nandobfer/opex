"use client"

import { motion } from "framer-motion"
import { LayoutGrid, Table2, Workflow } from "lucide-react"
import { cn } from "@/lib/utils"
import { BASE_TASK_VIEW_MODES, type TaskViewMode } from "../constants"

const OPTIONS = [
    { value: "kanban", label: "Kanban", icon: LayoutGrid },
    { value: "table", label: "Tabela", icon: Table2 },
    { value: "epics", label: "Épicos", icon: Workflow },
] as const satisfies readonly { value: TaskViewMode; label: string; icon: typeof LayoutGrid }[]

interface TaskViewSwitchProps {
    value: TaskViewMode
    onChange: (value: TaskViewMode) => void
    /** Visualizações oferecidas. "Épicos" só aparece onde for pedida: o portal compartilha este componente. */
    modes?: readonly TaskViewMode[]
    className?: string
}

/** Alterna Kanban | Tabela | Épicos (padrão `NegotiationViewSwitch` do Smart Desk), com destaque deslizante. */
export function TaskViewSwitch({ value, onChange, modes = BASE_TASK_VIEW_MODES, className }: TaskViewSwitchProps) {
    return (
        <div role="radiogroup" aria-label="Visualização" className={cn("flex items-center gap-1 rounded-md border border-border bg-card p-1", className)}>
            {OPTIONS.filter((option) => modes.includes(option.value)).map((option) => {
                const active = value === option.value
                const Icon = option.icon
                return (
                    <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => onChange(option.value)}
                        className={cn(
                            "relative inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] sm:px-3 sm:tracking-[0.18em] transition-colors md:flex-none",
                            active ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                        )}
                    >
                        {active && (
                            <motion.span
                                layoutId="task-view-switch"
                                className="absolute inset-0 rounded-md bg-primary shadow-sm"
                                transition={{ type: "spring", stiffness: 500, damping: 38 }}
                            />
                        )}
                        <Icon className="relative h-3.5 w-3.5" aria-hidden />
                        <span className="relative">{option.label}</span>
                    </button>
                )
            })}
        </div>
    )
}
