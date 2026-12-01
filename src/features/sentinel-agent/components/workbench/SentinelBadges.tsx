"use client"

import { Gauge, Lock, Tag } from "lucide-react"
import { cn } from "@/lib/utils"
import { SENTINEL_CATEGORY_LABELS, type SentinelCategory } from "../../constants"
import type { ForcedBy } from "../../types"

const CHIP = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"

/** Tom da nota: quanto mais alta, mais quente (tokens do tema). */
export function scoreTone(score: number | null, threshold: number): string {
    if (score === null) return "bg-muted text-muted-foreground"
    if (score >= Math.max(threshold, 85)) return "bg-destructive/15 text-destructive"
    if (score >= threshold) return "bg-amber-500/15 text-amber-300"
    return "bg-muted text-muted-foreground"
}

/** Selos do card: nota, motivo (categorias) e o tema/caminho obrigatório. */
export function SentinelBadges({ score, threshold, categories, forcedBy, topics }: { score: number | null; threshold: number; categories: readonly SentinelCategory[]; forcedBy: ForcedBy; topics: readonly string[] }) {
    return (
        <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn(CHIP, scoreTone(score, threshold))} title={`Quanto isto precisa do dono (limiar ${threshold}%)`}>
                <Gauge className="h-3 w-3" aria-hidden /> {score === null ? "Sem nota" : `Nota ${score}%`}
            </span>
            {forcedBy && (
                <span className={cn(CHIP, "bg-primary/15 text-primary")}>
                    <Lock className="h-3 w-3" aria-hidden /> {forcedBy === "topic" ? `Tema: ${topics.join(", ")}` : "Caminho obrigatório"}
                </span>
            )}
            {categories.map((category) => (
                <span key={category} className={cn(CHIP, "bg-sky-500/15 text-sky-300")}>
                    <Tag className="h-3 w-3" aria-hidden /> {SENTINEL_CATEGORY_LABELS[category]}
                </span>
            ))}
        </div>
    )
}
