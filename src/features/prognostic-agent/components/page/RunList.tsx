"use client"

import { AnimatePresence, motion } from "framer-motion"
import { ItemNameLink } from "@/components/list/ItemNameLink"
import { listItem } from "@/components/motion/presets"
import { EpicBadge } from "@/features/epics/components/EpicBadge"
import { formatCount, formatMoment } from "@/features/observability/format"
import { ENGINE_LABELS, prognosticRunPath } from "../../constants"
import { formatRunCost, formatWindow } from "../../format"
import type { RunSummaryDto } from "../../types"
import { RunStatusBadge } from "../badges"

const plural = (count: number, one: string, many: string) => `${formatCount(count)} ${count === 1 ? one : many}`

/** O que a análise trouxe; sem relatório, o motivo do fim. */
export function runOutcome({ findings, proposals, message }: Pick<RunSummaryDto, "findings" | "proposals" | "message">): string | null {
    if (findings === null) return message
    return `${findings === 0 ? "Nenhum achado" : plural(findings, "achado", "achados")}, ${proposals ? plural(proposals, "proposta", "propostas") : "nenhuma proposta"}`
}

/** Análises, da mais recente para a mais antiga. O nome leva à página da análise. */
export function RunList({ items, currentId }: { items: readonly RunSummaryDto[]; currentId?: string }) {
    return (
        <ul className="flex flex-col divide-y rounded-lg border" aria-label="Análises do Agente Prognóstico">
            <AnimatePresence initial={false}>
                {items.map((run) => (
                    <motion.li key={run.id} variants={listItem} initial="hidden" animate="visible" exit="exit" className="space-y-1.5 px-3 py-3 text-sm" aria-current={run.id === currentId || undefined}>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <ItemNameLink href={prognosticRunPath(run.id)} className="min-w-0 flex-1">
                                {run.epic.title}
                            </ItemNameLink>
                            {run.id === currentId && <span className="text-xs text-muted-foreground">Esta análise</span>}
                            <RunStatusBadge status={run.status} />
                        </div>
                        {runOutcome(run) && <p className="break-words text-muted-foreground">{runOutcome(run)}</p>}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            <EpicBadge epic={run.epic} />
                            <span>{formatWindow(run.window)}</span>
                            <span>{plural(run.deliveries, "entrega", "entregas")}</span>
                            <span className="break-all">{[ENGINE_LABELS[run.engine], run.model].filter(Boolean).join(" · ")}</span>
                            <span>Custo: {formatRunCost(run.cost)}</span>
                            <span>{formatMoment(run.createdAt)}</span>
                        </div>
                    </motion.li>
                ))}
            </AnimatePresence>
        </ul>
    )
}
