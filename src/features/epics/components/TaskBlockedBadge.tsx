"use client"

import { motion } from "framer-motion"
import { Lock } from "lucide-react"
import type { TaskBlockDto } from "../types"

/** Etiqueta "Bloqueada" da filha de épico com pré-requisitos pendentes (OPE-272), com os motivos no título. */
export function TaskBlockedBadge({ blocks }: { blocks: readonly TaskBlockDto[] }) {
    if (!blocks.length) return null
    const reason = blocks.map((block) => `${block.label}: ${block.message}`).join("\n")
    return (
        <motion.span
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.18 }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-[10px] font-medium text-warning"
            title={reason}
            aria-label={`Bloqueada por ${blocks.map((block) => block.label).join(", ")}`}
        >
            <Lock className="h-3 w-3" aria-hidden /> Bloqueada
        </motion.span>
    )
}
