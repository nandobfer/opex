"use client"

import { useCallback, useEffect, useMemo, useRef, type KeyboardEvent } from "react"
import { Background, ConnectionMode, MiniMap, ReactFlow, useReactFlow, ViewportPortal, type Connection } from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import { FLOW_BACKGROUND_PROPS, FLOW_SURFACE_CLASS, FLOW_THEME_STYLE } from "@/components/flow/flow-theme"
import { readPersistentState, writePersistentState } from "@/hooks/usePersistentState"
import { cn } from "@/lib/utils"
import { nodeStateOf } from "../../graph/delivery-state"
import { walk, type WalkDirection } from "../../graph/focus"
import type { GraphLayout } from "../../graph/layout"
import type { GraphEdgeDto, GraphNodeDto } from "../../graph/types"
import { cameraShows, epicGraphCameraKey, epicGraphCameraSchema, FIT_PADDING, fitZoom, LEGIBLE_ZOOM, workFront, zoomLevelOf } from "../../graph/view-state"
import type { EpicWave } from "../../graph/waves"
import { useFlowNodes } from "../../hooks/useFlowNodes"
import { EPIC_EDGE_TYPES } from "./EpicGraphEdge"
import { EPIC_NODE_TYPES } from "./EpicGraphNodes"
import { isDiagnosticNode, type AnalysisFlowNode, type EpicFlowNode, type FlowItems, type ProposalFlowNode } from "./flow-items"
import { useGraphUi } from "./graph-store"
import { analysisVisual, HEALTH_VISUAL } from "./health-tones"
import { TONE_CLASSES } from "./tones"

const ARROWS: Record<string, WalkDirection> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" }

/** Foca o cartão pelo identificador (as chaves têm `/` e `#`, então nada de seletor montado). */
export function focusNodeButton(root: ParentNode | null, key: string): void {
    const button = [...(root?.querySelectorAll<HTMLElement>("[data-graph-node]") ?? [])].find((element) => element.dataset.graphNode === key)
    button?.focus({ preventScroll: true, focusVisible: true } as FocusOptions)
}

interface EpicGraphCanvasProps {
    epicId: string
    items: FlowItems
    layout: GraphLayout
    nodes: readonly GraphNodeDto[]
    edges: readonly GraphEdgeDto[]
    minimap: boolean
    /** Títulos das colunas na visualização em ondas. */
    waves: readonly EpicWave[] | null
    /** Nó que veio na URL: a primeira abertura começa nele. */
    initialKey: string | null
    onReady: () => void
    onSelect: (key: string | null) => void
    onConnect: (source: string, target: string) => void
    canConnect: (source: string, target: string) => boolean
}

function WaveTitles({ waves, layout }: { waves: readonly EpicWave[]; layout: GraphLayout }) {
    return (
        <ViewportPortal>
            {waves.map((wave) => {
                const box = wave.keys.map((key) => layout.get(key)).find((item) => item !== undefined)
                if (!box) return null
                return (
                    <h3 key={wave.number} className="pointer-events-none absolute left-0 top-0 whitespace-nowrap text-lg font-semibold" style={{ transform: `translate(${box.x}px, 16px)` }}>
                        Onda {wave.number} <span className="text-sm font-normal text-muted-foreground">{wave.keys.length === 1 ? "1 entrega" : `${wave.keys.length} entregas`}</span>
                    </h3>
                )
            })}
        </ViewportPortal>
    )
}

export function EpicGraphCanvas({ epicId, items, layout, nodes, edges, minimap, waves, initialKey, onReady, onSelect, onConnect, canConnect }: EpicGraphCanvasProps) {
    const { store, reducedMotion, openMenu, health } = useGraphUi()
    const flow = useReactFlow()
    const frame = useRef<HTMLDivElement>(null)
    const { nodes: flowNodes, onNodesChange } = useFlowNodes<EpicFlowNode>(items.nodes, !reducedMotion)
    const byKey = useMemo(() => new Map(nodes.map((node) => [node.key, node])), [nodes])

    useEffect(() => store.setEdges(edges), [store, edges])
    useEffect(() => {
        const { cursor } = store.get()
        // Sempre há um cartão alcançável pelo Tab.
        if (!cursor || !layout.has(cursor)) store.set({ cursor: nodes[0]?.key ?? null })
    }, [store, layout, nodes])

    const openCamera = () => {
        const area = frame.current?.getBoundingClientRect() ?? { width: 0, height: 0 }
        const linked = initialKey && layout.has(initialKey) ? [initialKey] : null
        const saved = readPersistentState(epicGraphCameraKey(epicId), epicGraphCameraSchema, null)
        // De volta ao épico: a mesma câmera, desde que ela ainda mostre o que foi pedido.
        if (saved && cameraShows(saved, linked ? [layout.get(linked[0]!)!] : [...layout.values()], area)) {
            void flow.setViewport(saved)
            store.set({ level: zoomLevelOf(saved.zoom) })
            return onReady()
        }
        const front = linked ?? (fitZoom(layout, area) < LEGIBLE_ZOOM ? workFront(nodes).filter((key) => layout.has(key)) : null)
        void flow.fitView(front ? { nodes: front.map((id) => ({ id })), padding: FIT_PADDING, minZoom: 0.6, maxZoom: 1 } : { padding: FIT_PADDING, maxZoom: 1 })
        store.set({ level: zoomLevelOf(flow.getZoom()) })
        onReady()
    }

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const key = (event.target as HTMLElement).dataset?.graphNode
        if (!key) return
        const direction = ARROWS[event.key]
        if (direction) {
            event.preventDefault()
            const next = walk(edges, [...layout.values()], key, direction)
            const box = next ? layout.get(next) : null
            if (!next || !box) return
            focusNodeButton(frame.current, next)
            void flow.setCenter(box.x + box.width / 2, box.y + box.height / 2, { zoom: Math.max(flow.getZoom(), LEGIBLE_ZOOM), duration: reducedMotion ? 0 : 200 })
        } else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
            event.preventDefault()
            if (!byKey.has(key)) return
            const box = (event.target as HTMLElement).getBoundingClientRect()
            openMenu(key, { x: box.left + 24, y: box.top + 24 })
        } else if (event.key === "Escape" && store.get().selected) {
            // O Esc fecha a seleção antes de restaurar o quadro maximizado.
            event.preventDefault()
            onSelect(null)
        }
    }

    const isValidConnection = useCallback((connection: { source: string | null; target: string | null }) => Boolean(connection.source && connection.target && canConnect(connection.source, connection.target)), [canConnect])

    return (
        <div ref={frame} className="absolute inset-0" onKeyDown={onKeyDown} data-testid="epic-graph-canvas">
            <ReactFlow
                nodes={flowNodes}
                edges={items.edges}
                nodeTypes={EPIC_NODE_TYPES}
                edgeTypes={EPIC_EDGE_TYPES}
                onNodesChange={onNodesChange}
                onInit={openCamera}
                onMove={(_event, viewport) => store.set({ level: zoomLevelOf(viewport.zoom) })}
                onMoveEnd={(_event, { x, y, zoom }) => writePersistentState(epicGraphCameraKey(epicId), { x, y, zoom })}
                onNodeClick={(_event, node) => (byKey.has(node.id) || isDiagnosticNode(node)) && onSelect(node.id)}
                onNodeMouseEnter={(_event, node) => store.set({ hovered: node.id })}
                onNodeMouseLeave={() => store.set({ hovered: null })}
                onNodeContextMenu={(event, node) => {
                    if (!byKey.has(node.id)) return
                    event.preventDefault()
                    openMenu(node.id, { x: event.clientX, y: event.clientY })
                }}
                onPaneClick={() => onSelect(null)}
                onConnect={(connection: Connection) => onConnect(connection.source, connection.target)}
                isValidConnection={isValidConnection}
                connectionMode={ConnectionMode.Strict}
                nodesDraggable={false}
                minZoom={0.08}
                maxZoom={1.75}
                nodesFocusable={false}
                edgesFocusable={false}
                elementsSelectable={false}
                deleteKeyCode={null}
                disableKeyboardA11y
                className={cn(FLOW_SURFACE_CLASS, "h-full w-full")}
                style={FLOW_THEME_STYLE}
                aria-label="Grafo do épico"
            >
                <Background {...FLOW_BACKGROUND_PROPS} />
                {waves && <WaveTitles waves={waves} layout={layout} />}
                {minimap && (
                    <MiniMap
                        pannable
                        zoomable
                        ariaLabel="Minimapa do épico"
                        className="!bottom-2 !left-2 !right-auto !m-0 hidden overflow-hidden rounded-md border md:block"
                        nodeClassName={(node) => {
                            const own = byKey.get(node.id)
                            if (node.type === "analysis") return TONE_CLASSES[analysisVisual((node as AnalysisFlowNode).data.analysis.status).tone].fill
                            if (node.type === "proposal") return TONE_CLASSES[(node as ProposalFlowNode).data.proposal.status === "converting" ? "running" : "available"].fill
                            if (health && own?.kind === "delivery") return TONE_CLASSES[HEALTH_VISUAL[health.byKey.get(own.key)?.state ?? "not_evaluated"].tone].fill
                            return own ? TONE_CLASSES[own.kind === "epic" ? "running" : nodeStateOf(own).tone].fill : TONE_CLASSES.done.fill
                        }}
                        nodeBorderRadius={8}
                    />
                )}
            </ReactFlow>
        </div>
    )
}
