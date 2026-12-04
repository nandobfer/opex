import type { MuralPart } from "./limits"
import type { MuralLayout } from "./schemas"

/** DTOs dos murais (OPE-255). */

export type MuralAuthorDto = { kind: "agent"; agentId: string; agentName: string | null; runId: string | null; sessionId: string | null } | { kind: "owner" } | { kind: "system"; reason: string }

export interface MuralSummaryDto {
    id: string
    name: string
    description: string
    order: number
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
