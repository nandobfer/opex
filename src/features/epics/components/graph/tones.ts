import { AlertTriangle, Archive, Ban, CheckCircle2, CircleDashed, CircleDot, ClipboardCheck, Clock, GitPullRequest, Hourglass, Loader2, Lock, MessageCircleQuestion, MonitorPlay, ShieldQuestion, Flag, type LucideIcon } from "lucide-react"
import type { DeliveryStateId } from "../../graph/delivery-state"
import type { DeliveryTone } from "../../graph/types"

/** Visual dos estados: cada um tem texto, ícone e cor (nunca só a cor). */

export interface ToneClasses {
    /** Selo com fundo. */
    badge: string
    /** Borda do cartão. */
    border: string
    text: string
    /** Preenchimento na miniatura e no minimapa. */
    fill: string
}

export const TONE_CLASSES: Record<DeliveryTone, ToneClasses> = {
    muted: { badge: "border-border bg-muted text-muted-foreground", border: "border-border", text: "text-muted-foreground", fill: "fill-muted-foreground/40" },
    available: { badge: "border-success/40 bg-success/10 text-success", border: "border-success/50", text: "text-success", fill: "fill-success/70" },
    blocked: { badge: "border-warning/40 bg-warning/10 text-warning", border: "border-dashed border-warning/50", text: "text-warning", fill: "fill-warning/50" },
    running: { badge: "border-primary/50 bg-primary/15 text-primary", border: "border-primary/70", text: "text-primary", fill: "fill-primary" },
    attention: { badge: "border-warning/60 bg-warning/20 text-warning", border: "border-warning", text: "text-warning", fill: "fill-warning" },
    review: { badge: "border-primary/40 bg-primary/10 text-primary", border: "border-primary/50", text: "text-primary", fill: "fill-primary/60" },
    error: { badge: "border-destructive/50 bg-destructive/15 text-destructive", border: "border-destructive", text: "text-destructive", fill: "fill-destructive" },
    done: { badge: "border-success/30 bg-success/5 text-success", border: "border-success/30", text: "text-success", fill: "fill-success/35" },
}

export const STATE_ICONS: Record<DeliveryStateId, LucideIcon> = {
    cancelled: Ban,
    archived: Archive,
    delivered: CheckCircle2,
    concluded_unproven: ShieldQuestion,
    working: Loader2,
    waiting_slot: Hourglass,
    waiting_build: Hourglass,
    plan_ready: ClipboardCheck,
    needs_decision: MessageCircleQuestion,
    preview_ready: MonitorPlay,
    pr_open: GitPullRequest,
    failed: AlertTriangle,
    workbench_done: Flag,
    queued: Clock,
    blocked: Lock,
    available: CircleDot,
}

export const FALLBACK_STATE_ICON = CircleDashed
