import { Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { CONFIDENCE_LABELS, HEALTH_LABELS, isActiveStatus, RUN_STATUS_LABELS, SEVERITY_LABELS, type Confidence, type HealthState, type RunStatus, type Severity } from "../constants"

const OK = "border-transparent bg-(--chart-positive-1)/15 text-(--chart-positive-1)"
const INFO = "border-transparent bg-primary/15 text-foreground"
const WARN = "border-transparent bg-(--chart-negative-3)/15 text-(--chart-negative-3)"
const HIGH = "border-transparent bg-(--chart-negative-2)/15 text-(--chart-negative-2)"
const BAD = "border-transparent bg-(--chart-negative-1)/15 text-(--chart-negative-1)"
const MUTED = "text-muted-foreground"

const STATUS_TONE: Record<RunStatus, string> = { collecting: INFO, analyzing: INFO, validating: INFO, completed: OK, no_evidence: MUTED, failed: BAD, cancelled: MUTED, interrupted: WARN }
const HEALTH_TONE: Record<HealthState, string> = { not_evaluated: MUTED, waiting: MUTED, stable: OK, could_improve: INFO, attention: WARN, problem: BAD, reassessing: INFO }
const SEVERITY_TONE: Record<Severity, string> = { low: MUTED, medium: WARN, high: HIGH, critical: BAD }

const BASE = "shrink-0 gap-1 whitespace-nowrap"

export const RunStatusBadge = ({ status }: { status: RunStatus }) => (
    <Badge variant="outline" className={cn(BASE, STATUS_TONE[status])}>
        {isActiveStatus(status) && <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden />}
        {RUN_STATUS_LABELS[status]}
    </Badge>
)

export const HealthBadge = ({ state }: { state: HealthState }) => (
    <Badge variant="outline" className={cn(BASE, HEALTH_TONE[state])}>
        {HEALTH_LABELS[state]}
    </Badge>
)

export const SeverityBadge = ({ severity }: { severity: Severity }) => (
    <Badge variant="outline" className={cn(BASE, SEVERITY_TONE[severity])}>
        Gravidade {SEVERITY_LABELS[severity].toLowerCase()}
    </Badge>
)

export const ConfidenceBadge = ({ confidence }: { confidence: Confidence }) => (
    <Badge variant="outline" className={cn(BASE, MUTED)}>
        Confiança {CONFIDENCE_LABELS[confidence].toLowerCase()}
    </Badge>
)
