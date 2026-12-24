"use client"

import type { NodeProps } from "@xyflow/react"
import { ColumnIconView } from "@/features/tasks/components/column-icons"
import { cn } from "@/lib/utils"
import { actionLabel, contextActions, type GraphActionId } from "../../graph/actions"
import { EpicCounters } from "../EpicCounters"
import { EpicProgressBar } from "../EpicProgressBar"
import { GRAPH_ACTION_ICONS } from "./action-icons"
import { useGraphUi, useInteraction } from "./graph-store"
import type { CardNode } from "./flow-items"
import { MenuButton, NodeShell, only } from "./NodeShell"

/** Atalhos no cartão da raiz; o menu traz a lista inteira. */
const ROOT_SHORTCUTS: ReadonlySet<GraphActionId> = new Set(["open-task", "edit-epic", "create-dependent", "link-existing", "sync-epic", "conclude-epic", "reopen-epic"])

export function RootNodeView({ id, data }: NodeProps<CardNode>) {
    const { store, context, runAction } = useGraphUi()
    const level = useInteraction(store, (current) => current.get().level)
    const { node, rank, epic } = data
    if (!epic) return null
    const shortcuts = contextActions(node, context).filter((item) => ROOT_SHORTCUTS.has(item.id))
    return (
        <NodeShell id={id} rank={rank} label={`Épico ${node.label}: ${node.title}. ${epic.progress.concluded} de ${epic.progress.total} concluídas`} className="border-l-8" style={{ borderColor: epic.color }} connectable={{ source: false, target: false }}>
            {level === "far" ? (
                <div className="pointer-events-none flex h-full items-center justify-center gap-3 px-3">
                    <ColumnIconView icon={epic.icon} className="h-10 w-10 shrink-0" />
                    <span className="truncate font-mono text-4xl font-bold">{epic.progress.percent === null ? node.label : `${epic.progress.percent}%`}</span>
                </div>
            ) : (
                <div className="pointer-events-none flex h-full flex-col justify-between p-3">
                    <div className="flex h-6 items-center gap-2 [&_button]:pointer-events-auto">
                        <ColumnIconView icon={epic.icon} className="h-4 w-4 shrink-0" />
                        <span className={cn("truncate font-mono font-semibold", level === "medium" ? "text-lg" : "text-xs")}>{node.label}</span>
                        <span className="ml-auto shrink-0">
                            <MenuButton node={node} />
                        </span>
                    </div>
                    <p className={cn("line-clamp-2 font-semibold", level === "medium" ? "text-lg leading-6" : "text-sm")} title={node.title}>
                        {node.title}
                    </p>
                    <EpicProgressBar progress={epic.progress} color={epic.color} />
                    {level === "near" && <EpicCounters progress={epic.progress} />}
                    {level === "near" && shortcuts.length > 0 && (
                        <div className="-mx-1 flex h-7 items-center gap-1">
                            {shortcuts.map((item) => {
                                const Icon = GRAPH_ACTION_ICONS[item.id]
                                return (
                                    <button
                                        key={item.id}
                                        type="button"
                                        tabIndex={-1}
                                        aria-label={actionLabel(item, node)}
                                        title={actionLabel(item, node)}
                                        onClick={only(() => runAction(id, item.id))}
                                        className="nodrag nopan pointer-events-auto relative z-10 flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                                    >
                                        <Icon className="h-4 w-4" aria-hidden />
                                    </button>
                                )
                            })}
                        </div>
                    )}
                </div>
            )}
        </NodeShell>
    )
}
