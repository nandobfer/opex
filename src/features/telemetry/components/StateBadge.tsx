import { cn } from "@/lib/utils"
import { SOURCE_STATES, type StateTone } from "../format"
import type { TelemetrySourceState } from "../types"

const TONES: Record<StateTone, string> = {
    success: "bg-success/15 text-success ring-success/30",
    warning: "bg-warning/15 text-warning ring-warning/30",
    destructive: "bg-destructive/15 text-destructive ring-destructive/30",
    muted: "bg-muted text-muted-foreground ring-border",
}

export function ToneBadge({ tone, children }: { tone: StateTone; children: string }) {
    return <span className={cn("inline-flex w-fit items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1", TONES[tone])}>{children}</span>
}

export function StateBadge({ state }: { state: TelemetrySourceState }) {
    const { label, tone } = SOURCE_STATES[state]
    return <ToneBadge tone={tone}>{label}</ToneBadge>
}
