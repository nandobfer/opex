"use client"

import { Handle, Position, type NodeProps } from "@xyflow/react"
import { motion } from "framer-motion"
import { RefreshCcw } from "lucide-react"
import { COMPARISON_LABELS, COMPARISON_RESULTS } from "@/features/prognostic-agent/constants"
import { cn } from "@/lib/utils"
import type { CycleGroup } from "../../graph/cycles"
import type { GraphCycleDto } from "../../graph/types"
import type { CycleFlowNode } from "./flow-items"
import { nodeHighlight, useGraphUi, useInteraction, type NodeHighlight } from "./graph-store"
import { only } from "./NodeShell"
import { TONE_CLASSES } from "./tones"

/** Resultado das correções do ciclo, do pior para o melhor. */
export function cycleResults({ results }: Pick<GraphCycleDto, "results">): string {
    const parts = COMPARISON_RESULTS.flatMap((result) => (results[result] ? `${COMPARISON_LABELS[result]}: ${results[result]}` : []))
    return parts.join(" · ") || "Nenhuma correção comparada"
}

export const cycleSize = ({ tasks }: Pick<CycleGroup, "tasks">) => (tasks.length === 1 ? "1 tarefa entregue ou encerrada" : `${tasks.length} tarefas entregues ou encerradas`)

/** Ciclo de evolução encerrado: abrir traz de volta a análise e as tarefas dela. */
export function CycleNodeView({ id, data: { group } }: NodeProps<CycleFlowNode>) {
    const { store, expandCycle, reducedMotion } = useGraphUi()
    const highlight = useInteraction<NodeHighlight>(store, (current) => nodeHighlight(current, id))
    const results = cycleResults(group.cycle)
    return (
        <motion.div initial={reducedMotion ? false : { opacity: 0, scale: 0.96 }} animate={{ opacity: highlight === "dimmed" ? 0.28 : 1, scale: 1 }} transition={{ duration: reducedMotion ? 0 : 0.2 }} className="h-full w-full">
            <Handle type="target" position={Position.Left} isConnectable={false} className="!opacity-0" />
            <button
                type="button"
                data-graph-node={id}
                onClick={only(() => expandCycle(id))}
                aria-label={`Ciclo ${group.cycle.number} encerrado. ${cycleSize(group)}. ${results}. Mostrar no grafo`}
                className={cn("nodrag flex h-full w-full items-center gap-3 rounded-2xl border border-dashed px-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", TONE_CLASSES.done.badge)}
            >
                <RefreshCcw className="h-6 w-6 shrink-0" aria-hidden />
                <span className="min-w-0">
                    <span className="block text-sm font-semibold">Ciclo {group.cycle.number} encerrado</span>
                    <span className="block truncate text-xs">{cycleSize(group)}</span>
                    <span className="line-clamp-2 text-xs text-muted-foreground" title={results}>
                        {results}
                    </span>
                </span>
            </button>
            <Handle type="source" position={Position.Right} isConnectable={false} className="!opacity-0" />
        </motion.div>
    )
}
