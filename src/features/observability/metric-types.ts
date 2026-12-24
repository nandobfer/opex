/** Métricas de um projeto e o que cada valor significa (OPE-283). O cadastro fica em `observability_projects`. Módulo puro. */

/** `operation` = ação do produto; `request` = chamada HTTP. São medidas diferentes do mesmo uso e nunca se somam. */
export const METRIC_LAYERS = ["operation", "request"] as const
export type MetricLayer = (typeof METRIC_LAYERS)[number]

/** `ok`, `cancelled` ou o tipo do erro. */
export const METRIC_OUTCOMES = ["ok", "client", "server", "failure", "cancelled"] as const
export type MetricOutcome = (typeof METRIC_OUTCOMES)[number]

export const METRIC_OUTCOME_LABELS: Record<MetricOutcome, string> = {
    ok: "Concluída",
    client: "Pedido recusado",
    server: "Falha no servidor",
    failure: "Falha",
    cancelled: "Cancelada",
}

/** Id de funcionalidade: o que o cadastro gera e o que os filtros aceitam. */
export const MAX_FEATURE_ID = 40
export const FEATURE_ID = new RegExp(`^[\\w-]{1,${MAX_FEATURE_ID}}$`)

export interface MetricCounter {
    metric: string
    /** Label com o resultado. Sem ela, tudo conta como `outcome`; sem os dois, o projeto não informa o resultado e não há taxa. */
    outcomeLabel: string | null
    /** Lista, e não objeto: um valor de label pode conter ponto ou cifrão. */
    outcomes: { value: string; outcome: MetricOutcome }[]
    outcome: MetricOutcome | null
}

export interface MetricGroup {
    /** Prefixo do nome da operação no Opex (`api.tasks`). Gerado no servidor, nunca muda e nunca é reutilizado. */
    id: string
    layer: MetricLayer
    /** Label com o nome da operação; nula = o grupo tem uma operação só, `single`. */
    operationLabel: string | null
    single: string | null
    total: MetricCounter
    /** Falhas contadas à parte e já incluídas no total. Sem a série de falhas de uma operação, o resultado dela é desconhecido. */
    failures: MetricCounter | null
    /** Nome-base do histograma, com `_bucket` e `_sum`. */
    histogram: string | null
    /** Limites das faixas do histograma, em segundos. */
    limits: number[] | null
    /** Soma das durações, em segundos, quando não há histograma: só dá a média. */
    durationSum: string | null
}

/** Grupo fixo das operações do SDK nos projetos sem catálogo no Opex. */
export const SDK_GROUP = "sdk"

/** Métricas do SDK: reconhecidas sozinhas, nunca entram num mapeamento. */
export const isSdkMetric = (metric: string) => /^(?:app_operation_|telemetry_)/.test(metric)

/** Nomes de operação que o Opex grava. Um valor fora disto (com espaços, por exemplo) fica de fora das medições. */
export const OPERATION_VALUE = /^[\w.:<>{}/-]{1,80}$/

export const OTHER_FEATURE = "other"

const ERROR_LABELS: Readonly<Record<string, string>> = {
    client: "Pedido recusado (4xx)",
    server: "Falha no servidor (5xx)",
    failure: "Falha",
    validation: "Dados inválidos",
    unauthorized: "Sem acesso",
    not_found: "Não encontrado",
    conflict: "Conflito",
    rate_limited: "Limite de uso",
    timeout: "Tempo esgotado",
    network: "Falha de rede",
    unknown: "Não identificado",
}

export const errorTypeLabel = (type: string) => ERROR_LABELS[type] ?? type
