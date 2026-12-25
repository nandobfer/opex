"use client"

import { createContext, useContext, useSyncExternalStore } from "react"
import { focusOf, type FocusMode, type GraphFocus } from "../../graph/focus"
import type { ActionContext, GraphActionId } from "../../graph/actions"
import type { GraphEdgeDto } from "../../graph/types"
import type { ZoomLevel } from "../../graph/view-state"
import type { EpicHealthDto } from "@/features/prognostic-agent/types"

/**
 * Interação do canvas (hover, seleção, zoom, edição) fora da lista de nós: cada cartão lê só o que muda para ele. Recriar
 * os objetos entregues ao React Flow a cada hover faz os nós piscarem.
 */

export interface GraphInteraction {
    hovered: string | null
    selected: string | null
    /** Nó alcançado pelo Tab (o último com foco). */
    cursor: string | null
    mode: FocusMode
    level: ZoomLevel
    editing: boolean
    /** Escolha de entregas para iniciar; `null` = fora desse modo. */
    picking: GraphPicking | null
}

export interface GraphPicking {
    /** Entregas que podem ser iniciadas agora. */
    allowed: ReadonlySet<string>
    chosen: ReadonlySet<string>
}

export type PickState = "off" | "chosen" | "available" | "unavailable"

export const pickStateOf = (picking: GraphPicking | null, key: string): PickState => (!picking ? "off" : picking.chosen.has(key) ? "chosen" : picking.allowed.has(key) ? "available" : "unavailable")

export type NodeHighlight = "none" | "self" | "related" | "dimmed"
type EdgeLike = Pick<GraphEdgeDto, "id" | "source" | "target">

const INITIAL: GraphInteraction = { hovered: null, selected: null, cursor: null, mode: "direct", level: "near", editing: false, picking: null }

export interface GraphStore {
    get: () => GraphInteraction
    set: (change: Partial<GraphInteraction>) => void
    setEdges: (edges: readonly EdgeLike[]) => void
    focus: () => { key: string; focus: GraphFocus } | null
    subscribe: (listener: () => void) => () => void
}

export function createGraphStore(initial: Partial<GraphInteraction> = {}): GraphStore {
    let state = { ...INITIAL, ...initial }
    let edges: readonly EdgeLike[] = []
    let cached: { key: string; focus: GraphFocus } | null = null
    const listeners = new Set<() => void>()
    const refocus = () => {
        const key = state.hovered ?? state.selected
        cached = key ? { key, focus: focusOf(edges, key, state.mode) } : null
    }
    const emit = () => listeners.forEach((listener) => listener())
    return {
        get: () => state,
        set: (change) => {
            const next = { ...state, ...change }
            if ((Object.keys(change) as (keyof GraphInteraction)[]).every((key) => state[key] === next[key])) return
            const moved = next.hovered !== state.hovered || next.selected !== state.selected || next.mode !== state.mode
            state = next
            if (moved) refocus()
            emit()
        },
        setEdges: (next) => {
            if (next === edges) return
            edges = next
            refocus()
            emit()
        },
        focus: () => cached,
        subscribe: (listener) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
    }
}

/** Saúde das entregas, pela chave do nó. */
export interface GraphHealth {
    status: "loading" | "error" | "ready"
    byKey: ReadonlyMap<string, EpicHealthDto>
}

export interface GraphUi {
    store: GraphStore
    /** Modo Saúde; `null` = os cartões mostram o desenvolvimento. */
    health: GraphHealth | null
    reducedMotion: boolean
    /** Amostra: o cartão não oferece ação. */
    readOnly: boolean
    /** O que vale agora: épico ativo, edição, envio em andamento. */
    context: ActionContext
    runAction: (key: string, action: GraphActionId) => void
    /** Coordenadas da janela. */
    openMenu: (key: string, point: { x: number; y: number }) => void
    expandDone: () => void
    /** Abre um ciclo de evolução recolhido. */
    expandCycle: (key: string) => void
    /** Só na edição: tira a dependência do rascunho. */
    removeEdge: (edgeId: string) => void
}

export const GraphUiContext = createContext<GraphUi | null>(null)

export function useGraphUi(): GraphUi {
    const ui = useContext(GraphUiContext)
    if (!ui) throw new Error("O nó do grafo precisa do GraphUiContext")
    return ui
}

/** Lê um valor simples do estado de interação; só redesenha quando ele muda. */
export function useInteraction<T extends string | number | boolean | null>(store: GraphStore, select: (store: GraphStore) => T): T {
    const read = () => select(store)
    return useSyncExternalStore(store.subscribe, read, read)
}

export const nodeHighlight = (store: GraphStore, key: string): NodeHighlight => {
    const current = store.focus()
    if (!current) return "none"
    return current.key === key ? "self" : current.focus.nodes.has(key) ? "related" : "dimmed"
}

export const edgeHighlight = (store: GraphStore, id: string): "none" | "related" | "dimmed" => {
    const current = store.focus()
    return !current ? "none" : current.focus.edges.has(id) ? "related" : "dimmed"
}
