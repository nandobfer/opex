"use client"

import { memo, useMemo } from "react"
import { cn } from "@/lib/utils"
import { layoutGraph, type GraphLayout } from "../../graph/layout"
import type { MiniGraphDto } from "../../graph/types"
import { TONE_CLASSES } from "../graph/tones"

/** Miniatura do grafo real do épico (SVG): mesmas camadas do canvas, sem textos. */

export const MINI_GRAPH_HEIGHT_CLASS = "h-32"

const SIZES = { epic: { width: 44, height: 26 }, delivery: { width: 32, height: 16 }, external: { width: 24, height: 12 } } as const
const PADDING = 12
/** Épico pequeno não é esticado até ocupar o cartão. */
const MIN_VIEW = { width: 420, height: 150 }

export function miniViewBox(layout: GraphLayout): { x: number; y: number; width: number; height: number } {
    const boxes = [...layout.values()]
    if (!boxes.length) return { x: 0, y: 0, ...MIN_VIEW }
    const left = Math.min(...boxes.map((box) => box.x)) - PADDING
    const top = Math.min(...boxes.map((box) => box.y)) - PADDING
    const contentWidth = Math.max(...boxes.map((box) => box.x + box.width)) + PADDING - left
    const contentHeight = Math.max(...boxes.map((box) => box.y + box.height)) + PADDING - top
    const width = Math.max(contentWidth, MIN_VIEW.width)
    const height = Math.max(contentHeight, MIN_VIEW.height)
    return { x: left - (width - contentWidth) / 2, y: top - (height - contentHeight) / 2, width, height }
}

interface EpicMiniGraphProps {
    graph: MiniGraphDto
    /** Cor do épico (dado do usuário). */
    color: string
    className?: string
}

function EpicMiniGraphView({ graph, color, className }: EpicMiniGraphProps) {
    // Só a estrutura muda o layout; o estado das entregas troca apenas a cor.
    const signature = `${graph.nodes.map((node) => node.key).join("|")}#${graph.edges.map((edge) => `${edge.source}>${edge.target}`).join("|")}`
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const layout = useMemo(() => layoutGraph(graph.nodes.map((node) => ({ key: node.key, ...SIZES[node.kind] })), graph.edges), [signature])
    const view = useMemo(() => miniViewBox(layout), [layout])
    return (
        <svg viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} preserveAspectRatio="xMidYMid meet" className={cn("block w-full", MINI_GRAPH_HEIGHT_CLASS, className)} aria-hidden data-testid="epic-mini-graph">
            {graph.edges.map((edge) => {
                const from = layout.get(edge.source)
                const to = layout.get(edge.target)
                if (!from || !to) return null
                const [startX, startY, endX, endY] = [from.x + from.width, from.y + from.height / 2, to.x, to.y + to.height / 2]
                const bend = (endX - startX) / 2
                return <path key={`${edge.source}>${edge.target}`} d={`M${startX},${startY} C${startX + bend},${startY} ${endX - bend},${endY} ${endX},${endY}`} fill="none" strokeWidth={1.5} className="stroke-muted-foreground/40" />
            })}
            {graph.nodes.map((node) => {
                const box = layout.get(node.key)
                if (!box) return null
                return (
                    <rect
                        key={node.key}
                        data-kind={node.kind}
                        x={box.x}
                        y={box.y}
                        width={box.width}
                        height={box.height}
                        rx={4}
                        className={cn(node.kind !== "epic" && TONE_CLASSES[node.tone].fill, node.kind === "external" && "stroke-muted-foreground/60 opacity-60")}
                        strokeDasharray={node.kind === "external" ? "3 2" : undefined}
                        style={node.kind === "epic" ? { fill: color } : undefined}
                    />
                )
            })}
        </svg>
    )
}

export const EpicMiniGraph = memo(EpicMiniGraphView)
