"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { ReactFlowProvider } from "@xyflow/react"
import { Link2, Plus, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { OptionTabs } from "@/components/ui/option-tabs"
import { PortalContainerProvider } from "@/components/ui/portal-container"
import { useFillViewportHeight } from "@/hooks/useFillViewportHeight"
import { fullscreenSupported, useFullscreen } from "@/hooks/useFullscreen"
import { useMaximizedFrame } from "@/hooks/useMaximizedFrame"
import { useIsMobile } from "@/hooks/useMediaQuery"
import { usePersistentState } from "@/hooks/usePersistentState"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { ATTENTION_TABS, type AttentionItem } from "../../execution/attention"
import { startableIds } from "../../execution/status"
import { contextActions, type ActionContext } from "../../graph/actions"
import { collapseFinished, collapsibleKeys } from "../../graph/collapse"
import { connectionProblem, disconnectOperation } from "../../graph/draft"
import { focusOf } from "../../graph/focus"
import type { Point } from "../../graph/layout"
import type { EpicPanelTab } from "../../graph/node-kinds"
import { planEpic } from "../../graph/planning"
import { isEditableLink } from "../../graph/relations"
import type { EpicGraphDto, GraphNodeDto } from "../../graph/types"
import { DEFAULT_GRAPH_VIEW, epicGraphViewKey, epicGraphViewSchema, runningKeys, type EpicGraphView } from "../../graph/view-state"
import { wavesOf } from "../../graph/waves"
import { useEpicAttention } from "../../hooks/useEpicAttention"
import { useEpicExecution } from "../../hooks/useEpicExecution"
import { useEpicPicking } from "../../hooks/useEpicPicking"
import { useEpicStructureDraft } from "../../hooks/useEpicStructureDraft"
import { useGraphActions, type GraphDialog } from "../../hooks/useGraphActions"
import { useGraphCamera } from "../../hooks/useGraphCamera"
import { useGraphSelection } from "../../hooks/useGraphSelection"
import { useEpicMutations } from "../../hooks/useEpics"
import { taskKey } from "../../keys"
import { EpicExecutionBar } from "../execution/EpicExecutionBar"
import { EpicPickBar } from "../execution/EpicPickBar"
import { NextDeliveriesDrawer, NextDeliveriesPanel } from "../execution/NextDeliveries"
import { EpicEditBar } from "./edit/EpicEditBar"
import { EpicGraphCanvas, focusNodeButton } from "./EpicGraphCanvas"
import { EpicGraphDialogs } from "./EpicGraphDialogs"
import { EpicGraphHeader } from "./EpicGraphHeader"
import { EpicGraphList } from "./EpicGraphList"
import { EpicGraphMenu } from "./EpicGraphMenu"
import { EpicGraphToolbar } from "./EpicGraphToolbar"
import { GRAPH_FRAME_CLASS, GRAPH_MIN_HEIGHT } from "./graph-layout-classes"
import { createSceneBuilder } from "./graph-scene"
import { createGraphStore, GraphUiContext, type GraphUi } from "./graph-store"
import { EpicGraphDrawer, EpicGraphPanel } from "./panel/EpicGraphPanel"

type MobileView = "graph" | "list"
const MOBILE_VIEWS = [
    { value: "graph" as MobileView, label: "Grafo" },
    { value: "list" as MobileView, label: "Lista" },
]

interface EpicGraphScreenProps {
    graph: EpicGraphDto
    /** Amostra: sem ações, edição nem leitura do servidor. */
    readOnly?: boolean
    /** Medição: canvas pronto para uso e cada recálculo do layout. */
    onReady?: (size: GraphSize) => void
    onRelayout?: (durationMs: number, size: GraphSize) => void
}

export interface GraphSize {
    nodes: number
    edges: number
}

export function EpicGraphScreen(props: EpicGraphScreenProps) {
    return (
        <ReactFlowProvider>
            <GraphContent {...props} />
        </ReactFlowProvider>
    )
}

function GraphContent({ graph, readOnly = false, onReady, onRelayout }: EpicGraphScreenProps) {
    const { epic } = graph
    const rootKey = taskKey(epic.id)
    const reducedMotion = useReducedMotion() ?? false
    const isMobile = useIsMobile()
    const [mobileView, setMobileView] = useState<MobileView>("graph")
    const listing = isMobile && mobileView === "list"

    const { value: savedView, setValue: setView } = usePersistentState<EpicGraphView>(epicGraphViewKey(epic.id), epicGraphViewSchema, DEFAULT_GRAPH_VIEW)
    const draft = useEpicStructureDraft(graph)
    const drafting = !readOnly && draft.phase !== "off"
    const shown = useMemo(() => (drafting && draft.result ? { epic, nodes: draft.result.nodes, edges: draft.result.edges } : graph), [drafting, draft.result, epic, graph])
    const { nodes, edges } = shown
    const { selected, tab, select, setTab } = useGraphSelection(nodes)
    const [initialKey] = useState(() => selected?.key ?? null)
    // O link para uma entrega recolhida abre com o grupo aberto, sem mudar a preferência guardada.
    const [revealed, setRevealed] = useState(() => savedView.collapseDone && initialKey !== null && !collapseFinished(nodes, edges, rootKey).nodes.some((node) => node.key === initialKey))
    const view = useMemo(() => (revealed ? { ...savedView, collapseDone: false } : savedView), [savedView, revealed])
    const onView = useCallback(
        (change: Partial<EpicGraphView>) => {
            if (change.collapseDone !== undefined) setRevealed(false)
            setView((current) => ({ ...current, ...change }))
        },
        [setView],
    )
    const [buildScene] = useState(createSceneBuilder)
    const planning = useMemo(() => planEpic(nodes, edges), [nodes, edges])
    const waves = useMemo(() => wavesOf(nodes, edges), [nodes, edges])
    const byWave = view.arrangement === "waves"
    const critical = view.criticalPath ? planning.criticalPath.keys : null
    const scene = useMemo(
        () => buildScene({ nodes, edges, epic, rootKey, collapseDone: view.collapseDone && !drafting, waveOf: byWave ? waves.waveOf : null, critical }),
        [buildScene, nodes, edges, epic, rootKey, view.collapseDone, drafting, byWave, waves, critical],
    )
    const collapsible = useMemo(() => collapsibleKeys(nodes, edges).size, [nodes, edges])
    const running = useMemo(() => runningKeys(nodes), [nodes])
    const size = { nodes: scene.nodes.length, edges: scene.edges.length }
    const measured = useRef(0)
    useEffect(() => {
        if (measured.current === scene.run.count) return
        measured.current = scene.run.count
        onRelayout?.(scene.run.durationMs, { nodes: scene.nodes.length, edges: scene.edges.length })
    }, [scene, onRelayout])
    const camera = useGraphCamera(scene.layout, reducedMotion, !listing)

    // Trocar a organização muda todas as posições: enquadra o grafo no desenho novo.
    const { showAll } = camera
    const arranged = useRef(view.arrangement)
    useEffect(() => {
        if (arranged.current === view.arrangement) return
        arranged.current = view.arrangement
        if (!listing) showAll()
    }, [view.arrangement, listing, showAll])

    const [store] = useState(() => createGraphStore({ selected: initialKey }))
    useEffect(() => store.set({ selected: selected?.key ?? null, mode: view.focusMode, editing: draft.editing && !readOnly }), [store, selected, view.focusMode, draft.editing, readOnly])

    const executionQuery = useEpicExecution(epic.id, !readOnly)
    const execution = executionQuery.data
    const attention = useEpicAttention(graph, execution?.tasks, selected?.key ?? null)
    const startable = useMemo(() => execution && startableIds(execution, graph.nodes), [execution, graph.nodes])
    const { picking, taskIds: pickedIds, start: startPicking, stop: stopPicking, toggle: togglePick, toggleAll: toggleAllPicks } = useEpicPicking(nodes, startable)
    const [nextOpen, setNextOpen] = useState(false)
    useEffect(() => store.set({ picking }), [store, picking])

    const [frame, setFrame] = useState<HTMLElement | null>(null)
    const frameRef = useMemo(() => ({ current: frame }), [frame])
    const { ref: areaRef, height } = useFillViewportHeight<HTMLDivElement>(GRAPH_MIN_HEIGHT)
    const [maximized, setMaximized] = useState(false)
    useMaximizedFrame(frameRef, maximized)
    const fullscreen = useFullscreen(frame)
    useEffect(() => {
        if (!maximized) return
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape" && !event.defaultPrevented) setMaximized(false)
        }
        window.addEventListener("keydown", onKeyDown)
        return () => window.removeEventListener("keydown", onKeyDown)
    }, [maximized])

    // O toast é desenhado fora do quadro e não aparece na tela cheia do navegador.
    const [notice, setNotice] = useState<string | null>(null)
    const onFailure = (message: string) => fullscreen.native && setNotice(message)

    const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null)
    const [dialog, setDialog] = useState<GraphDialog | null>(null)
    const epicActive = epic.status === "active"
    const epicComplete = epic.progress.complete
    const mode = readOnly ? "sample" : draft.phase === "off" ? "live" : draft.editing ? "editing" : "locked"
    const context = useMemo<ActionContext>(() => ({ epicActive, epicComplete, mode }), [epicActive, epicComplete, mode])
    const { sync } = useEpicMutations(epic.id)

    const show = (keys: readonly string[]) => {
        setMobileView("graph")
        // Quem estava recolhido volta à tela; a câmera espera o layout novo.
        if (view.collapseDone && keys.some((key) => !scene.layout.has(key))) onView({ collapseDone: false })
        camera.show(keys)
    }
    const goTo = (node: GraphNodeDto, tab?: EpicPanelTab) => {
        select(node, tab)
        if (!listing) show([node.key])
    }
    const navigate = (key: string) => {
        const node = nodes.find((item) => item.key === key)
        if (node) goTo(node)
    }
    /** A pendência abre na aba em que se resolve, e não na última usada. */
    const goToAttention = (item: AttentionItem) => {
        const node = nodes.find((entry) => entry.key === item.key)
        if (node) goTo(node, ATTENTION_TABS[item.kind])
    }
    const isPicking = picking !== null
    const selectKey = useCallback(
        (key: string | null) => {
            if (isPicking) return key ? togglePick(key) : undefined
            select(key ? (nodes.find((node) => node.key === key) ?? null) : null)
        },
        [nodes, select, isPicking, togglePick],
    )
    const beginPicking = () => {
        select(null)
        setNextOpen(false)
        startPicking()
    }
    const closePanel = () => {
        const key = selected?.key
        select(null)
        if (key) focusNodeButton(frame, key)
    }
    const runAction = useGraphActions({
        nodes,
        select,
        openDialog: setDialog,
        focusChain: (node) => {
            onView({ focusMode: "chain" })
            select(node)
            show([node.key, ...focusOf(edges, node.key, "chain").nodes])
        },
        syncEpic: () => {
            if (sync.isPending) return
            sync.mutate(undefined, {
                onSuccess: (detail) => detail.checkError && onFailure(`Não foi possível comparar com o GitHub: ${detail.checkError}`),
                onError: (error) => onFailure(apiErrorMessage(error, "Não foi possível sincronizar")),
            })
        },
    })
    const openMenu = useCallback(
        (key: string, point: Point) => {
            const box = frame?.getBoundingClientRect()
            setMenu({ key, x: point.x - (box?.left ?? 0), y: point.y - (box?.top ?? 0) })
        },
        [frame],
    )
    const { push } = draft
    const removeEdge = useCallback(
        (id: string) => {
            const edge = edges.find((item) => item.id === id)
            if (edge && isEditableLink(edge.type, nodes.find((node) => node.key === edge.target))) push(disconnectOperation(edge))
        },
        [edges, nodes, push],
    )
    const expandDone = useCallback(() => onView({ collapseDone: false }), [onView])
    const ui = useMemo<GraphUi>(() => ({ store, reducedMotion, readOnly, context, runAction, openMenu, expandDone, removeEdge }), [store, reducedMotion, readOnly, context, runAction, openMenu, expandDone, removeEdge])

    const connect = (sourceKey: string, targetKey: string) => {
        const problem = connectionProblem(shown, sourceKey, targetKey)
        if (problem) {
            toast.error(problem)
            return onFailure(problem)
        }
        const [source, target] = [sourceKey, targetKey].map((key) => nodes.find((node) => node.key === key))
        if (source && target) setDialog({ type: "connect", source, target })
    }

    const menuNode = menu && nodes.find((node) => node.key === menu.key)
    const Panel = isMobile ? EpicGraphDrawer : EpicGraphPanel
    const NextPanel = isMobile ? NextDeliveriesDrawer : NextDeliveriesPanel
    const selectedExecution = (selected?.task && execution?.tasks.find((task) => task.taskId === selected.task?.id)) || null
    const empty = !nodes.some((node) => node.kind === "delivery")

    return (
        <GraphUiContext.Provider value={ui}>
            <div className="space-y-3">
                <EpicGraphHeader graph={graph} readOnly={readOnly} />
                <div ref={areaRef} style={{ height: height ?? "60dvh", minHeight: GRAPH_MIN_HEIGHT }}>
                    <section ref={setFrame} aria-label={`Grafo de ${epic.code}`} className={cn(GRAPH_FRAME_CLASS, "h-full")}>
                        <PortalContainerProvider container={fullscreen.native ? frame : null}>
                            {!readOnly && (
                                <EpicExecutionBar
                                    execution={execution}
                                    failed={executionQuery.isError}
                                    onRetry={() => void executionQuery.refetch()}
                                    nodes={graph.nodes}
                                    attention={attention}
                                    busy={drafting || isPicking}
                                    panelOpen={nextOpen}
                                    onPanel={() => {
                                        if (selected) select(null)
                                        setNextOpen(selected ? true : !nextOpen)
                                    }}
                                    onAttention={(item) => {
                                        stopPicking()
                                        goToAttention(item)
                                    }}
                                    onDialog={setDialog}
                                    onPick={beginPicking}
                                />
                            )}
                            <EpicGraphToolbar
                                nodes={nodes}
                                view={view}
                                onView={onView}
                                running={running.length}
                                collapsible={collapsible}
                                maximized={maximized}
                                fullscreen={fullscreenSupported(frame) ? fullscreen.active : null}
                                editing={drafting}
                                editBlock={readOnly ? false : context.epicActive ? null : "Retome o desenvolvimento para editar a estrutura"}
                                onPick={goTo}
                                onFit={camera.showAll}
                                onRunning={() => show(running)}
                                onMaximize={() => setMaximized((value) => !value)}
                                onFullscreen={fullscreen.toggle}
                                onEdit={draft.start}
                            />
                            {isMobile && (
                                <div className="shrink-0 border-b bg-card px-2 py-1.5">
                                    <OptionTabs<MobileView> aria-label="Visualização do épico" size="sm" options={MOBILE_VIEWS} value={mobileView} onChange={setMobileView} />
                                </div>
                            )}
                            <div className="relative min-h-0 flex-1 overflow-hidden">
                                {listing ? (
                                    <EpicGraphList nodes={scene.nodes} layout={scene.layout} waves={byWave} critical={critical} onSelect={selectKey} />
                                ) : (
                                    <EpicGraphCanvas epicId={epic.id} items={scene.items} layout={scene.layout} nodes={scene.nodes} edges={scene.edges} minimap={view.minimap} waves={byWave ? waves.waves : null} initialKey={initialKey} onReady={() => (camera.onCanvasReady(), onReady?.(size))} onSelect={selectKey} onConnect={connect} canConnect={(source, target) => source !== target} />
                                )}
                                {empty && !listing && (
                                    <div className="absolute inset-x-0 bottom-6 flex flex-col items-center gap-2 px-4 text-center">
                                        <p className="text-sm text-muted-foreground">Este épico ainda não tem tarefas.</p>
                                        {!readOnly && context.epicActive && (
                                            <div className="flex flex-wrap justify-center gap-2">
                                                <Button type="button" size="sm" onClick={() => setDialog({ type: "create", after: null })}>
                                                    <Plus aria-hidden /> Criar tarefa
                                                </Button>
                                                <Button type="button" size="sm" variant="outline" onClick={() => setDialog({ type: "link" })}>
                                                    <Link2 aria-hidden /> Vincular existente
                                                </Button>
                                            </div>
                                        )}
                                    </div>
                                )}
                                <AnimatePresence>
                                    {notice && fullscreen.native && (
                                        <motion.div role="alert" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} className="absolute bottom-3 left-1/2 z-20 flex max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-md border border-destructive/40 bg-card px-3 py-2 text-sm text-destructive shadow-lg">
                                            {notice}
                                            <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label="Fechar aviso" onClick={() => setNotice(null)}>
                                                <X className="h-4 w-4" aria-hidden />
                                            </Button>
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                                <AnimatePresence>
                                    {selected && (
                                        <Panel
                                            key="panel"
                                            node={selected}
                                            epic={epic}
                                            nodes={nodes}
                                            edges={edges}
                                            actions={contextActions(selected, context)}
                                            tab={tab}
                                            editing={draft.editing && !readOnly}
                                            readOnly={readOnly}
                                            execution={selectedExecution}
                                            attention={readOnly ? null : (attention.items.find((item) => item.key === selected.key) ?? null)}
                                            onTab={setTab}
                                            onAction={runAction}
                                            onMenu={openMenu}
                                            onNavigate={navigate}
                                            onRemoveEdge={removeEdge}
                                            onClose={closePanel}
                                        />
                                    )}
                                    {nextOpen && !selected && (
                                        <NextPanel
                                            key="next"
                                            nodes={nodes}
                                            execution={execution}
                                            planning={planning}
                                            waves={waves}
                                            attention={attention.items}
                                            criticalShown={view.criticalPath}
                                            onCritical={() => onView({ criticalPath: !view.criticalPath })}
                                            onNavigate={navigate}
                                            onAttention={goToAttention}
                                            onClose={() => setNextOpen(false)}
                                        />
                                    )}
                                </AnimatePresence>
                            </div>
                            <AnimatePresence>{picking && <EpicPickBar key="pick" chosen={picking.chosen.size} allowed={picking.allowed.size} onAll={toggleAllPicks} onStart={() => setDialog({ type: "start-tasks", taskIds: pickedIds })} onCancel={stopPicking} />}</AnimatePresence>
                            {drafting && <EpicEditBar draft={draft} onCreate={() => setDialog({ type: "create", after: null })} onLink={() => setDialog({ type: "link" })} onDiscard={() => (draft.count ? setDialog({ type: "discard" }) : draft.discard())} onReview={() => setDialog({ type: "review" })} />}
                            <EpicGraphMenu
                                target={menu && menuNode ? { node: menuNode, x: menu.x, y: menu.y } : null}
                                actions={menuNode ? contextActions(menuNode, context) : []}
                                onAction={runAction}
                                onClose={() => setMenu(null)}
                                onRestoreFocus={(key) => focusNodeButton(frame, key)}
                            />
                            <EpicGraphDialogs dialog={dialog} graph={shown} draft={draft} execution={execution} onStarted={stopPicking} onClose={() => setDialog(null)} onFailure={onFailure} />
                        </PortalContainerProvider>
                    </section>
                </div>
            </div>
        </GraphUiContext.Provider>
    )
}
