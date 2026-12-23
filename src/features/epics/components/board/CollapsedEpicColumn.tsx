"use client"

import type { HTMLAttributes, Ref } from "react"
import { motion } from "framer-motion"
import { ChevronsLeftRight, GripVertical } from "lucide-react"
import { AnimatedNumber } from "@/components/motion/AnimatedNumber"
import { columnBorderStyle, type BoardColumnView } from "@/features/tasks/board"
import { ColumnIconView } from "@/features/tasks/components/column-icons"
import { KANBAN_COLLAPSED_COLUMN_CLASS } from "@/features/tasks/components/board-layout"
import { cn } from "@/lib/utils"
import type { EpicSummaryDto } from "../../types"

interface CollapsedEpicColumnProps {
    column: BoardColumnView
    epic: EpicSummaryDto
    count: number
    dragging: boolean
    over: boolean
    dropRef: Ref<HTMLDivElement>
    handleProps: HTMLAttributes<HTMLButtonElement>
    onExpand: () => void
}

/** Coluna de épico recolhida: faixa estreita que continua recebendo cards soltos. */
export function CollapsedEpicColumn({ column, epic, count, dragging, over, dropRef, handleProps, onExpand }: CollapsedEpicColumnProps) {
    const percent = epic.progress.percent ?? 0
    return (
        <motion.section
            initial={{ opacity: 0 }}
            animate={{ opacity: dragging ? 0 : 1 }}
            transition={{ duration: 0.2 }}
            aria-label={`${column.label} (recolhida)`}
            data-status={column.key}
            style={columnBorderStyle(column)}
            className={cn(KANBAN_COLLAPSED_COLUMN_CLASS, "transition-colors", over && "bg-primary/10 ring-1 ring-primary/40")}
        >
            <button type="button" {...handleProps} className="cursor-grab rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing" aria-label={`Arrastar a coluna ${column.label}`} title="Arrastar para reorganizar">
                <GripVertical className="h-3.5 w-3.5" aria-hidden />
            </button>
            <div ref={dropRef} className="flex min-h-0 w-full flex-1">
                <button
                    type="button"
                    onClick={onExpand}
                    aria-expanded={false}
                    aria-label={`Expandir a coluna ${column.label}`}
                    title={`${epic.code} · ${epic.title} · ${percent}%`}
                    className="flex min-h-0 w-full flex-1 flex-col items-center gap-2 rounded-md py-1 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                    <ChevronsLeftRight className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span className="rounded-sm border bg-background px-1 py-0.5 font-mono text-[11px] font-semibold tabular-nums">
                        <AnimatedNumber value={count} />
                    </span>
                    <ColumnIconView icon={column.column.icon} className="h-3.5 w-3.5 shrink-0" />
                    <span className="min-h-0 flex-1 truncate text-xs font-semibold uppercase tracking-wide [writing-mode:vertical-rl]">{column.label}</span>
                    <span className="flex h-16 w-1.5 shrink-0 items-end overflow-hidden rounded-full bg-muted" aria-hidden>
                        <motion.span className="block w-full rounded-full" style={{ backgroundColor: epic.color }} initial={false} animate={{ height: `${percent}%` }} transition={{ duration: 0.3, ease: "easeOut" }} />
                    </span>
                    <span className="font-mono text-[10px] tabular-nums">{percent}%</span>
                </button>
            </div>
        </motion.section>
    )
}
