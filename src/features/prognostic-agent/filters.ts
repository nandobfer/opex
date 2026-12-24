import { urlFilterCodecs, type UrlFilterSchema } from "@/hooks/useUrlFilters"
import { dayCodec } from "@/lib/list/day-filter"
import { ENGINE_LABELS, PROGNOSTIC_ENGINES, RUN_STATUS_LABELS, RUN_STATUSES, type PrognosticEngine, type RunStatus } from "./constants"

/** Filtros da aba Análises, na URL; o recorte é feito pela API. Módulo puro. */

export interface RunFilters {
    q: string
    epico: string
    estados: RunStatus[]
    motores: PrognosticEngine[]
    inicio: string
    fim: string
}

export type RunListParams = Partial<Record<"q" | "epicId" | "statuses" | "engines" | "from" | "to", string>>

export const DEFAULT_RUN_FILTERS: RunFilters = { q: "", epico: "", estados: [], motores: [], inicio: "", fim: "" }

export const RUN_FILTER_SCHEMA: UrlFilterSchema<RunFilters> = {
    q: urlFilterCodecs.string(),
    epico: { parse: (raw, fallback) => (raw && /^[a-f0-9]{24}$/i.test(raw) ? raw : fallback), serialize: (value) => value },
    estados: urlFilterCodecs.strings<RunStatus>(RUN_STATUSES),
    motores: urlFilterCodecs.strings<PrognosticEngine>(PROGNOSTIC_ENGINES),
    inicio: dayCodec,
    fim: dayCodec,
}

export const RUN_STATUS_OPTIONS = RUN_STATUSES.map((value) => ({ value, label: RUN_STATUS_LABELS[value] }))
export const ENGINE_OPTIONS = PROGNOSTIC_ENGINES.map((value) => ({ value, label: ENGINE_LABELS[value] }))

export const hasRunFilters = ({ q, epico, estados, motores, inicio, fim }: RunFilters) => Boolean(q.trim() || epico || inicio || fim || estados.length || motores.length)

export function toRunListParams({ q, epico, estados, motores, inicio, fim }: RunFilters): RunListParams {
    return {
        ...(q.trim() ? { q: q.trim() } : {}),
        ...(epico ? { epicId: epico } : {}),
        ...(estados.length ? { statuses: estados.join(",") } : {}),
        ...(motores.length ? { engines: motores.join(",") } : {}),
        ...(inicio ? { from: inicio } : {}),
        ...(fim ? { to: fim } : {}),
    }
}
