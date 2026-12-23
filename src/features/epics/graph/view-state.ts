import { z } from "zod"
import { deliveryStateOf, needsAttention } from "./delivery-state"
import type { GraphLayout } from "./layout"
import type { GraphNodeDto } from "./types"

/** Estado de tela do grafo (módulo puro): fica no navegador, por épico, e nunca vira dependência. */

const pointSchema = z.object({ x: z.number().finite(), y: z.number().finite() })

export const epicGraphViewSchema = z.object({
    /** Posições escolhidas à mão, por nó. */
    positions: z.record(z.string(), pointSchema).default({}),
    collapseDone: z.boolean().default(false),
    focusMode: z.enum(["direct", "chain"]).default("direct"),
    minimap: z.boolean().default(true),
})
export type EpicGraphView = z.infer<typeof epicGraphViewSchema>

export const DEFAULT_GRAPH_VIEW: EpicGraphView = { positions: {}, collapseDone: false, focusMode: "direct", minimap: true }

export const epicGraphViewKey = (epicId: string) => `opex:epicos:grafo:${epicId}:v1`

export type ZoomLevel = "far" | "medium" | "near"

/** Zoom semântico: o cartão mantém o tamanho e troca o conteúdo. */
export const zoomLevelOf = (zoom: number): ZoomLevel => (zoom < 0.4 ? "far" : zoom < 0.75 ? "medium" : "near")

/** Abaixo disso o título não se lê: o épico abre na frente de trabalho em vez de inteiro. */
export const LEGIBLE_ZOOM = 0.5
export const FIT_PADDING = 0.12

/** Zoom em que o grafo inteiro cabe na área. */
export function fitZoom(layout: GraphLayout, area: { width: number; height: number }): number {
    const boxes = [...layout.values()]
    if (!boxes.length || !area.width || !area.height) return 1
    const width = Math.max(...boxes.map((box) => box.x + box.width)) - Math.min(...boxes.map((box) => box.x))
    const height = Math.max(...boxes.map((box) => box.y + box.height)) - Math.min(...boxes.map((box) => box.y))
    return Math.min(area.width / width, area.height / height, 1) * (1 - FIT_PADDING)
}

/** Entregas com mesa executando agora. */
export const runningKeys = (nodes: readonly GraphNodeDto[]) => nodes.filter((node) => node.kind === "delivery" && node.workbench?.running).map((node) => node.key)

/** Frente de trabalho: o que executa ou espera o dono; sem isso, o que pode começar; sem isso, a raiz. */
export function workFront(nodes: readonly GraphNodeDto[]): string[] {
    const deliveries = nodes.filter((node) => node.kind === "delivery").map((node) => ({ key: node.key, state: deliveryStateOf(node) }))
    const active = deliveries.filter(({ state }) => state.tone === "running" || needsAttention(state))
    const front = active.length ? active : deliveries.filter(({ state }) => state.id === "available")
    return front.length ? front.map(({ key }) => key) : nodes.filter((node) => node.kind === "epic").map((node) => node.key)
}
