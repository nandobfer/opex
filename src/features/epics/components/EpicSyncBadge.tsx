"use client"

import { AlertTriangle, CheckCircle2, Clock, CloudOff, GitCompareArrows, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { SYNC_STATE_LABELS, type RelationSyncState } from "../constants"

const STYLES: Record<RelationSyncState, { icon: LucideIcon; className: string }> = {
    synced: { icon: CheckCircle2, className: "border-success/40 bg-success/10 text-success" },
    pending: { icon: Clock, className: "border-border bg-muted text-muted-foreground" },
    stale: { icon: Clock, className: "border-warning/40 bg-warning/10 text-warning" },
    divergent: { icon: GitCompareArrows, className: "border-warning/40 bg-warning/10 text-warning" },
    error: { icon: AlertTriangle, className: "border-destructive/40 bg-destructive/10 text-destructive" },
    none: { icon: CloudOff, className: "border-border bg-muted text-muted-foreground" },
}

/** Situação do vínculo com o GitHub. */
export function EpicSyncBadge({ state, error, className }: { state: RelationSyncState; error?: string | null; className?: string }) {
    const { icon: Icon, className: tone } = STYLES[state]
    return (
        <span className={cn("inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium leading-none", tone, className)} title={error ?? `GitHub: ${SYNC_STATE_LABELS[state].toLowerCase()}`}>
            <Icon className="h-3 w-3" aria-hidden /> {SYNC_STATE_LABELS[state]}
        </span>
    )
}
