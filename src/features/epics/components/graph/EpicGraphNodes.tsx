"use client"

import { memo } from "react"
import { Handle, Position, type NodeProps, type NodeTypes } from "@xyflow/react"
import { motion } from "framer-motion"
import { CheckCheck, ExternalLink } from "lucide-react"
import { cn } from "@/lib/utils"
import { nodeStateOf } from "../../graph/delivery-state"
import { NODE_KINDS } from "../../graph/node-kinds"
import { nodeHighlight, useGraphUi, useInteraction, type NodeHighlight } from "./graph-store"
import type { CardNode, CollapsedNode } from "./flow-items"
import { TONE_CLASSES } from "./tones"
import { FarContent, MenuButton, NodeShell, only, StateLabel } from "./NodeShell"
import { AnalysisNodeView } from "./AnalysisNode"
import { CycleNodeView } from "./CycleNode"
import { DeliveryNodeView } from "./DeliveryNode"
import { ProposalNodeView } from "./ProposalNode"
import { RootNodeView } from "./RootNode"

/** Cartões do canvas. Tamanho fixo em todos os níveis de zoom; o que muda é o conteúdo. */

function ExternalNodeView({ id, data }: NodeProps<CardNode>) {
    const { store } = useGraphUi()
    const level = useInteraction(store, (current) => current.get().level)
    const { node, rank } = data
    const state = nodeStateOf(node)
    const origin = node.epic ? `Épico ${node.epic.code}` : (node.repo ?? node.projectName ?? "Fora do épico")
    return (
        <NodeShell id={id} rank={rank} label={`${node.label}, externa a este épico: ${node.title}. ${state.label}`} className="border-dashed bg-background" connectable={{ source: NODE_KINDS.external.canBlock, target: false }}>
            {level === "far" ? (
                <FarContent node={node} state={state} />
            ) : (
                <div className="pointer-events-none flex h-full flex-col justify-between p-2">
                    <div className="flex h-5 items-center gap-1.5 [&_button]:pointer-events-auto">
                        <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="truncate font-mono text-xs font-semibold" title={node.label}>
                            {node.label}
                        </span>
                        <span className="ml-auto shrink-0">
                            <MenuButton node={node} />
                        </span>
                    </div>
                    <p className="truncate text-xs text-muted-foreground" title={node.title}>
                        {node.title}
                    </p>
                    <div className="flex min-w-0 items-center justify-between gap-2">
                        <StateLabel state={state} className="text-[11px]" />
                        <span className="max-w-[50%] shrink-0 truncate text-[10px] text-muted-foreground" title={origin}>
                            {origin}
                        </span>
                    </div>
                </div>
            )}
        </NodeShell>
    )
}

function CollapsedNodeView({ id, data }: NodeProps<CollapsedNode>) {
    const { store, expandDone, reducedMotion } = useGraphUi()
    const highlight = useInteraction<NodeHighlight>(store, (current) => nodeHighlight(current, id))
    return (
        <motion.div initial={reducedMotion ? false : { opacity: 0, scale: 0.96 }} animate={{ opacity: highlight === "dimmed" ? 0.28 : 1, scale: 1 }} transition={{ duration: reducedMotion ? 0 : 0.2 }} className="h-full w-full">
            <Handle type="target" position={Position.Left} isConnectable={false} className="!opacity-0" />
            <button
                type="button"
                data-graph-node={id}
                onClick={only(expandDone)}
                className={cn("nodrag flex h-full w-full items-center gap-3 rounded-lg border border-dashed px-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", TONE_CLASSES.done.badge)}
            >
                <CheckCheck className="h-6 w-6 shrink-0" aria-hidden />
                <span className="min-w-0">
                    <span className="block text-sm font-semibold">{data.count} terminadas</span>
                    <span className="block text-xs text-muted-foreground">Mostrar no grafo</span>
                </span>
            </button>
            <Handle type="source" position={Position.Right} isConnectable={false} className="!opacity-0" />
        </motion.div>
    )
}

export const EPIC_NODE_TYPES = {
    epic: memo(RootNodeView),
    delivery: memo(DeliveryNodeView),
    external: memo(ExternalNodeView),
    collapsed: memo(CollapsedNodeView),
    analysis: memo(AnalysisNodeView),
    proposal: memo(ProposalNodeView),
    cycle: memo(CycleNodeView),
} as NodeTypes
