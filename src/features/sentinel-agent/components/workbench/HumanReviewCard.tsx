"use client"

import { motion } from "framer-motion"
import { Eye } from "lucide-react"
import { cn } from "@/lib/utils"
import type { HumanReviewItem } from "../../types"
import { scoreTone } from "./SentinelBadges"

/**
 * "Revisão humana" (OPE-232, D5): os trechos de nota alta da implementação para o dono ler — na aba Sentinela, em
 * "Prévia pronta" e com o PR aberto. A mesma lista vai para a descrição do PR.
 */
export function HumanReviewCard({ items, className }: { items: readonly HumanReviewItem[]; className?: string }) {
    if (!items.length) return null
    return (
        <motion.section initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} aria-label="Revisão humana" className={cn("space-y-2 rounded-lg border bg-card p-3", className)}>
            <p className="flex items-center gap-1.5 text-sm font-medium">
                <Eye className="h-4 w-4 text-primary" aria-hidden /> Revisão humana
                <span className="text-xs font-normal text-muted-foreground">· {items.length} trecho(s) que o Agente Sentinela marcou para você ler</span>
            </p>
            <ul className="space-y-1">
                {items.map((item, index) => (
                    <li key={`${item.file}-${item.lines}-${index}`} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className={cn("rounded-full px-1.5 py-0.5 font-medium", scoreTone(item.score, 0))}>{item.score}%</span>
                        <span className="font-mono text-foreground">{item.file}</span>
                        <span className="text-muted-foreground">{item.lines}</span>
                        {item.deviation && <span className="text-amber-300">desvio aprovado</span>}
                        {item.reason && <span className="w-full text-muted-foreground sm:w-auto">{item.reason}</span>}
                    </li>
                ))}
            </ul>
        </motion.section>
    )
}
