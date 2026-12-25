import type { SourceId } from "./types"

/** Constantes da observabilidade dos projetos (OPE-276). Módulo puro. Ver aicontext/modules/observability.md. */

export const OBSERVABILITY_PATH = "/observabilidade"
export const OBSERVABILITY_QUERY_KEY = "observability"

/** Dados novos de um projeto (`{ project, part }`). `project` = o cadastro mudou. */
export const OBSERVABILITY_UPDATED_EVENT = "observability-updated"
export type ObservabilityPart = "hours" | "releases" | "links" | "project"

export const HOUR_MS = 3_600_000
export const DAY_MS = 24 * HOUR_MS

/** Resumos, versões e comparações de commits. */
export const HISTORY_RETENTION_DAYS = 400
/** O Prometheus apaga antes disto quando chega ao limite de tamanho. */
export const PROMETHEUS_RETENTION_DAYS = 15
export const EVIDENCE_RETENTION_DAYS = 30

export const EVIDENCE_SLOW_MS = 2_500
export const EVIDENCE_HOURLY_LIMIT = 200

export const OWNER_MAX_DAYS = 400
export const AGENT_MAX_DAYS = 90
export const MAX_POINTS = 400
export const MAX_OPERATIONS = 100
export const PAGE_SIZE = 50
export const READ_TIMEOUT_MS = 10_000
/** O Prometheus aceita quatro consultas simultâneas; metade fica livre para os outros usos. */
export const PROMETHEUS_CONCURRENCY = 2

/** Coletas de uma hora chegam com atraso: a hora só é fechada depois desta folga. */
export const CLOSE_GRACE_MS = 5 * 60_000
/** Trecho recente lido direto do Prometheus. Acima disto a rotina está parada e o trecho aparece como lacuna. */
export const LIVE_MAX_HOURS = 48
/** Um trecho menor que isto não tem duas coletas para calcular o aumento. */
export const MIN_SEGMENT_MS = 2 * 60_000

/** O SDK grava a cada 15 s: um atraso maior que este na gravação confirmada vira lacuna. */
export const SDK_DELAY_MS = 60_000

export const MIN_SAMPLE_P50 = 20
export const MIN_SAMPLE_P95 = 100
export const MIN_SAMPLE_COMPARE = 30
export const MAX_VOLUME_RATIO = 5
export const MIN_COVERAGE = 0.9
/**
 * Quanto um trecho pode ficar sem coleta e ainda comprovar a falta de uso: uma coleta isolada que falha, ou o minuto que ainda
 * não fechou. O contador é acumulado, então a coleta seguinte traz o aumento.
 */
export const BLIND_TOLERANCE_MS = 2 * 60_000

export const OBSERVABILITY_TIMEZONE = "America/Sao_Paulo"

/** Operações do próprio painel: ficam fora dos totais do projeto e aparecem em "Saúde do painel". */
export const PANEL_FEATURE = "observability"

export const OBSERVABILITY_QUERIES = ["projects", "overview", "series", "operations", "compare", "evidence", "associations"] as const
export type ObservabilityQuery = (typeof OBSERVABILITY_QUERIES)[number]
export const QUERY_LABELS: Record<ObservabilityQuery, string> = { projects: "Projetos", overview: "Visão geral", series: "Evolução", operations: "Operações", compare: "Comparação", evidence: "Ocorrências", associations: "Associações" }

/** Único projeto com as operações do SDK no MongoDB: elas nunca são lidas do Prometheus, para não contar em dobro. */
export const OPEX_PROJECT = "opex"

export const OBSERVABILITY_ENVIRONMENTS = ["production", "preview", "development"] as const
export type ObservabilityEnvironment = (typeof OBSERVABILITY_ENVIRONMENTS)[number]
export const ENVIRONMENT_LABELS: Record<ObservabilityEnvironment, string> = { production: "Produção", preview: "Prévia", development: "Desenvolvimento" }

export const OBSERVABILITY_PERIODS = ["24h", "7d", "30d", "90d", "400d"] as const
export type ObservabilityPeriod = (typeof OBSERVABILITY_PERIODS)[number]
export const PERIOD_LABELS: Record<ObservabilityPeriod, string> = { "24h": "Últimas 24 horas", "7d": "Últimos 7 dias", "30d": "Últimos 30 dias", "90d": "Últimos 90 dias", "400d": "Últimos 400 dias" }
export const PERIOD_HOURS: Record<ObservabilityPeriod, number> = { "24h": 24, "7d": 7 * 24, "30d": 30 * 24, "90d": 90 * 24, "400d": 400 * 24 }

export const OBSERVABILITY_TABS = ["geral", "operacoes", "comparar", "evidencias", "associacoes"] as const
export type ObservabilityTab = (typeof OBSERVABILITY_TABS)[number]
export const TAB_LABELS: Record<ObservabilityTab, string> = { geral: "Visão geral", operacoes: "Operações", comparar: "Comparar", evidencias: "Evidências", associacoes: "Associações" }

/** Fora de `/observabilidade/[projeto]`: a label de um projeto pode ser qualquer palavra, inclusive "novo". */
export const NEW_PROJECT_PATH = `${OBSERVABILITY_PATH}/projetos/novo`
export const projectEditPath = (project: string) => `${OBSERVABILITY_PATH}/${project}/editar`

export const SOURCE_LABELS: Record<SourceId, string> = { mongodb: "Histórico do Opex", prometheus: "Prometheus", umami: "Umami", github: "GitHub" }

export const observabilityProjectPath = (project: string, params?: Record<string, string>) => {
    const query = params ? new URLSearchParams(params).toString() : ""
    return `${OBSERVABILITY_PATH}/${project}${query ? `?${query}` : ""}`
}

/** Telas que oferecem uma volta: o painel, o grafo de um épico e o relatório de uma análise. */
const RETURN_PATHS = [/^\/observabilidade(?:\/[a-z0-9-]+)?(?:\?[^\s\\#]*)?$/, /^\/tarefas\/epicos\/[a-z0-9-]+(?:\?[^\s\\#]*)?$/, /^\/agente-prognostico\/analises\/[a-f0-9]{24}(?:\?[^\s\\#]*)?$/]

/** Aceita só endereços dessas telas: o parâmetro `voltar` vem da URL e não pode levar para fora. */
export function safeReturnPath(value: string | null | undefined): string | null {
    if (!value || value.length > 2_000) return null
    return RETURN_PATHS.some((pattern) => pattern.test(value)) ? value : null
}

/** Ações do produto e chamadas HTTP medem o mesmo uso por ângulos diferentes: nunca são somadas. */
export const LAYER_LABELS = { operation: "Ações do produto", request: "Chamadas HTTP" } as const

/** Parâmetro com a operação aberta em detalhe e o de volta na página da tarefa. */
export const DETAIL_PARAM = "detalhe"
export const RETURN_PARAM = "voltar"
