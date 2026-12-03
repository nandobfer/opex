"use client"

import { motion } from "framer-motion"
import { Eye } from "lucide-react"
import { cn } from "@/lib/utils"
import { ownerFacingReason } from "../../progress"
import type { HumanReviewItem } from "../../types"
import { scoreTone } from "./SentinelBadges"

/** Texto do trecho em linguagem natural: o que a implementação fez e o efeito (explicação do redator) ou o motivo da nota. */
export function humanReviewText(item: Pick<HumanReviewItem, "explanation" | "reason" | "file">, files: readonly string[] = [item.file]): string {
    if (item.explanation) return `${item.explanation.changed} Efeito: ${item.explanation.effect}`
    return ownerFacingReason(item.reason, files) ?? "O Agente Sentinela não registrou o motivo."
}

/** Selo do trecho (OPE-249): só "desvio aprovado" quando o dono aprovou; desvio sem resposta foi só sinalizado. */
export function humanReviewTag(item: Pick<HumanReviewItem, "deviation" | "approved">): { label: string; tone: string } {
    if (!item.deviation) return { label: "previsto no plano", tone: "text-muted-foreground" }
    return item.approved ? { label: "desvio aprovado", tone: "text-emerald-300" } : { label: "desvio sinalizado", tone: "text-amber-300" }
}

/**
 * "Revisão humana" (OPE-232, D5): os trechos de nota alta da implementação para o dono ler, na aba Sentinela. Desde a
 * OPE-249 (dono em 03/12/2026) sem arquivo nem linhas: a nota, o selo e a linguagem natural. Fora da aba, a mesa
 * mostra só o card curto (`HumanReviewSummaryCard`); a descrição do PR continua com a tabela por arquivo (P3).
 */
export function HumanReviewCard({ items, className }: { items: readonly HumanReviewItem[]; className?: string }) {
    if (!items.length) return null
    // Todos os arquivos da revisão: o motivo de um trecho pode citar outro deles.
    const files = [...new Set(items.map((item) => item.file))]
    return (
        <motion.section initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} aria-label="Revisão humana" className={cn("space-y-2 rounded-lg border bg-card p-3", className)}>
            <p className="flex items-center gap-1.5 text-sm font-medium">
                <Eye className="h-4 w-4 text-primary" aria-hidden /> Revisão humana
                <span className="text-xs font-normal text-muted-foreground">· {items.length} trecho(s) que o Agente Sentinela marcou para você ler</span>
            </p>
            <ul className="space-y-1.5">
                {items.map((item, index) => {
                    const tag = humanReviewTag(item)
                    return (
                        <li key={index} className="flex items-start gap-2 text-xs">
                            <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 font-medium", scoreTone(item.score, 0))}>{item.score}%</span>
                            <span className="min-w-0 space-x-2">
                                <span className={tag.tone}>{tag.label}</span>
                                <span className="text-foreground">{humanReviewText(item, files)}</span>
                            </span>
                        </li>
                    )
                })}
            </ul>
        </motion.section>
    )
}
