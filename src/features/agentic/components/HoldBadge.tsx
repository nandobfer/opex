"use client"

import { motion } from "framer-motion"
import { CirclePause } from "lucide-react"
import type { QueueItemDto } from "../types"

const LABELS: Record<NonNullable<QueueItemDto["hold"]>["reason"], string> = {
    epic_paused: "Pausada",
    epic_limit: "Limite do épico",
    retry: "Nova tentativa",
    attempts: "Mesa não abriu",
    finished: "Já terminada",
    old_cycle: "Ciclo anterior",
    awaiting_release: "Aguarda liberação",
}

/** Tarefa que o épico pôs na fila e está segurando: sem posição, porque não disputa vaga (OPE-274). */
export function HoldBadge({ hold }: { hold: NonNullable<QueueItemDto["hold"]> }) {
    return (
        <motion.span initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.18 }} className="inline-flex shrink-0 items-center gap-1 rounded-full border bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground" title={hold.label}>
            <CirclePause className="h-3 w-3" aria-hidden /> {LABELS[hold.reason]}
        </motion.span>
    )
}
