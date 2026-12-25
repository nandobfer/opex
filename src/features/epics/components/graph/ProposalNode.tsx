"use client"

import type { NodeProps } from "@xyflow/react"
import { Loader2, SquareDashed } from "lucide-react"
import { PROPOSAL_STATUS_LABELS, PROPOSAL_TYPE_LABELS, SEVERITY_LABELS } from "@/features/prognostic-agent/constants"
import { cn } from "@/lib/utils"
import { useGraphUi, useInteraction } from "./graph-store"
import type { ProposalFlowNode } from "./flow-items"
import { FarMark, NodeShell, ToneLabel } from "./NodeShell"

/** Proposta ainda sem tarefa: borda tracejada, fora do progresso e da execução. */
export function ProposalNodeView({ id, data: { proposal, rank } }: NodeProps<ProposalFlowNode>) {
    const { store } = useGraphUi()
    const level = useInteraction(store, (current) => current.get().level)
    const converting = proposal.status === "converting"
    const status = PROPOSAL_STATUS_LABELS[proposal.status]
    const type = PROPOSAL_TYPE_LABELS[proposal.type]
    const details = [proposal.severity && `Gravidade ${SEVERITY_LABELS[proposal.severity].toLowerCase()}`, proposal.code ?? "Épico"].filter(Boolean).join(" · ")
    const icon = converting ? Loader2 : SquareDashed
    const tone = converting ? "running" : "available"
    return (
        <NodeShell id={id} rank={rank} label={[`Proposta: ${proposal.title}`, type, status, details].join(". ")} className="border-2 border-dashed border-info/60 bg-background" connectable={{ source: false, target: false }}>
            {level === "far" ? (
                <FarMark label="Proposta" icon={icon} tone={tone} spin={converting} small />
            ) : (
                <div className="pointer-events-none flex h-full flex-col justify-between p-3">
                    <p className={cn("flex items-center justify-between gap-2 font-semibold text-info", level === "medium" ? "text-lg" : "text-xs")}>
                        Proposta
                        <span className="font-normal text-muted-foreground">{type}</span>
                    </p>
                    <p className={cn("font-medium", level === "medium" ? "line-clamp-2 text-lg leading-6" : "line-clamp-3 text-[13px] leading-[18px]")} title={proposal.title}>
                        {proposal.title}
                    </p>
                    <ToneLabel icon={icon} tone={tone} label={status} spin={converting} className={level === "medium" ? "text-base [&_svg]:size-5" : undefined} />
                    {level === "near" && <p className="truncate text-[11px] leading-4 text-muted-foreground">{proposal.edited ? `${details} · texto editado` : details}</p>}
                </div>
            )}
        </NodeShell>
    )
}
