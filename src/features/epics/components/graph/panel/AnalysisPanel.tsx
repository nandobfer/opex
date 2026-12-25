"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatMetricValue } from "@/components/metrics/format"
import { formatCount, formatMoment } from "@/features/observability/format"
import { useWithReturn } from "@/features/observability/hooks/useWithReturn"
import { RunStatusBadge } from "@/features/prognostic-agent/components/badges"
import { ENGINE_LABELS, isActiveStatus, prognosticRunPath, PROPOSAL_STATUS_LABELS } from "@/features/prognostic-agent/constants"
import { formatRunCost, formatWindow } from "@/features/prognostic-agent/format"
import { useRun } from "@/features/prognostic-agent/hooks/usePrognostic"
import type { RunDetailDto } from "@/features/prognostic-agent/types"
import type { GraphAnalysisDto, GraphEvolutionDto, GraphNodeDto } from "../../../graph/types"
import { taskKey } from "../../../keys"
import { cycleResults } from "../CycleNode"
import { analysisOutcome } from "../AnalysisNode"
import { PanelField } from "./PanelFields"
import { PanelFrame, type PanelFrameProps } from "./PanelFrame"

interface NodeLink {
    key: string
    label: string
    title: string
    detail?: string
}

function NodeLinks({ title, items, onNavigate }: { title: string; items: readonly NodeLink[]; onNavigate: (key: string) => void }) {
    if (!items.length) return null
    return (
        <section className="space-y-1.5">
            <h3 className="text-xs font-semibold text-muted-foreground">
                {title} <span className="font-mono font-normal">{items.length}</span>
            </h3>
            <ul className="space-y-1">
                {items.map(({ key, label, title: name, detail }) => (
                    <li key={key}>
                        <button type="button" onClick={() => onNavigate(key)} className="w-full rounded-md border p-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            <span className="flex items-center justify-between gap-2 text-xs">
                                <span className="truncate font-mono font-semibold text-primary">{label}</span>
                                {detail && <span className="shrink-0 text-muted-foreground">{detail}</span>}
                            </span>
                            <span className="block break-words">{name}</span>
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    )
}

/** O mesmo consumo do relatório: custo efetivo, estimado ou desconhecido, com o preço de tabela à parte. */
function Consumption({ usage, cost }: Pick<RunDetailDto, "usage" | "cost">) {
    return (
        <>
            <span className="block">{`${formatCount(usage.totalTokens)} tokens em ${formatCount(usage.steps)} ${usage.steps === 1 ? "passo" : "passos"}`}</span>
            <span className="block">Custo: {formatRunCost(cost)}</span>
            <span className="block text-xs text-muted-foreground">Preço de tabela: {cost.tableUsd === null ? "Desconhecido" : formatMetricValue(cost.tableUsd, "usd")}</span>
            {cost.note && <span className="block text-xs text-muted-foreground">{cost.note}</span>}
        </>
    )
}

interface AnalysisPanelProps extends Pick<PanelFrameProps, "mobile" | "onClose"> {
    analysis: GraphAnalysisDto
    nodes: readonly GraphNodeDto[]
    evolution: GraphEvolutionDto
    onNavigate: (key: string) => void
}

/** O que a análise examinou, o que concluiu e o que nasceu dela. */
export function AnalysisPanel({ analysis, nodes, evolution, mobile, onNavigate, onClose }: AnalysisPanelProps) {
    const withReturn = useWithReturn()
    const run = useRun(analysis.id)
    const byKey = new Map(nodes.map((node) => [node.key, node]))
    const tasks = (ids: readonly string[]) => ids.flatMap((id) => byKey.get(taskKey(id)) ?? []).map(({ key, label, title }): NodeLink => ({ key, label, title }))
    const active = isActiveStatus(analysis.status)
    const cycle = evolution.cycles.find(({ analysisKey }) => analysisKey === analysis.key)
    const period = formatWindow(analysis.window)
    let summary: ReactNode = analysis.message
    if (run.data?.report) summary = run.data.report.summary
    else if (run.isLoading && !active) summary = <Skeleton className="h-16 w-full" />
    let consumption: ReactNode = "Não foi possível carregar"
    if (run.data) consumption = <Consumption usage={run.data.usage} cost={run.data.cost} />
    else if (run.isLoading) consumption = <Skeleton className="h-14 w-full" />
    return (
        <PanelFrame label="Análise" title={`Análise de ${period}`} mobile={mobile} onClose={onClose}>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pb-3 pt-1">
                <div className="space-y-2">
                    <h2 className="break-words text-base font-semibold leading-snug">Análise de {period}</h2>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <RunStatusBadge status={analysis.status} /> {analysisOutcome(analysis)}
                    </div>
                    {summary && <div className="break-words text-sm">{summary}</div>}
                    <Button asChild size="sm" variant="outline" className="h-9 w-full">
                        <Link href={withReturn(prognosticRunPath(analysis.id))}>
                            {active ? "Acompanhar a análise" : "Abrir o relatório"} <ArrowRight aria-hidden />
                        </Link>
                    </Button>
                </div>
                <dl className="space-y-3">
                    <PanelField label="Motor e modelo">
                        {[ENGINE_LABELS[analysis.engine], analysis.modelLabel, run.data?.config.variant].filter(Boolean).join(" · ")}
                    </PanelField>
                    {cycle && <PanelField label={`Ciclo ${cycle.number}`}>{cycle.superseded || Object.keys(cycle.results).length ? cycleResults(cycle) : "Em andamento: a próxima análise reavalia as correções."}</PanelField>}
                    <PanelField label="Consumo">{consumption}</PanelField>
                    <PanelField label={analysis.finishedAt ? "Terminou em" : "Começou em"}>{formatMoment(analysis.finishedAt ?? analysis.createdAt)}</PanelField>
                </dl>
                <NodeLinks title="Propostas" items={evolution.proposals.filter(({ analysisKey }) => analysisKey === analysis.key).map(({ key, code, title, status }) => ({ key, title, label: code ?? "Épico", detail: PROPOSAL_STATUS_LABELS[status] }))} onNavigate={onNavigate} />
                <NodeLinks title="Tarefas criadas" items={tasks(evolution.origins.filter(({ analysisKey }) => analysisKey === analysis.key).map(({ taskId }) => taskId))} onNavigate={onNavigate} />
                <NodeLinks title={analysis.whole && !analysis.uncheckedIds.length ? "Entregas examinadas, o épico inteiro" : "Entregas examinadas"} items={tasks(analysis.taskIds)} onNavigate={onNavigate} />
                <NodeLinks title={active ? "Entregas escolhidas, ainda não conferidas" : "Entregas escolhidas que não foram conferidas"} items={tasks(analysis.uncheckedIds)} onNavigate={onNavigate} />
            </div>
        </PanelFrame>
    )
}
