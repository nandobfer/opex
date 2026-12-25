import { MonitorBadge } from "@/features/prognostic-agent/components/badges"
import { cn } from "@/lib/utils"
import { DEVELOPMENT_STATE_LABELS, type DevelopmentState } from "../development-state"
import type { EpicSummaryDto } from "../types"

const TONES: Record<DevelopmentState, string> = {
    planned: "border-border bg-muted text-muted-foreground",
    developing: "border-primary/40 bg-primary/10 text-foreground",
    delivered: "border-success/40 bg-success/10 text-success",
    evolving: "border-info/40 bg-info/10 text-info",
    archived: "border-border bg-muted text-muted-foreground",
}

/** Os dois estados do épico, independentes: o desenvolvimento e, quando ligado, o acompanhamento. */
export function EpicStateBadges({ epic: { development, monitoring } }: { epic: Pick<EpicSummaryDto, "development" | "monitoring"> }) {
    return (
        <>
            <span className={cn("inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[10px] font-medium leading-none", TONES[development])} title="Desenvolvimento">
                {DEVELOPMENT_STATE_LABELS[development]}
            </span>
            {monitoring !== "disabled" && (
                <span className="inline-flex" title="Acompanhamento">
                    <MonitorBadge state={monitoring} />
                </span>
            )}
        </>
    )
}
