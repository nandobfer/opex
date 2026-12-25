"use client"

import Link from "next/link"
import { MoreHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DeliveryHealthView } from "@/features/prognostic-agent/components/health/DeliveryHealthView"
import { cn } from "@/lib/utils"
import type { AttentionItem } from "../../../execution/attention"
import type { EpicTaskExecutionDto } from "../../../execution/types"
import type { GraphAction, GraphActionId } from "../../../graph/actions"
import { nodeStateOf } from "../../../graph/delivery-state"
import { NODE_KINDS, tabFor, type EpicPanelTab } from "../../../graph/node-kinds"
import type { GraphEdgeDto, GraphNodeDto } from "../../../graph/types"
import type { EpicSummaryDto } from "../../../types"
import { TaskExecutionNotice } from "../../execution/TaskExecutionNotice"
import { EpicMetricsTab } from "../../metrics/EpicMetricsTab"
import { UNFINISHED_CREATION } from "../DeliveryNode"
import { StateLabel } from "../NodeShell"
import { DependenciesTab } from "./DependenciesTab"
import { DevelopmentTab } from "./DevelopmentTab"
import { HistoryTab } from "./HistoryTab"
import { OverviewTab } from "./OverviewTab"
import { PanelFrame } from "./PanelFrame"
import { PanelTabs } from "./PanelTabs"

export interface EpicGraphPanelProps {
    node: GraphNodeDto
    epic: EpicSummaryDto
    nodes: readonly GraphNodeDto[]
    edges: readonly GraphEdgeDto[]
    actions: readonly GraphAction[]
    tab: EpicPanelTab
    editing: boolean
    readOnly: boolean
    /** Situação da entrega na execução do épico. */
    execution: EpicTaskExecutionDto | null
    /** Proposta aprovada cuja criação ainda não terminou: acompanha e retoma a mesma operação. */
    onResumeCreation: (() => void) | null
    /** O que espera o dono neste nó. */
    attention: AttentionItem | null
    onTab: (tab: EpicPanelTab) => void
    onAction: (key: string, action: GraphActionId) => void
    onMenu: (key: string, point: { x: number; y: number }) => void
    onNavigate: (key: string) => void
    onRemoveEdge: (edgeId: string) => void
    /** Abre a nova análise: de uma entrega ou do épico inteiro. */
    onAnalyze: (taskId: string | null) => void
    mobile: boolean
    onClose: () => void
}

/** A tarefa só do rascunho e a issue sem tarefa não têm mesa nem histórico para ler. */
const tabsOf = (node: GraphNodeDto, readOnly: boolean) => NODE_KINDS[node.kind].tabs.filter((tab) => (tab !== "historico" && tab !== "saude") || (Boolean(node.task) && !readOnly)).filter((tab) => tab !== "desenvolvimento" || Boolean(node.task)).filter((tab) => tab !== "metricas" || !readOnly)

/** Por que as propostas não podem virar tarefa agora. Editar e descartar continuam valendo. */
export const approvalBlock = (epic: Pick<EpicSummaryDto, "status">) => (epic.status === "active" ? null : "Retome o desenvolvimento do épico para aprovar propostas")

function PanelBody({ node, epic, nodes, edges, actions, tab, editing, readOnly, execution, onResumeCreation, attention, onTab, onAction, onMenu, onNavigate, onRemoveEdge, onAnalyze }: Omit<EpicGraphPanelProps, "onClose" | "mobile">) {
    const state = nodeStateOf(node)
    const primary = actions.find((action) => action.group === "primary")
    const tabs = tabsOf(node, readOnly)
    const allowed = tabFor(node.kind, tab)
    const current = tabs.includes(allowed) ? allowed : tabs[0]!
    const add = actions.some((action) => action.id === "add-dependency") ? () => onAction(node.key, "add-dependency") : null
    return (
        <>
            <div className="shrink-0 space-y-2 px-3 pb-2 pt-1">
                <h2 className="break-words text-base font-semibold leading-snug">{node.title}</h2>
                <div className="flex flex-wrap items-center gap-2">
                    {node.kind !== "epic" && <StateLabel state={state} />}
                    {node.kind !== "delivery" && <span className="text-xs text-muted-foreground">{node.kind === "epic" ? "Tarefa principal" : "De fora do épico"}</span>}
                    {node.projectName && <span className="truncate text-xs text-muted-foreground">{node.projectName}</span>}
                </div>
                {state.warning && <p className="text-xs text-warning">{state.warning}</p>}
                {onResumeCreation && (
                    <div className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
                        <p>{UNFINISHED_CREATION}. Acompanhe ou tente de novo: nada é criado em dobro.</p>
                        <Button type="button" size="sm" variant="outline" className="h-9 w-full" onClick={onResumeCreation}>
                            Acompanhar a criação
                        </Button>
                    </div>
                )}
                {execution && !readOnly && <TaskExecutionNotice epicId={epic.id} label={node.label} task={execution} />}
                {attention?.kind === "divergence" && attention.action.href && (
                    <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
                        {attention.detail}.{" "}
                        <Link href={attention.action.href} className="font-medium text-primary hover:underline">
                            {attention.action.label}
                        </Link>
                    </p>
                )}
                {actions.length > 0 && (
                    <div className="flex items-center gap-2">
                        {primary && (
                            <Button type="button" size="sm" variant={primary.id === "start" ? "default" : "outline"} className="h-9 flex-1" onClick={() => onAction(node.key, primary.id)}>
                                {primary.label}
                            </Button>
                        )}
                        <Button
                            type="button"
                            variant="outline"
                            size={primary ? "icon" : "sm"}
                            className={cn("h-9", primary ? "w-9 shrink-0" : "flex-1")}
                            aria-label={`Ações de ${node.label}`}
                            aria-haspopup="menu"
                            onClick={(event) => {
                                const box = event.currentTarget.getBoundingClientRect()
                                onMenu(node.key, { x: box.left, y: box.bottom })
                            }}
                        >
                            <MoreHorizontal className="h-4 w-4" aria-hidden /> {!primary && "Ações"}
                        </Button>
                    </div>
                )}
            </div>
            <PanelTabs key={node.key} tabs={tabs} value={current} onChange={onTab}>
                {current === "visao-geral" ? (
                    <OverviewTab node={node} epic={epic} readOnly={readOnly} />
                ) : current === "saude" ? (
                    <DeliveryHealthView epicId={epic.id} taskId={node.task!.id} blocked={approvalBlock(epic)} onAnalyze={() => onAnalyze(node.kind === "epic" ? null : node.task!.id)} />
                ) : current === "dependencias" ? (
                    <DependenciesTab node={node} nodes={nodes} edges={edges} editing={editing} onNavigate={onNavigate} onRemove={onRemoveEdge} onAdd={add} />
                ) : current === "metricas" ? (
                    <EpicMetricsTab epicId={epic.id} />
                ) : current === "desenvolvimento" ? (
                    <DevelopmentTab node={node} readOnly={readOnly} />
                ) : (
                    <HistoryTab key={node.task!.id} taskId={node.task!.id} />
                )}
            </PanelTabs>
        </>
    )
}

/** Painel de uma tarefa do grafo. */
export function EpicGraphPanel({ mobile, onClose, ...body }: EpicGraphPanelProps) {
    return (
        <PanelFrame label={body.node.label} title={body.node.title} mobile={mobile} onClose={onClose}>
            <PanelBody {...body} />
        </PanelFrame>
    )
}
