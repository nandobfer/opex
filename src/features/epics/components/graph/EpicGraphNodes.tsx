"use client"

import { memo, type CSSProperties, type MouseEvent, type ReactNode } from "react"
import { Handle, Position, type NodeProps, type NodeTypes } from "@xyflow/react"
import { motion } from "framer-motion"
import { CheckCheck, CloudAlert, ExternalLink, GitPullRequest, MoreHorizontal, TriangleAlert } from "lucide-react"
import { ColumnIconView } from "@/features/tasks/components/column-icons"
import { TaskPriorityIcon } from "@/features/tasks/components/TaskBadges"
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS, type TaskPriority } from "@/features/tasks/constants"
import { cn } from "@/lib/utils"
import { SYNC_STATE_LABELS } from "../../constants"
import { primaryAction } from "../../graph/actions"
import { nodeStateOf, type DeliveryState } from "../../graph/delivery-state"
import { NODE_KINDS } from "../../graph/node-kinds"
import type { GraphNodeDto } from "../../graph/types"
import { EpicProgressBar } from "../EpicProgressBar"
import { nodeHighlight, useGraphUi, useInteraction, type NodeHighlight } from "./graph-store"
import type { CardNode, CollapsedNode } from "./flow-items"
import { STATE_ICONS, TONE_CLASSES } from "./tones"

/** Cartões do canvas. Tamanho fixo em todos os níveis de zoom; o que muda é o conteúdo. */

const enterDelay = (rank: number) => Math.min(rank, 10) * 0.04
const HANDLE_CLASS = "!h-2.5 !w-2.5 !border-2 !border-background !bg-muted-foreground"

/** Impede que o clique num controle selecione o cartão. */
const only = (run: (event: MouseEvent<HTMLButtonElement>) => void) => (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    run(event)
}

interface ShellProps {
    id: string
    rank: number
    label: string
    className?: string
    style?: CSSProperties
    /** Aceita ligações na edição visual. */
    connectable: { source: boolean; target: boolean }
    children: ReactNode
}

function NodeShell({ id, rank, label, className, style, connectable, children }: ShellProps) {
    const { store, reducedMotion } = useGraphUi()
    const highlight = useInteraction<NodeHighlight>(store, (current) => nodeHighlight(current, id))
    const editing = useInteraction(store, (current) => current.get().editing)
    const selected = useInteraction(store, (current) => current.get().selected === id)
    const tabStop = useInteraction(store, (current) => (current.get().cursor ?? "") === id)
    return (
        <motion.div
            initial={reducedMotion ? false : { opacity: 0, scale: 0.96 }}
            animate={{ opacity: highlight === "dimmed" ? 0.28 : 1, scale: 1 }}
            transition={{ duration: reducedMotion ? 0 : 0.2, delay: highlight === "none" && !reducedMotion ? enterDelay(rank) : 0 }}
            data-highlight={highlight}
            className={cn("group/node relative h-full w-full overflow-visible rounded-lg border bg-card text-card-foreground shadow-sm transition-shadow", (selected || highlight === "self") && "shadow-md ring-2 ring-primary", className)}
            style={style}
        >
            <Handle type="target" position={Position.Left} isConnectable={editing && connectable.target} className={cn(HANDLE_CLASS, !(editing && connectable.target) && "!opacity-0")} />
            {/* Cobre o cartão: o clique sobe até o canvas, que seleciona. */}
            <button
                type="button"
                data-graph-node={id}
                tabIndex={tabStop ? 0 : -1}
                aria-label={label}
                aria-pressed={selected}
                aria-keyshortcuts="Shift+F10"
                onFocus={(event) => store.set({ cursor: id, ...(event.currentTarget.matches(":focus-visible") ? { hovered: id } : {}) })}
                onBlur={() => store.set({ hovered: null })}
                className="absolute inset-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            />
            {children}
            <Handle type="source" position={Position.Right} isConnectable={editing && connectable.source} className={cn(HANDLE_CLASS, !(editing && connectable.source) && "!opacity-0")} />
        </motion.div>
    )
}

export function StateLabel({ state, className }: { state: DeliveryState; className?: string }) {
    const Icon = STATE_ICONS[state.id]
    return (
        <span className={cn("flex min-w-0 items-center gap-1.5 text-xs font-medium", TONE_CLASSES[state.tone].text, className)} title={state.label}>
            <Icon className={cn("h-3.5 w-3.5 shrink-0", state.id === "working" && "motion-safe:animate-spin")} aria-hidden />
            <span className="truncate">{state.label}</span>
        </span>
    )
}

function MenuButton({ node }: { node: GraphNodeDto }) {
    const { openMenu } = useGraphUi()
    return (
        <button
            type="button"
            tabIndex={-1}
            aria-label={`Ações de ${node.label}`}
            aria-haspopup="menu"
            onClick={only((event) => {
                const box = event.currentTarget.getBoundingClientRect()
                openMenu(node.key, { x: box.left, y: box.bottom })
            })}
            className="nodrag nopan relative z-10 -mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        >
            <MoreHorizontal className="h-4 w-4" aria-hidden />
        </button>
    )
}

const SYNC_WARNINGS = new Set(["error", "divergent"])
const isPriority = (value: string | null): value is TaskPriority => TASK_PRIORITIES.includes(value as TaskPriority)

function Flags({ node, warning }: { node: GraphNodeDto; warning: string | null }) {
    const sync = SYNC_WARNINGS.has(node.sync) ? `GitHub: ${node.syncError ?? SYNC_STATE_LABELS[node.sync]}` : null
    return (
        <>
            {warning && (
                <span title={warning} className="relative z-10 text-warning">
                    <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
                    <span className="sr-only">{warning}</span>
                </span>
            )}
            {sync && (
                <span title={sync} className="relative z-10 text-destructive">
                    <CloudAlert className="h-3.5 w-3.5" aria-hidden />
                    <span className="sr-only">{sync}</span>
                </span>
            )}
        </>
    )
}

/** Longe: só o código e o ícone do estado, grandes o bastante para o zoom afastado. */
function FarContent({ node, state }: { node: GraphNodeDto; state: DeliveryState }) {
    const Icon = STATE_ICONS[state.id]
    return (
        <div className={cn("pointer-events-none flex h-full items-center justify-center gap-3 rounded-lg px-3", TONE_CLASSES[state.tone].badge)}>
            <Icon className="h-10 w-10 shrink-0" aria-hidden />
            <span className={cn("truncate font-mono font-bold text-foreground", node.kind === "external" ? "text-2xl" : "text-4xl")}>{node.label}</span>
        </div>
    )
}

function DeliveryNodeView({ id, data }: NodeProps<CardNode>) {
    const { store, runAction, readOnly } = useGraphUi()
    const level = useInteraction(store, (current) => current.get().level)
    const editing = useInteraction(store, (current) => current.get().editing)
    const { node, rank } = data
    const state = nodeStateOf(node)
    const action = primaryAction(node)
    const pr = node.workbench?.pr ?? node.pr
    return (
        <NodeShell id={id} rank={rank} label={`${node.label}: ${node.title}. ${state.label}${state.warning ? `. ${state.warning}` : ""}`} className={TONE_CLASSES[state.tone].border} connectable={{ source: true, target: true }}>
            {level === "far" ? (
                <FarContent node={node} state={state} />
            ) : (
                <div className="pointer-events-none flex h-full flex-col justify-between p-2.5">
                    <div className="flex h-6 items-center gap-1.5 [&_button]:pointer-events-auto [&_span[title]]:pointer-events-auto">
                        <span className={cn("truncate font-mono font-semibold text-primary", level === "medium" ? "text-lg" : "text-xs")}>{node.label}</span>
                        {isPriority(node.priority) && (
                            <span title={`Prioridade ${TASK_PRIORITY_LABELS[node.priority].toLowerCase()}`} className="relative z-10 shrink-0">
                                <TaskPriorityIcon priority={node.priority} />
                            </span>
                        )}
                        <span className="ml-auto flex shrink-0 items-center gap-1">
                            <Flags node={node} warning={state.warning} />
                            <MenuButton node={node} />
                        </span>
                    </div>
                    <p className={cn("font-medium", level === "medium" ? "line-clamp-3 text-lg leading-6" : "line-clamp-2 min-h-9 text-[13px] leading-[18px]")} title={node.title}>
                        {node.title}
                    </p>
                    <StateLabel state={state} className={level === "medium" ? "text-base [&_svg]:size-5" : undefined} />
                    {level === "near" && (
                        <div className="flex h-7 items-center justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-1 truncate text-[11px] text-muted-foreground">
                                {pr ? (
                                    <>
                                        <GitPullRequest className="h-3 w-3 shrink-0" aria-hidden /> #{pr.number}
                                    </>
                                ) : node.blockers.length > 0 && !node.concluded ? (
                                    `Falta${node.blockers.length === 1 ? "" : "m"} ${node.blockers.length}`
                                ) : null}
                            </span>
                            {action && !editing && !readOnly && (
                                <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={only(() => runAction(id, action.id))}
                                    className={cn(
                                        "nodrag nopan pointer-events-auto relative z-10 h-7 shrink-0 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                        action.id === "start" || state.tone === "attention" || state.tone === "review" ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90" : "bg-background hover:bg-muted",
                                    )}
                                >
                                    {action.label}
                                </button>
                            )}
                        </div>
                    )}
                </div>
            )}
        </NodeShell>
    )
}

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

function RootNodeView({ id, data }: NodeProps<CardNode>) {
    const { store } = useGraphUi()
    const level = useInteraction(store, (current) => current.get().level)
    const { node, rank, epic } = data
    if (!epic) return null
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
} as NodeTypes
