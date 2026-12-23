import { cn } from "@/lib/utils"
import type { EpicProgress } from "../progress"

/** Contadores das tarefas do épico (só os que têm valor). */
export function EpicCounters({ progress, className }: { progress: EpicProgress; className?: string }) {
    const items = [
        { key: "active", label: "em andamento", value: progress.active, tone: "text-primary" },
        { key: "available", label: progress.available === 1 ? "disponível" : "disponíveis", value: progress.available, tone: "text-success" },
        { key: "blocked", label: progress.blocked === 1 ? "bloqueada" : "bloqueadas", value: progress.blocked, tone: "text-warning" },
        { key: "excluded", label: "fora do total", value: progress.excluded, tone: "text-muted-foreground" },
    ].filter((item) => item.value > 0)
    if (!items.length) return null
    return (
        <ul className={cn("flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground", className)} aria-label="Situação das tarefas do épico">
            {items.map((item) => (
                <li key={item.key}>
                    <span className={cn("font-mono font-semibold tabular-nums", item.tone)}>{item.value}</span> {item.label}
                </li>
            ))}
        </ul>
    )
}
