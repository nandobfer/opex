"use client"

import { Fragment } from "react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { actionLabel, type GraphAction, type GraphActionId } from "../../graph/actions"
import type { GraphNodeDto } from "../../graph/types"
import { GRAPH_ACTION_ICONS } from "./action-icons"

interface EpicGraphMenuProps {
    /** `null` = fechado. Coordenadas relativas ao quadro do grafo. */
    target: { node: GraphNodeDto; x: number; y: number } | null
    actions: readonly GraphAction[]
    onAction: (key: string, action: GraphActionId) => void
    onClose: () => void
    /** Devolve o foco ao cartão de origem. */
    onRestoreFocus: (key: string) => void
}

/** Menu do nó, no ponto do clique: o mesmo no botão direito, no "⋯", no toque longo e no Shift+F10. */
export function EpicGraphMenu({ target, actions, onAction, onClose, onRestoreFocus }: EpicGraphMenuProps) {
    if (!target) return null
    const { node, x, y } = target
    return (
        <DropdownMenu key={`${node.key}:${x}:${y}`} open onOpenChange={(open) => !open && onClose()}>
            <DropdownMenuTrigger asChild>
                <span aria-hidden tabIndex={-1} className="pointer-events-none absolute h-0 w-0" style={{ left: x, top: y }} />
            </DropdownMenuTrigger>
            <DropdownMenuContent
                align="start"
                className="w-64"
                onCloseAutoFocus={(event) => {
                    event.preventDefault()
                    onRestoreFocus(node.key)
                }}
            >
                <DropdownMenuLabel className="truncate text-xs" title={node.title}>
                    <span className="font-mono text-primary">{node.label}</span> {node.title}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {actions.map((action, index) => {
                    const Icon = GRAPH_ACTION_ICONS[action.id]
                    return (
                        <Fragment key={action.id}>
                            {index > 0 && actions[index - 1]!.group !== action.group && <DropdownMenuSeparator />}
                            <DropdownMenuItem className={cn("gap-2", action.group === "primary" && "font-medium", action.id === "archive" && "text-destructive focus:text-destructive")} onSelect={() => onAction(node.key, action.id)}>
                                <Icon className="h-4 w-4 shrink-0" aria-hidden /> {actionLabel(action, node)}
                                {action.confirm && "…"}
                            </DropdownMenuItem>
                        </Fragment>
                    )
                })}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
