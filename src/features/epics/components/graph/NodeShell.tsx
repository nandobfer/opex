"use client"

import { type CSSProperties, type MouseEvent, type ReactNode } from "react"
import { Handle, Position } from "@xyflow/react"
import { motion } from "framer-motion"
import { Check, MoreHorizontal, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { type DeliveryState } from "../../graph/delivery-state"
import type { DeliveryTone, GraphNodeDto } from "../../graph/types"
import { nodeHighlight, pickStateOf, useGraphUi, useInteraction, type NodeHighlight, type PickState } from "./graph-store"
import { STATE_ICONS, TONE_CLASSES } from "./tones"

/** Moldura e peças comuns dos cartões do canvas. */

const enterDelay = (rank: number) => Math.min(rank, 10) * 0.04
const HANDLE_CLASS = "!h-2.5 !w-2.5 !border-2 !border-background !bg-muted-foreground"

/** Impede que o clique num controle selecione o cartão. */
export const only = (run: (event: MouseEvent<HTMLButtonElement>) => void) => (event: MouseEvent<HTMLButtonElement>) => {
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
    critical?: boolean
    children: ReactNode
}

export function NodeShell({ id, rank, label, className, style, connectable, critical = false, children }: ShellProps) {
    const { store, reducedMotion } = useGraphUi()
    const highlight = useInteraction<NodeHighlight>(store, (current) => nodeHighlight(current, id))
    const editing = useInteraction(store, (current) => current.get().editing)
    const selected = useInteraction(store, (current) => current.get().selected === id)
    const tabStop = useInteraction(store, (current) => (current.get().cursor ?? "") === id)
    const pick = useInteraction<PickState>(store, (current) => pickStateOf(current.get().picking, id))
    const faded = pick === "off" ? highlight === "dimmed" : pick === "unavailable"
    return (
        <motion.div
            initial={reducedMotion ? false : { opacity: 0, scale: 0.96 }}
            animate={{ opacity: faded ? 0.28 : 1, scale: 1 }}
            transition={{ duration: reducedMotion ? 0 : 0.2, delay: highlight === "none" && !reducedMotion ? enterDelay(rank) : 0 }}
            data-highlight={highlight}
            data-critical={critical || undefined}
            className={cn("group/node relative h-full w-full overflow-visible rounded-lg border bg-card text-card-foreground shadow-sm transition-shadow", critical && "ring-2 ring-chart-3", (pick === "off" ? selected || highlight === "self" : pick === "chosen") && "shadow-md ring-2 ring-primary", className)}
            style={style}
        >
            <Handle type="target" position={Position.Left} isConnectable={editing && connectable.target} className={cn(HANDLE_CLASS, !(editing && connectable.target) && "!opacity-0")} />
            {/* Cobre o cartão: o clique sobe até o canvas, que seleciona. */}
            <button
                type="button"
                data-graph-node={id}
                tabIndex={tabStop ? 0 : -1}
                aria-label={critical ? `${label}. No caminho crítico` : label}
                aria-pressed={pick === "off" ? selected : pick === "chosen"}
                aria-disabled={pick === "unavailable" || undefined}
                aria-keyshortcuts="Shift+F10"
                onFocus={(event) => store.set({ cursor: id, ...(event.currentTarget.matches(":focus-visible") ? { hovered: id } : {}) })}
                onBlur={() => store.set({ hovered: null })}
                className="absolute inset-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            />
            {children}
            {(pick === "available" || pick === "chosen") && <PickMark chosen={pick === "chosen"} className="absolute -left-2 -top-2 z-20" />}
            <Handle type="source" position={Position.Right} isConnectable={editing && connectable.source} className={cn(HANDLE_CLASS, !(editing && connectable.source) && "!opacity-0")} />
        </motion.div>
    )
}

/** Marca de escolha da entrega; o estado vai no `aria-pressed` do cartão. */
export function PickMark({ chosen, className }: { chosen: boolean; className?: string }) {
    return (
        <span aria-hidden className={cn("pointer-events-none flex h-6 w-6 items-center justify-center rounded-full border-2 border-primary", chosen ? "bg-primary text-primary-foreground" : "bg-background", className)}>
            {chosen && <Check className="h-3.5 w-3.5" />}
        </span>
    )
}

interface ToneProps {
    icon: LucideIcon
    tone: DeliveryTone
    label: string
    spin?: boolean
    className?: string
}

export function ToneLabel({ icon: Icon, tone, label, spin, className }: ToneProps) {
    return (
        <span className={cn("flex min-w-0 items-center gap-1.5 text-xs font-medium", TONE_CLASSES[tone].text, className)} title={label}>
            <Icon className={cn("h-3.5 w-3.5 shrink-0", spin && "motion-safe:animate-spin")} aria-hidden />
            <span className="truncate">{label}</span>
        </span>
    )
}

export const StateLabel = ({ state, className }: { state: DeliveryState; className?: string }) => <ToneLabel icon={STATE_ICONS[state.id]} tone={state.tone} label={state.label} spin={state.id === "working"} className={className} />

export function MenuButton({ node }: { node: GraphNodeDto }) {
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

/** Longe: só o nome e o ícone do estado, grandes o bastante para o zoom afastado. */
export function FarMark({ icon: Icon, tone, label, spin, small, className }: ToneProps & { small?: boolean }) {
    return (
        <div className={cn("pointer-events-none flex h-full items-center justify-center gap-3 rounded-lg px-3", TONE_CLASSES[tone].badge, className)}>
            <Icon className={cn("h-10 w-10 shrink-0", spin && "motion-safe:animate-spin")} aria-hidden />
            <span className={cn("truncate font-mono font-bold text-foreground", small ? "text-2xl" : "text-4xl")}>{label}</span>
        </div>
    )
}

export const FarContent = ({ node, state }: { node: GraphNodeDto; state: DeliveryState }) => <FarMark label={node.label} icon={STATE_ICONS[state.id]} tone={state.tone} small={node.kind === "external"} />
