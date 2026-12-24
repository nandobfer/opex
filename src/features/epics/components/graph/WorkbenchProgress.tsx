"use client"

import { motion } from "framer-motion"
import { Clock } from "lucide-react"
import { stageProgress } from "@/features/agentic/components/workbench/StageSteps"
import { useNow } from "@/hooks/useNow"
import { cn } from "@/lib/utils"
import type { GraphWorkbenchDto } from "../../graph/types"

/** Passo da mesa na trilha dela (3 de 5) e a barra correspondente. */
export function WorkbenchProgressBar({ workbench, className }: { workbench: GraphWorkbenchDto; className?: string }) {
    const { position, total, progress, label } = stageProgress(workbench.stage, workbench.flow)
    return (
        <span className={cn("flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground", className)}>
            <span role="progressbar" aria-label="Progresso da mesa" aria-valuemin={0} aria-valuemax={total} aria-valuenow={position} aria-valuetext={`Etapa ${position} de ${total}: ${label}`} className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                <motion.span className="block h-full rounded-full bg-primary" initial={false} animate={{ width: `${Math.round(progress * 100)}%` }} transition={{ duration: 0.25, ease: "easeOut" }} />
            </span>
            <span className="shrink-0 tabular-nums">
                {position}/{total}
            </span>
        </span>
    )
}

/** Sem segundos: o cartão atualiza a cada 30 s. */
function formatAge(ms: number): string {
    const minutes = Math.floor(ms / 60_000)
    if (minutes < 1) return "menos de 1 min"
    if (minutes < 60) return `${minutes} min`
    const hours = Math.floor(minutes / 60)
    return hours < 24 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} d ${hours % 24} h`
}

/** Tempo do turno em execução; parada, há quanto tempo a mesa está aberta. */
export function WorkbenchTime({ workbench }: { workbench: GraphWorkbenchDto }) {
    const since = workbench.running ? (workbench.turnStartedAt ?? workbench.startedAt) : workbench.stage === "done" ? null : workbench.startedAt
    const now = useNow(30_000, since !== null)
    if (!since) return null
    const elapsed = formatAge(Math.max(0, now - new Date(since).getTime()))
    const text = `${workbench.running ? "Executando há" : "Mesa aberta há"} ${elapsed}`
    return (
        <span title={text} className="relative z-10 flex shrink-0 items-center gap-1 text-[11px] tabular-nums text-muted-foreground">
            <Clock className="h-3 w-3" aria-hidden />
            <span aria-hidden>{elapsed}</span>
            <span className="sr-only">{text}</span>
        </span>
    )
}
