import type { MuralPart } from "./limits"
import type { MuralLayout } from "./schemas"

/** DTOs dos murais (OPE-255). */

export type MuralAuthorDto =
    | { kind: "agent"; agentId: string; agentName: string | null; runId: string | null; sessionId: string | null }
    | { kind: "owner"; via?: "opex" | "maddox" | "token" | null; tokenName?: string | null }
    | { kind: "system"; reason: string }

/** Agente com acesso ao mural (OPE-256). */
export interface MuralAccessDto {
    agentId: string
    name: string
    archived: boolean
}

export interface MuralSummaryDto {
    id: string
    name: string
    description: string
    /** Posição da aba no agente consultado (na lista geral, a do primeiro agente). */
    order: number
    /** Agentes com acesso (todos veem a aba e escrevem). */
    access: MuralAccessDto[]
    revision: number
    layoutRevision: number
    layoutEmpty: boolean
    dataBytes: number
    layoutSizes: { html: number; css: number; js: number }
    createdBy: MuralAuthorDto
    lastChange: { part: MuralPart; by: MuralAuthorDto; at: string } | null
    createdAt: string
    updatedAt: string
}

export interface MuralDetailDto extends MuralSummaryDto {
    layout: MuralLayout
    /** Utilidades Tailwind usadas no layout (com a base); `null` quando não puderam ser geradas. */
    css: string | null
    cssWarning: string | null
}

export interface MuralDataDto {
    data: unknown
    revision: number
}

export interface RoutineMuralUpdatedPayload {
    id: string
    revision: number
    part: MuralPart
}

export interface RoutineMuralDeletedPayload {
    id: string
}

export interface RoutineMuralsReorderedPayload {
    agentId: string
}

/** Uma revisão do layout no histórico (OPE-256), sem o conteúdo. */
export interface MuralRevisionDto {
    layoutRevision: number
    /** `null` = layout anterior ao histórico (autor não registrado). */
    by: MuralAuthorDto | null
    at: string
    sizes: { html: number; css: number; js: number }
    restoredFrom: number | null
    /** É o layout atual do mural. */
    current: boolean
}
