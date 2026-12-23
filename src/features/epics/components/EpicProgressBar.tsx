"use client"

import { motion } from "framer-motion"
import { AnimatedNumber } from "@/components/motion/AnimatedNumber"
import { cn } from "@/lib/utils"
import type { EpicProgress } from "../progress"

/** Progresso das tarefas do épico, na cor dele. */
export function EpicProgressBar({ progress, color, className, showLabel = true }: { progress: EpicProgress; color: string; className?: string; showLabel?: boolean }) {
    const percent = progress.percent ?? 0
    return (
        <div className={cn("flex min-w-0 items-center gap-2", className)}>
            <span
                role="progressbar"
                aria-label="Progresso do épico"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
            >
                <motion.span className="block h-full rounded-full" style={{ backgroundColor: color }} initial={false} animate={{ width: `${percent}%` }} transition={{ duration: 0.3, ease: "easeOut" }} />
            </span>
            {showLabel && (
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                    <AnimatedNumber value={progress.concluded} />/{progress.total}
                </span>
            )}
        </div>
    )
}
