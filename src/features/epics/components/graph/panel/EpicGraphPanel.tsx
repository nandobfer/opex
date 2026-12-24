"use client"

import { useState } from "react"
import Link from "next/link"
import { motion } from "framer-motion"
import { ChevronDown, ChevronUp, MoreHorizontal, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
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
import { StateLabel } from "../NodeShell"
import { DependenciesTab } from "./DependenciesTab"
import { DevelopmentTab } from "./DevelopmentTab"
import { HistoryTab } from "./HistoryTab"
import { OverviewTab } from "./OverviewTab"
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
    /** O que espera o dono neste nó. */
    attention: AttentionItem | null
    onTab: (tab: EpicPanelTab) => void
    onAction: (key: string, action: GraphActionId) => void
    onMenu: (key: string, point: { x: number; y: number }) => void
    onNavigate: (key: string) => void
    onRemoveEdge: (edgeId: string) => void
    onClose: () => void
}

/** A tarefa só do rascunho e a issue sem tarefa não têm mesa nem histórico para ler. */
const tabsOf = (node: GraphNodeDto, readOnly: boolean) => NODE_KINDS[node.kind].tabs.filter((tab) => tab !== "historico" || (Boolean(node.task) && !readOnly)).filter((tab) => tab !== "desenvolvimento" || Boolean(node.task)).filter((tab) => tab !== "metricas" || !readOnly)

function PanelBody({ node, epic, nodes, edges, actions, tab, editing, readOnly, execution, attention, onTab, onAction, onMenu, onNavigate, onRemoveEdge }: Omit<EpicGraphPanelProps, "onClose">) {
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

/** Painel lateral do nó, por cima do canvas (a câmera não se move ao abrir). */
export function EpicGraphPanel({ onClose, ...body }: EpicGraphPanelProps) {
    return (
        <motion.aside
            aria-label={`Detalhes de ${body.node.label}`}
            initial={{ x: 24, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 24, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="absolute inset-y-0 right-0 z-10 flex w-[min(380px,90%)] flex-col border-l bg-card shadow-xl"
            onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return
                event.preventDefault()
                onClose()
            }}
        >
            <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2">
                <span className="truncate font-mono text-xs font-semibold text-primary">{body.node.label}</span>
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Fechar detalhes" onClick={onClose}>
                    <X className="h-4 w-4" aria-hidden />
                </Button>
            </div>
            <PanelBody {...body} />
        </motion.aside>
    )
}

/** No celular, folha que sobe de baixo com duas alturas. */
export function EpicGraphDrawer({ onClose, ...body }: EpicGraphPanelProps) {
    const [expanded, setExpanded] = useState(false)
    const Icon = expanded ? ChevronDown : ChevronUp
    return (
        <Sheet open onOpenChange={(open) => !open && onClose()}>
            <SheetContent className={cn("flex flex-col gap-0 overflow-hidden p-0 transition-[height] duration-200 motion-reduce:transition-none", expanded ? "h-[85dvh]" : "h-[55dvh]")}>
                <div className="flex shrink-0 items-center gap-2 pl-3 pr-12 pt-2">
                    <SheetTitle className="min-w-0 flex-1 truncate font-mono text-xs font-semibold text-primary">{body.node.label}</SheetTitle>
                    <SheetDescription className="sr-only">Detalhes de {body.node.title}</SheetDescription>
                    <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label={expanded ? "Reduzir detalhes" : "Expandir detalhes"} aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
                        <Icon className="h-5 w-5" aria-hidden />
                    </Button>
                </div>
                <PanelBody {...body} />
            </SheetContent>
        </Sheet>
    )
}
