"use client"

import { AnimatePresence, motion } from "framer-motion"
import { formatDistanceToNow } from "date-fns"
import { ptBR } from "date-fns/locale"
import { listItem } from "@/components/motion/presets"
import { ItemNameLink } from "@/components/list/ItemNameLink"
import { cn } from "@/lib/utils"
import { workbenchPath } from "@/features/agentic/constants"
import { formatCost, formatDuration } from "@/features/adversarial-agent/components/ReviewBadges"
import { EVALUATION_KIND_LABELS } from "../../constants"
import { outcomeLabel } from "../../filters"
import type { EvaluationListItemDto } from "../../types"

const TONE: Record<string, string> = {
    review: "bg-amber-500/15 text-amber-300",
    blocked: "bg-amber-500/15 text-amber-300",
    failed: "bg-destructive/15 text-destructive",
    "auto-approved": "bg-emerald-500/15 text-emerald-300",
    clear: "bg-emerald-500/15 text-emerald-300",
    approved: "bg-emerald-500/15 text-emerald-300",
}

/**
 * Avaliações do Agente Sentinela (aba Avaliações de `/agente-sentinela`): tarefa (o nome é o link para a mesa,
 * onde a aba Sentinela mostra o detalhe), tipo, resumo, desfecho, custo e duração.
 */
export function EvaluationList({ items }: { items: readonly EvaluationListItemDto[] }) {
    return (
        <ul className="flex flex-col divide-y rounded-lg border" aria-label="Avaliações do Agente Sentinela">
            <AnimatePresence initial={false}>
                {items.map((item) => (
                    <motion.li key={`${item.kind}-${item.id}`} variants={listItem} initial="hidden" animate="visible" exit="exit" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                        <span className="font-mono text-xs text-muted-foreground">{item.taskCode}</span>
                        <ItemNameLink href={workbenchPath(item.taskId)} className="min-w-0 flex-1">
                            {item.taskTitle}
                        </ItemNameLink>
                        <span className="text-xs text-muted-foreground">
                            {EVALUATION_KIND_LABELS[item.kind]} · {item.summary}
                        </span>
                        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", TONE[item.outcome ?? ""] ?? "bg-muted text-muted-foreground")}>{outcomeLabel(item.outcome)}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">
                            {formatCost(item.costUsd)} · {formatDuration(item.durationMs)} · {formatDistanceToNow(new Date(item.createdAt), { addSuffix: true, locale: ptBR })}
                        </span>
                    </motion.li>
                ))}
            </AnimatePresence>
        </ul>
    )
}
