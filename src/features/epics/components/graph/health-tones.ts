import { Activity, AlertTriangle, CheckCircle2, CircleDashed, CircleSlash, Hourglass, Lightbulb, Loader2, OctagonAlert, type LucideIcon } from "lucide-react"
import { isActiveStatus, type HealthState, type RunStatus } from "@/features/prognostic-agent/constants"
import type { DeliveryTone } from "../../graph/types"

/** Visual da saúde e das análises: texto, ícone e cor, como nos estados de desenvolvimento. */

export const ANALYSIS_ICON = Activity

export const HEALTH_VISUAL: Record<HealthState, { tone: DeliveryTone; icon: LucideIcon }> = {
    not_evaluated: { tone: "muted", icon: CircleDashed },
    waiting: { tone: "muted", icon: Hourglass },
    stable: { tone: "done", icon: CheckCircle2 },
    could_improve: { tone: "available", icon: Lightbulb },
    attention: { tone: "attention", icon: AlertTriangle },
    problem: { tone: "error", icon: OctagonAlert },
    reassessing: { tone: "running", icon: Loader2 },
}

export function analysisVisual(status: RunStatus): { tone: DeliveryTone; icon: LucideIcon } {
    if (isActiveStatus(status)) return { tone: "running", icon: Loader2 }
    if (status === "completed") return { tone: "review", icon: CheckCircle2 }
    if (status === "failed") return { tone: "error", icon: OctagonAlert }
    if (status === "interrupted") return { tone: "attention", icon: AlertTriangle }
    return { tone: "muted", icon: status === "no_evidence" ? CircleDashed : CircleSlash }
}
