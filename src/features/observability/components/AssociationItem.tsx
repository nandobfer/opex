"use client"

import type { ReactNode } from "react"
import { Check, Undo2, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { InfoTooltip } from "@/components/ui/info-tooltip"
import { formatMoment } from "../format"
import { useOperationLink } from "../hooks/useObservability"
import type { AssociationDto, LinkState } from "../types"

const STATES: Record<AssociationDto["state"], { label: string; variant: "default" | "secondary" | "outline" }> = {
    confirmed: { label: "Confirmada", variant: "default" },
    hypothesis: { label: "Hipótese", variant: "outline" },
    rejected: { label: "Recusada", variant: "secondary" },
}
const ACTIONS = { confirmed: "Confirmada", rejected: "Recusada", removed: "Desfeita" } as const

const History = ({ items }: { items: AssociationDto["history"] }) => (
    <ul className="space-y-0.5">
        {items.map(({ at, action }) => (
            <li key={at}>
                {ACTIONS[action]} em {formatMoment(at)}
            </li>
        ))}
    </ul>
)

/** Um vínculo entre operação e entrega. Hipótese é sugestão: só entra nos totais depois de confirmada. */
export function AssociationItem({ project, readOnly, item, onDecided, children }: { project: string; readOnly: boolean; item: AssociationDto; onDecided?: () => void; children: ReactNode }) {
    const link = useOperationLink(project)
    const { operation, task, state, reason, releases, since, history } = item
    const decide = (next: LinkState | null) => link.mutate({ operation, taskId: task.id, state: next, origin: state === "hypothesis" ? "hypothesis" : "manual" }, { onSettled: onDecided })
    const { label, variant } = STATES[state]
    return (
        <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1 text-sm">
                {children}
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Badge variant={variant}>{label}</Badge>
                    {reason && <span>{reason}</span>}
                    {since && state === "confirmed" && <span>Desde {formatMoment(since)}.</span>}
                    {releases.length > 0 && (
                        <span>
                            No ar em <span className="font-mono">{releases.map((release) => release.label).join(", ")}</span>
                        </span>
                    )}
                    {history.length > 0 && <InfoTooltip label="o histórico do vínculo" text={<History items={history} />} />}
                </div>
            </div>
            {!readOnly && (
                <div className="flex shrink-0 gap-2">
                    {state === "hypothesis" ? (
                        <>
                            <Button type="button" size="sm" onClick={() => decide("confirmed")}>
                                <Check aria-hidden /> Confirmar
                            </Button>
                            <Button type="button" size="sm" variant="outline" className="bg-transparent" onClick={() => decide("rejected")}>
                                <X aria-hidden /> Recusar
                            </Button>
                        </>
                    ) : (
                        <Button type="button" size="sm" variant="outline" className="bg-transparent" onClick={() => decide(null)}>
                            <Undo2 aria-hidden /> Desfazer
                        </Button>
                    )}
                </div>
            )}
        </div>
    )
}
