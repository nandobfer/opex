import { z } from "zod"
import { deliveryStateOf, needsAttention } from "./delivery-state"
import type { GraphLayout, NodeBox } from "./layout"
import type { GraphNodeDto } from "./types"

/** Estado de tela do grafo (módulo puro): fica no navegador, por épico, e nunca vira dependência. */

export const epicGraphViewSchema = z.object({
    collapseDone: z.boolean().default(false),
    /** Ciclos de evolução encerrados num só cartão. */
    collapseCycles: z.boolean().default(true),
    focusMode: z.enum(["direct", "chain"]).default("direct"),
    minimap: z.boolean().default(true),
    arrangement: z.enum(["dependencies", "waves"]).default("dependencies"),
    criticalPath: z.boolean().default(false),
    /** O que os cartões mostram. Não muda posições, seleção nem câmera. */
    mode: z.enum(["development", "health"]).default("development"),
})
export type EpicGraphView = z.infer<typeof epicGraphViewSchema>

export const DEFAULT_GRAPH_VIEW: EpicGraphView = { collapseDone: false, collapseCycles: true, focusMode: "direct", minimap: true, arrangement: "dependencies", criticalPath: false, mode: "development" }

export const epicGraphViewKey = (epicId: string) => `opex:epicos:grafo:${epicId}:v1`

/** Câmera do épico, em chave própria: muda a cada movimento e não precisa redesenhar a tela. */
export const epicGraphCameraSchema = z.object({ x: z.number().finite(), y: z.number().finite(), zoom: z.number().positive() }).nullable()
export type EpicGraphCamera = z.infer<typeof epicGraphCameraSchema>
export const epicGraphCameraKey = (epicId: string) => `opex:epicos:camera:${epicId}:v1`

/** A câmera mostra o centro de algum destes cartões? Se não, vale mais abrir do zero. */
export function cameraShows(camera: NonNullable<EpicGraphCamera>, boxes: readonly NodeBox[], area: { width: number; height: number }): boolean {
    return boxes.some((box) => {
        const x = (box.x + box.width / 2) * camera.zoom + camera.x
        const y = (box.y + box.height / 2) * camera.zoom + camera.y
        return x > 0 && y > 0 && x < area.width && y < area.height
    })
}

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
