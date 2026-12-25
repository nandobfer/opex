"use client"

import { motion } from "framer-motion"
import { CONFIDENCE_LABELS, HEALTH_LABELS } from "@/features/prognostic-agent/constants"
import { formatDay } from "@/features/prognostic-agent/format"
import type { EpicHealthDto } from "@/features/prognostic-agent/types"
import { cn } from "@/lib/utils"
import type { GraphNodeDto } from "../../graph/types"
import { useGraphUi, useInteraction, type GraphHealth } from "./graph-store"
import { HEALTH_VISUAL } from "./health-tones"
import { FarMark, MenuButton, ToneLabel } from "./NodeShell"
import { TONE_CLASSES } from "./tones"

/** Sem a saúde em mãos o cartão diz isso; nunca aparece como estável. */
const PENDING_LABELS: Record<GraphHealth["status"], string> = { loading: "Carregando a saúde", error: "Saúde indisponível", ready: HEALTH_LABELS.not_evaluated }

export const healthLabel = ({ status }: GraphHealth, item: EpicHealthDto | undefined) => (item ? HEALTH_LABELS[item.state] : PENDING_LABELS[status])
export const healthVisual = (item: EpicHealthDto | undefined) => HEALTH_VISUAL[item?.state ?? "not_evaluated"]
export const healthBorder = (item: EpicHealthDto | undefined) => TONE_CLASSES[healthVisual(item).tone].border

/** Conteúdo do cartão da entrega no modo Saúde. O tamanho e a posição são os mesmos do modo Desenvolvimento. */
export function HealthCard({ node, health, item }: { node: GraphNodeDto; health: GraphHealth; item: EpicHealthDto | undefined }) {
    const { store, reducedMotion } = useGraphUi()
    const level = useInteraction(store, (current) => current.get().level)
    const visual = healthVisual(item)
    const label = healthLabel(health, item)
    const spin = item?.state === "reassessing"
    if (level === "far") return <FarMark label={node.label} icon={visual.icon} tone={visual.tone} />
    return (
        <div className="pointer-events-none flex h-full flex-col justify-between p-2.5">
            <div className="flex h-6 items-center gap-1.5 [&_button]:pointer-events-auto">
                <span className={cn("truncate font-mono font-semibold text-primary", level === "medium" ? "text-lg" : "text-xs")}>{node.label}</span>
                <span className="ml-auto shrink-0">
                    <MenuButton node={node} />
                </span>
            </div>
            <p className={cn("line-clamp-2 font-medium", level === "medium" ? "text-lg leading-6" : "text-[13px] leading-[18px]")} title={node.title}>
                {node.title}
            </p>
            <motion.div key={label} initial={reducedMotion ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
                <ToneLabel icon={visual.icon} tone={visual.tone} label={label} spin={spin} className={level === "medium" ? "text-base [&_svg]:size-5" : undefined} />
            </motion.div>
            {level === "near" && (
                <>
                    <p className="line-clamp-2 min-h-8 text-[11px] leading-4 text-muted-foreground" title={item?.reason}>
                        {item?.reason}
                    </p>
                    <p className="h-4 truncate text-[11px] leading-4 text-muted-foreground">
                        {item?.result && [`Dados até ${formatDay(item.result.windowTo)}`, item.confidence && `confiança ${CONFIDENCE_LABELS[item.confidence].toLowerCase()}`].filter(Boolean).join(" · ")}
                    </p>
                </>
            )}
        </div>
    )
}
