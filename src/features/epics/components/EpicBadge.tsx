"use client"

import { ColumnIconView } from "@/features/tasks/components/column-icons"
import { cn } from "@/lib/utils"
import type { EpicRefDto } from "../types"

/** Identificador do épico na cor dele (a cor é dado do usuário, como nas colunas). */
export function EpicBadge({ epic, long = false, className }: { epic: Pick<EpicRefDto, "code" | "title" | "color" | "icon">; long?: boolean; className?: string }) {
    return (
        <span
            className={cn("inline-flex min-w-0 max-w-full items-center gap-1 rounded border bg-background px-1.5 py-0.5 text-[10px] font-medium leading-none", className)}
            style={{ borderColor: epic.color }}
            title={`Épico ${epic.code}: ${epic.title}`}
        >
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: epic.color }} aria-hidden />
            <ColumnIconView icon={epic.icon} className="h-3 w-3 shrink-0 text-muted-foreground" />
            <span className="shrink-0 font-mono">{epic.code}</span>
            {long && <span className="truncate text-muted-foreground">{epic.title}</span>}
        </span>
    )
}
