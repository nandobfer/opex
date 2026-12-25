"use client"

import { memo, useState } from "react"
import { EdgeLabelRenderer, getBezierPath, type EdgeProps, type EdgeTypes } from "@xyflow/react"
import { motion } from "framer-motion"
import { CloudAlert, ShieldCheck, X } from "lucide-react"
import { PathTraveler } from "@/components/flow/path-traveler"
import { cn } from "@/lib/utils"
import { SYNC_STATE_LABELS } from "../../constants"
import type { GraphEdgeDto, GraphRelationType } from "../../graph/types"
import type { EpicFlowEdge } from "./flow-items"
import { edgeHighlight, useGraphUi, useInteraction } from "./graph-store"

/**
 * Ligação "quem vem antes → quem depende". Cor e espessura vão no `style`: a folha do React Flow pinta
 * `.react-flow__edge-path` e venceria classes e atributos.
 */

export type EdgeTone = "membership" | "exception" | "satisfied" | "pending" | "scope" | "proposal" | "origin"

const TYPE_TONES: Partial<Record<GraphRelationType, EdgeTone>> = { membership: "membership", analysis_scope: "scope", analysis_proposal: "proposal", analysis_origin: "origin" }

export const edgeTone = (edge: Pick<GraphEdgeDto, "type" | "satisfied" | "via">): EdgeTone => TYPE_TONES[edge.type] ?? (edge.via === "exception" ? "exception" : edge.satisfied ? "satisfied" : "pending")
/** Só dependência tem seta: as demais ligações não seguram ninguém. */
const DEPENDENCY_TONES: ReadonlySet<EdgeTone> = new Set(["exception", "satisfied", "pending"])

const STROKE: Record<EdgeTone, string> = {
    membership: "var(--color-border)",
    exception: "var(--color-primary)",
    satisfied: "var(--color-success)",
    pending: "var(--color-warning)",
    scope: "var(--color-muted-foreground)",
    proposal: "var(--color-info)",
    origin: "var(--color-info)",
}
const CRITICAL_STROKE = "var(--color-chart-3)"
/** O traço também distingue o tipo, não só a cor. */
const DASH: Record<EdgeTone, string | undefined> = { membership: "2 5", exception: "8 3 2 3", satisfied: undefined, pending: "7 4", scope: "1 5", proposal: "5 5", origin: undefined }

export const EDGE_TONE_LABELS: Record<EdgeTone, string> = { membership: "Faz parte do épico", exception: "Liberada com exceção", satisfied: "Pré-requisito entregue", pending: "Pré-requisito pendente", scope: "Entrega examinada na análise", proposal: "Proposta da análise", origin: "Tarefa que nasceu da análise" }

const arrowId = (id: string) => `epic-arrow-${id.replace(/[^\w-]/g, "_")}`

function EpicGraphEdgeView({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps<EpicFlowEdge>) {
    const { store, reducedMotion, removeEdge } = useGraphUi()
    const highlight = useInteraction(store, (current) => edgeHighlight(current, id))
    const editing = useInteraction(store, (current) => current.get().editing)
    // O desenho na entrada usa o próprio traço da linha; o tracejado só entra depois dele.
    const [drawn, setDrawn] = useState(reducedMotion)
    const satisfied = data?.edge.satisfied ?? false
    const [seen, setSeen] = useState(satisfied)
    const [pulse, setPulse] = useState(false)
    if (seen !== satisfied) {
        setSeen(satisfied)
        // Pré-requisito entregue: a luz corre até quem foi desbloqueado.
        setPulse(satisfied && !reducedMotion)
    }
    const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition })
    if (!data) return null
    const { edge, redundant, rank, editable, critical } = data
    const tone = edgeTone(edge)
    const related = highlight === "related"
    const opacity = highlight === "dimmed" ? 0.1 : related ? 1 : critical ? 1 : redundant ? 0.3 : 0.75
    const failed = edge.sync === "error" || edge.sync === "divergent"
    const removable = editing && editable
    const sync = failed ? `GitHub: ${edge.syncError ?? SYNC_STATE_LABELS[edge.sync]}` : null
    return (
        <>
            {DEPENDENCY_TONES.has(tone) && (
                <defs>
                    <marker id={arrowId(id)} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                        <path d="M 0 0 L 10 5 L 0 10 z" style={{ fill: critical ? CRITICAL_STROKE : STROKE[tone] }} />
                    </marker>
                </defs>
            )}
            <motion.path
                key={drawn ? "line" : "drawing"}
                d={path}
                fill="none"
                data-testid={`epic-edge-${id}`}
                data-tone={tone}
                data-redundant={redundant || undefined}
                data-highlight={highlight}
                data-critical={critical || undefined}
                className="react-flow__edge-path"
                style={{ stroke: critical ? CRITICAL_STROKE : STROKE[tone], strokeWidth: critical ? 3.5 : related ? 2.5 : redundant ? 1 : 1.5, ...(drawn ? { strokeDasharray: DASH[tone] } : {}) }}
                initial={drawn ? false : { opacity: 0, pathLength: 0 }}
                animate={drawn ? { opacity } : { opacity, pathLength: 1 }}
                transition={{ duration: reducedMotion ? 0 : drawn ? 0.2 : 0.3, delay: drawn || highlight !== "none" ? 0 : Math.min(rank + 1, 10) * 0.04 }}
                onAnimationComplete={() => setDrawn(true)}
                markerEnd={!DEPENDENCY_TONES.has(tone) || !drawn ? undefined : `url(#${arrowId(id)})`}
            />
            {pulse && <PathTraveler path={path} durationMs={700} radius={4} testId={`epic-edge-pulse-${id}`} onDone={() => setPulse(false)} />}
            {(removable || failed || edge.exception) && (
                <EdgeLabelRenderer>
                    <span className={cn("nodrag nopan pointer-events-auto absolute flex items-center gap-0.5 rounded-full border bg-card p-0.5", highlight === "dimmed" && "opacity-20")} style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}>
                        {edge.exception && (
                            <span title={`Liberada com exceção: ${edge.exception.reason}`} className="p-0.5 text-primary">
                                <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                                <span className="sr-only">Liberada com exceção: {edge.exception.reason}</span>
                            </span>
                        )}
                        {sync && (
                            <span title={sync} className="p-0.5 text-destructive">
                                <CloudAlert className="h-3.5 w-3.5" aria-hidden />
                                <span className="sr-only">{sync}</span>
                            </span>
                        )}
                        {removable && (
                            <button type="button" onClick={() => removeEdge(id)} aria-label="Remover dependência" title="Remover dependência" className="rounded-full p-0.5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                <X className="h-3.5 w-3.5" aria-hidden />
                            </button>
                        )}
                    </span>
                </EdgeLabelRenderer>
            )}
        </>
    )
}

export const EPIC_EDGE_TYPES = { relation: memo(EpicGraphEdgeView) } as EdgeTypes
