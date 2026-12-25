"use client"

import { AnimatePresence, motion } from "framer-motion"
import { Check, Circle, CircleDashed, Loader2, X } from "lucide-react"
import { useNow } from "@/hooks/useNow"
import { STAGE_LABELS } from "../../constants"
import { formatElapsed } from "../../format"
import type { StageDto } from "../../types"

function view({ startedAt, finishedAt, outcome }: StageDto) {
    if (outcome === "ok") return { key: "ok", icon: <Check className="h-4 w-4 text-(--chart-positive-1)" aria-hidden />, text: "Concluída" }
    if (outcome === "error") return { key: "error", icon: <X className="h-4 w-4 text-(--chart-negative-1)" aria-hidden />, text: "Interrompida" }
    if (outcome === "skipped") return { key: "skipped", icon: <CircleDashed className="h-4 w-4 text-muted-foreground" aria-hidden />, text: "Não executada" }
    if (startedAt && !finishedAt) return { key: "active", icon: <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />, text: "Em andamento" }
    return { key: "waiting", icon: <Circle className="h-4 w-4 text-muted-foreground" aria-hidden />, text: "Aguardando" }
}

/** Etapas da análise, com a duração de cada uma. */
export function RunStages({ stages }: { stages: readonly StageDto[] }) {
    const now = useNow(1_000, stages.some(({ startedAt, finishedAt }) => startedAt !== null && finishedAt === null))
    return (
        <ol className="space-y-3" aria-label="Etapas da análise">
            {stages.map((stage) => {
                const { key, icon, text } = view(stage)
                return (
                    <li key={stage.id} className="flex items-center gap-3 text-sm" aria-current={key === "active" ? "step" : undefined}>
                        <AnimatePresence mode="wait" initial={false}>
                            <motion.span key={key} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={{ duration: 0.15 }} className="inline-flex">
                                {icon}
                            </motion.span>
                        </AnimatePresence>
                        <span className="min-w-0 flex-1">{STAGE_LABELS[stage.id]}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">
                            {text}
                            {stage.startedAt && ` · ${formatElapsed((stage.finishedAt ? Date.parse(stage.finishedAt) : now) - Date.parse(stage.startedAt))}`}
                        </span>
                    </li>
                )
            })}
        </ol>
    )
}
