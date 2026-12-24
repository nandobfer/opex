import Fuse from "fuse.js"
import { z } from "zod"
import type { EpicGalleryItemDto } from "./graph/types"

/** Filtros da galeria de épicos, salvos no navegador (módulo puro). */

export const EPIC_GALLERY_FILTERS_KEY = "opex:epic-gallery-filters:v1"

export const EPIC_GALLERY_STATUSES = ["active", "concluded", "all"] as const
export type EpicGalleryStatus = (typeof EPIC_GALLERY_STATUSES)[number]

export const EPIC_GALLERY_STATUS_LABELS: Record<EpicGalleryStatus, string> = { active: "Em andamento", concluded: "Concluídos", all: "Todos" }

export interface EpicGalleryFilters {
    search: string
    /** Ids dos projetos (repositórios). */
    projects: string[]
    status: EpicGalleryStatus
}

export const DEFAULT_GALLERY_FILTERS: EpicGalleryFilters = { search: "", projects: [], status: "active" }

export const epicGalleryFiltersSchema = z.object({
    search: z.string().max(200).catch(""),
    projects: z.array(z.string().max(60)).catch([]),
    status: z.enum(EPIC_GALLERY_STATUSES).catch(DEFAULT_GALLERY_FILTERS.status),
}) satisfies z.ZodType<EpicGalleryFilters, unknown>

export const hasGalleryFilters = (filters: EpicGalleryFilters) => Boolean(filters.search.trim()) || filters.projects.length > 0 || filters.status !== DEFAULT_GALLERY_FILTERS.status

type Filterable = Pick<EpicGalleryItemDto, "code" | "title" | "projectId" | "status" | "lastActivityAt">

/** Épicos do filtro, do mais recente para o mais antigo; a busca casa o código exato ou tolera erro no título. */
export function filterGallery<T extends Filterable>(items: readonly T[], filters: EpicGalleryFilters): T[] {
    const scoped = items
        .filter((item) => (filters.status === "all" || item.status === filters.status) && (filters.projects.length === 0 || filters.projects.includes(item.projectId)))
        .sort((a, b) => (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? "") || a.code.localeCompare(b.code))
    const term = filters.search.trim().toLowerCase()
    if (!term) return scoped
    const byCode = scoped.filter((item) => item.code.toLowerCase().includes(term))
    if (byCode.length) return byCode
    const found = new Set(new Fuse(scoped, { keys: ["title"], threshold: 0.4, ignoreLocation: true }).search(term).map((hit) => hit.item))
    return scoped.filter((item) => found.has(item))
}
