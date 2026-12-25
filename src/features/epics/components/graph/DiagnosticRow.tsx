"use client"

import type { ReactNode } from "react"
import { Loader2, RefreshCcw, SquareDashed, type LucideIcon } from "lucide-react"
import { isActiveStatus, PROPOSAL_STATUS_LABELS, PROPOSAL_TYPE_LABELS, RUN_STATUS_LABELS } from "@/features/prognostic-agent/constants"
import { formatWindow } from "@/features/prognostic-agent/format"
import { cn } from "@/lib/utils"
import type { CycleGroup } from "../../graph/cycles"
import type { DiagnosticNode } from "../../graph/evolution"
import type { DeliveryTone } from "../../graph/types"
import { analysisOutcome, analysisScope } from "./AnalysisNode"
import { cycleResults, cycleSize } from "./CycleNode"
import { pickStateOf, useGraphUi, useInteraction, type PickState } from "./graph-store"
import { analysisVisual } from "./health-tones"
import { PickMark, ToneLabel } from "./NodeShell"

interface RowProps {
    id: string
    label: string
    detail: string
    title: string
    status: { icon: LucideIcon; tone: DeliveryTone; label: string; spin: boolean }
    className?: string
    onSelect: (key: string) => void
    children?: ReactNode
}

function Row({ id, label, detail, title, status, className, onSelect, children }: RowProps) {
    const { store } = useGraphUi()
    const selected = useInteraction(store, (current) => current.get().selected === id)
    const pick = useInteraction<PickState>(store, (current) => pickStateOf(current.get().picking, id))
    const pressed = pick === "off" ? selected : pick === "chosen"
    return (
        <div className={cn("relative mb-2 rounded-lg border bg-card p-3", className, pressed && "ring-2 ring-primary", pick === "unavailable" && "opacity-50")} data-list-node={id}>
            <button type="button" onClick={() => onSelect(id)} aria-pressed={pressed} aria-disabled={pick === "unavailable" || undefined} aria-label={`${label}: ${title}. ${status.label}`} className="absolute inset-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            <div className="pointer-events-none space-y-1.5">
                <div className="flex items-center gap-2 text-xs">
                    {(pick === "available" || pick === "chosen") && <PickMark chosen={pick === "chosen"} className="shrink-0" />}
                    <span className="mr-auto font-semibold text-info">{label}</span>
                    <span className="truncate text-muted-foreground">{detail}</span>
                </div>
                <p className="break-words text-sm font-medium">{title}</p>
                <ToneLabel {...status} />
                {children && <p className="text-xs text-muted-foreground">{children}</p>}
            </div>
        </div>
    )
}

/** Ciclo encerrado na lista do celular: tocar mostra a análise e as tarefas dele. */
export function CycleRow({ group }: { group: CycleGroup }) {
    const { expandCycle } = useGraphUi()
    return (
        <Row id={group.key} label={`Ciclo ${group.cycle.number}`} detail={cycleSize(group)} title={cycleResults(group.cycle)} status={{ icon: RefreshCcw, tone: "done", label: "Encerrado", spin: false }} className="border-dashed" onSelect={expandCycle}>
            Toque para mostrar a análise e as tarefas.
        </Row>
    )
}

/** Análise ou proposta na lista do celular. */
export function DiagnosticRow({ item, onSelect }: { item: DiagnosticNode; onSelect: (key: string) => void }) {
    if (item.kind === "analysis") {
        const { analysis } = item
        return (
            <Row id={item.key} label="Análise" detail={analysisScope(analysis)} title={formatWindow(analysis.window)} status={{ ...analysisVisual(analysis.status), label: RUN_STATUS_LABELS[analysis.status], spin: isActiveStatus(analysis.status) }} onSelect={onSelect}>
                {analysisOutcome(analysis) ?? analysis.message}
            </Row>
        )
    }
    const { proposal } = item
    const converting = proposal.status === "converting"
    return <Row id={item.key} label="Proposta" detail={`${PROPOSAL_TYPE_LABELS[proposal.type]} · ${proposal.code ?? "Épico"}`} title={proposal.title} status={{ icon: converting ? Loader2 : SquareDashed, tone: converting ? "running" : "available", label: PROPOSAL_STATUS_LABELS[proposal.status], spin: converting }} className="border-dashed border-info/60" onSelect={onSelect} />
}
