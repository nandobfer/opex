import { urlFilterCodecs, type UrlFilterCodec, type UrlFilterSchema } from "@/hooks/useUrlFilters"
import { OBSERVABILITY_ENVIRONMENTS, OBSERVABILITY_PERIODS, OBSERVABILITY_TABS, type ObservabilityTab, type ObservabilityEnvironment, type ObservabilityPeriod } from "./constants"
import type { MetricLayer } from "./project-metrics"
import type { ObservabilityReadInput } from "./schemas"

/** Filtros da página do projeto, sempre na URL. */
export interface ProjectFilters {
    periodo: ObservabilityPeriod
    /** Intervalo escolhido (ISO). Com os dois, vale no lugar do período. */
    de: string
    ate: string
    ambiente: ObservabilityEnvironment
    versoes: string[]
    funcionalidades: string[]
    operacoes: string[]
    tarefas: string[]
    epicos: string[]
}

export const DEFAULT_PROJECT_FILTERS: ProjectFilters = { periodo: "7d", de: "", ate: "", ambiente: "production", versoes: [], funcionalidades: [], operacoes: [], tarefas: [], epicos: [] }

const instantCodec: UrlFilterCodec<string> = { parse: (raw, fallback) => (raw && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(raw) && !Number.isNaN(Date.parse(raw)) ? raw : fallback), serialize: (value) => value }

export const PROJECT_FILTER_SCHEMA: UrlFilterSchema<ProjectFilters> = {
    periodo: urlFilterCodecs.string(OBSERVABILITY_PERIODS),
    de: instantCodec,
    ate: instantCodec,
    ambiente: urlFilterCodecs.string(OBSERVABILITY_ENVIRONMENTS),
    versoes: urlFilterCodecs.strings(),
    funcionalidades: urlFilterCodecs.strings(),
    operacoes: urlFilterCodecs.strings(),
    tarefas: urlFilterCodecs.strings(),
    epicos: urlFilterCodecs.strings(),
}

export type OperationOrder = "uso" | "erro" | "tempo"

/** O que cada aba guarda na URL além dos filtros. */
export interface ViewState {
    camada: MetricLayer | ""
    comparar: "periodo" | "versao"
    a: string
    b: string
    tipo: "todas" | "error" | "slow"
    ordem: OperationOrder
    pagina: string
}

export const DEFAULT_VIEW: ViewState = { camada: "", comparar: "periodo", a: "", b: "", tipo: "todas", ordem: "uso", pagina: "1" }

export const VIEW_SCHEMA: UrlFilterSchema<ViewState> = {
    camada: urlFilterCodecs.string(["", "operation", "request"]),
    comparar: urlFilterCodecs.string(["periodo", "versao"]),
    a: urlFilterCodecs.string(),
    b: urlFilterCodecs.string(),
    tipo: urlFilterCodecs.string(["todas", "error", "slow"]),
    ordem: urlFilterCodecs.string(["uso", "erro", "tempo"]),
    pagina: { parse: (raw, fallback) => (raw && /^[1-9]\d{0,2}$/.test(raw) ? raw : fallback), serialize: (value) => value },
}

/** Tudo o que a página do projeto guarda na URL. Um estado só: trocar o filtro e a página na mesma ação não perde nenhum. */
export type PageState = ProjectFilters & ViewState & { aba: ObservabilityTab }
export const DEFAULT_PAGE_STATE: PageState = { ...DEFAULT_PROJECT_FILTERS, ...DEFAULT_VIEW, aba: "geral" }
export const PAGE_SCHEMA: UrlFilterSchema<PageState> = { ...PROJECT_FILTER_SCHEMA, ...VIEW_SCHEMA, aba: urlFilterCodecs.string(OBSERVABILITY_TABS) }

export type ReadFilters = Omit<ObservabilityReadInput, "query">

export const hasInterval = ({ de, ate }: Pick<ProjectFilters, "de" | "ate">) => Boolean(de && ate)

const some = (values: string[]) => (values.length ? values : undefined)

/** Filtros da tela no formato do contrato. */
export function toReadFilters(project: string, filters: ProjectFilters): ReadFilters {
    return {
        project,
        environment: filters.ambiente,
        ...(hasInterval(filters) ? { from: filters.de, to: filters.ate } : { period: filters.periodo }),
        releases: some(filters.versoes),
        features: some(filters.funcionalidades),
        operations: some(filters.operacoes),
        tasks: some(filters.tarefas),
        epics: some(filters.epicos),
    }
}

export const hasFilters = (filters: ProjectFilters) => [filters.versoes, filters.funcionalidades, filters.operacoes, filters.tarefas, filters.epicos].some(({ length }) => length > 0)
