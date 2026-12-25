"use client"

import type { NodeProps } from "@xyflow/react"
import { ENGINE_LABELS, isActiveStatus, RUN_STATUS_LABELS, STAGE_LABELS } from "@/features/prognostic-agent/constants"
import { formatWindow } from "@/features/prognostic-agent/format"
import { cn } from "@/lib/utils"
import type { GraphAnalysisDto } from "../../graph/types"
import { useGraphUi, useInteraction } from "./graph-store"
import type { AnalysisFlowNode } from "./flow-items"
import { ANALYSIS_ICON, analysisVisual } from "./health-tones"
import { FarMark, NodeShell, ToneLabel } from "./NodeShell"
import { TONE_CLASSES } from "./tones"

const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`

/** O que já foi conferido. Enquanto falta alguma, diz quantas das escolhidas a coleta alcançou. */
export function analysisScope({ status, whole, taskIds, uncheckedIds }: Pick<GraphAnalysisDto, "status" | "whole" | "taskIds" | "uncheckedIds">): string {
    const total = taskIds.length + uncheckedIds.length
    if (!uncheckedIds.length) return whole ? "Épico inteiro" : count(total, "entrega", "entregas")
    if (!taskIds.length) return isActiveStatus(status) ? `${count(total, "entrega", "entregas")} a conferir` : "nenhuma entrega conferida"
    return `${taskIds.length} de ${count(total, "entrega conferida", "entregas conferidas")}`
}
export const analysisOutcome = ({ status, stage, findings, proposals }: GraphAnalysisDto) =>
    isActiveStatus(status) ? STAGE_LABELS[stage] : findings === null || proposals === null ? null : `${count(findings, "achado", "achados")} · ${count(proposals, "proposta", "propostas")}`

/** Análise do Agente Prognóstico. Não é entrega: sem mesa, sem issue e fora do progresso. */
export function AnalysisNodeView({ id, data: { analysis, rank } }: NodeProps<AnalysisFlowNode>) {
    const { store } = useGraphUi()
    const level = useInteraction(store, (current) => current.get().level)
    const visual = analysisVisual(analysis.status)
    const active = isActiveStatus(analysis.status)
    const status = RUN_STATUS_LABELS[analysis.status]
    const period = formatWindow(analysis.window)
    const outcome = analysisOutcome(analysis)
    const engine = `${ENGINE_LABELS[analysis.engine]} · ${analysis.modelLabel}`
    return (
        <NodeShell id={id} rank={rank} label={[`Análise de ${period}`, status, outcome, analysisScope(analysis), engine].filter(Boolean).join(". ")} className={cn("rounded-2xl bg-background", TONE_CLASSES[visual.tone].border)} connectable={{ source: false, target: false }}>
            {level === "far" ? (
                <FarMark label="Análise" icon={visual.icon} tone={visual.tone} spin={active} small className="rounded-2xl" />
            ) : (
                <div className="pointer-events-none flex h-full flex-col justify-between p-3">
                    <p className={cn("flex items-center gap-1.5 font-semibold", level === "medium" ? "text-lg" : "text-xs")}>
                        <ANALYSIS_ICON className="h-4 w-4 shrink-0 text-primary" aria-hidden /> Análise
                    </p>
                    <ToneLabel icon={visual.icon} tone={visual.tone} label={status} spin={active} className={level === "medium" ? "text-base [&_svg]:size-5" : undefined} />
                    <p className={cn("truncate", level === "medium" ? "text-base" : "text-xs")}>{outcome ?? analysis.message ?? "Sem relatório"}</p>
                    {level === "near" && (
                        <div className="space-y-0.5 text-[11px] leading-4 text-muted-foreground">
                            <p className="truncate">{`${period} · ${analysisScope(analysis)}`}</p>
                            <p className="truncate" title={engine}>
                                {engine}
                            </p>
                        </div>
                    )}
                </div>
            )}
        </NodeShell>
    )
}
