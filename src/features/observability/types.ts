import type { ObservabilityEnvironment, ObservabilityPart, ObservabilityQuery } from "./constants"
import type { MetricLayer } from "./metric-types"
import type { MetricGroupOutput } from "./project-schemas"

/** Contadores de uma operação num trecho de tempo. É o formato gravado e o de toda soma. */
export interface OperationRow {
    operation: string
    feature: string
    featureLabel: string
    label: string
    layer: MetricLayer
    count: number
    /** Total sem a amostragem. */
    estimated: number
    ok: number
    cancelled: number
    errors: Record<string, number>
    /** Medições com duração conhecida e a soma delas, em ms. */
    timed: number
    totalMs: number
    /** Contagem por faixa (não cumulativa; a última é a sem limite) e os limites, em segundos. */
    buckets: number[] | null
    limits: number[] | null
}

/** `partial`: faltam coletas. `uncollected`: não houve coleta. `unused`: houve coleta e ninguém usou. `expired`: a fonte já apagou. */
export type CoverageState = "ok" | "partial" | "unused" | "uncollected" | "expired" | "unknown"

export interface PercentileDto {
    ms: number
    /** Passou da última faixa: `ms` é o piso. */
    above: boolean
}

export interface StatsDto {
    count: number
    estimated: number
    ok: number
    errors: number
    cancelled: number
    /** Medições sem resultado informado pelo projeto: contam no uso e ficam fora da taxa. */
    unclassified: number
    /** Concluídas + erros: o denominador da taxa. */
    attempts: number
    /** 0 a 1; `null` sem denominador. */
    errorRate: number | null
    errorTypes: { type: string; label: string; count: number }[]
    averageMs: number | null
    /** `null` sem histograma ou com poucas medições. */
    p50: PercentileDto | null
    p95: PercentileDto | null
    /** Fração das medições recebidas (0 a 1); `null` sem medições. */
    sampling: number | null
}

export interface OperationDto extends StatsDto {
    operation: string
    label: string
    feature: string
    featureLabel: string
    layer: MetricLayer
}

export interface CoverageDto {
    state: CoverageState
    /** 0 a 1; `null` quando o ambiente não tem como medir. */
    ratio: number | null
}

export type SourceId = "mongodb" | "prometheus" | "umami" | "github"
/**
 * `no_full_hour`: o período não contém nenhuma hora cheia, e as consultas por hora voltam sem totais. `mapping`: o mapeamento
 * mudou no período. `archived`: o projeto esteve arquivado e nada foi medido.
 */
export interface GapDto {
    kind: "no_full_hour" | "coverage" | "expired" | "source" | "sample" | "version" | "delivery" | "association" | "limit" | "unsupported" | "mapping" | "archived"
    message: string
}

/** Moldura de toda resposta do contrato: o que foi medido, com que base e o que faltou. */
export interface ObservabilityEnvelope<T> {
    /** Identifica a evidência: a mesma consulta sobre a mesma janela tem o mesmo id. */
    evidenceId: string
    query: ObservabilityQuery
    project: string | null
    environment: ObservabilityEnvironment | null
    unit: { count: "medições"; duration: "ms"; rate: "fração de 0 a 1" }
    window: { from: string; to: string; timeZone: string; resolution: "hour" | "day" | null }
    /** Uma linha por camada: ações do produto e chamadas HTTP medem o mesmo uso e não se somam. */
    sample: { layer: MetricLayer; count: number; estimated: number; sampling: number | null }[]
    coverage: CoverageDto
    /** As contagens do Prometheus são estimadas pelo aumento entre coletas. */
    approximate: boolean
    sources: { id: SourceId; state: "ok" | "partial" | "unavailable"; message: string | null }[]
    gaps: GapDto[]
    generatedAt: string
    data: T
}

export interface DeliveryDto {
    taskId: string
    code: string
    title: string
    epicId: string | null
    epicCode: string | null
    pr: { repo: string; number: number; url: string; mergedAt: string | null }
}

export interface ReleaseDto {
    id: string
    label: string
    version: string | null
    commit: string | null
    /** Todas as vezes em que entrou no ar. */
    startedAt: string[]
    current: boolean
}

export type DeliveriesState = "ok" | "unchecked" | "baseline"

/** Uma troca de versão e o que ela trouxe ou retirou. */
export interface ReleaseChangeDto {
    release: ReleaseDto
    at: string
    previousId: string | null
    /** `baseline`: é a primeira versão conhecida, sem anterior para comparar. */
    state: DeliveriesState
    message: string | null
    rollback: boolean
    added: DeliveryDto[]
    removed: DeliveryDto[]
}

export type SignalState = "ok" | "partial" | "missing" | "unavailable" | "unchecked"
export interface SignalDto {
    state: SignalState
    message: string
    checkedAt: string | null
}

export interface ProjectDto {
    id: string
    name: string
    /** `false`: o Prometheus conhece o alvo, mas ele não está cadastrado no Opex. */
    mapped: boolean
    archivedAt: string | null
    prometheus: SignalDto
    umami: SignalDto
    /** Ambiente e repositório: de onde vêm as versões e as entregas. */
    deliveries: SignalDto
    instrumentation: SignalDto
    collection: SignalDto
    release: ReleaseDto | null
}

export interface LayerTotalsDto {
    layer: MetricLayer
    current: StatsDto
    previous: StatsDto
}

export interface SeriesPointDto {
    /** Início do ponto. */
    at: string
    /** Fim do que o ponto mediu: na hora corrente, até onde a fonte foi lida. Igual a `at` = nada foi lido ainda. */
    until: string
    /** O total já soma medições posteriores a `until`: nenhum intervalo traz só o que o ponto conta. */
    beyondCut: boolean
    count: number
    /** `null` = o projeto não informa o resultado. */
    errors: number | null
    errorRate: number | null
    averageMs: number | null
    p95Ms: number | null
    coverage: CoverageState
}

export interface BehaviorDto {
    pageviews: number
    /** Nulo quando o período anterior está fora do acesso ou esteve todo arquivado: não é zero visita. */
    previousPageviews: number | null
    series: { bucket: string; count: number }[]
    events: { name: string; count: number }[]
}

export interface OverviewDto {
    totals: LayerTotalsDto[]
    /** Operações em que a mudança passou do que o acaso explica, comparadas com o período anterior. */
    worsened: ComparisonRowDto[]
    changes: ReleaseChangeDto[]
    behavior: BehaviorDto | null
    release: ReleaseDto | null
}

export interface SeriesDto {
    layers: { layer: MetricLayer; points: SeriesPointDto[] }[]
}

export interface OperationsDto {
    items: OperationDto[]
    total: number
}

export interface CompareSideDto {
    label: string
    from: string
    to: string
    releaseId: string | null
    coverage: CoverageDto
}

/** Mudança com base estatística. Sem ela é `inconclusive`: não quer dizer que nada mudou. */
export type Verdict = "worse" | "better" | "inconclusive"

export interface ComparisonDto {
    a: StatsDto
    b: StatsDto
    delta: { count: number; countRatio: number | null; errorRate: number | null; averageMs: number | null }
    /** Intervalo de 95% da diferença entre as taxas de erro (B − A). */
    errorRateInterval: { low: number; high: number } | null
    verdict: Verdict
    alerts: string[]
}

export interface ComparisonRowDto extends ComparisonDto {
    operation: string
    label: string
    feature: string
    featureLabel: string
    layer: MetricLayer
}

export interface CompareDto {
    a: CompareSideDto
    b: CompareSideDto
    totals: (ComparisonDto & { layer: MetricLayer })[]
    items: ComparisonRowDto[]
}

export interface EvidenceItemDto {
    id: string
    /** Mesma referência na linha de log do servidor; `null` quando não houve log. */
    ref: string | null
    at: string
    operation: string
    label: string
    feature: string
    kind: "error" | "slow"
    errorType: string | null
    errorLabel: string | null
    status: number | null
    durationMs: number
    releaseId: string | null
    releaseLabel: string | null
}

export interface EvidenceDto {
    items: EvidenceItemDto[]
    total: number
    page: number
    pageSize: number
}

export type LinkState = "confirmed" | "rejected"
export interface LinkHistoryDto {
    at: string
    action: LinkState | "removed"
    by: string
}

export interface AssociationDto {
    operation: string
    label: string
    feature: string
    task: { id: string; code: string; title: string; epicId: string | null; epicCode: string | null }
    /** `hypothesis` é calculada na leitura e não entra em nenhum total. */
    state: LinkState | "hypothesis"
    reason: string | null
    releases: { id: string; label: string }[]
    since: string | null
    /** Decisões mais recentes, da mais antiga para a mais nova. */
    history: LinkHistoryDto[]
}

export interface AssociationsDto {
    /** Só a página pedida: hipóteses, confirmadas e recusadas, nesta ordem, cada grupo por operação. */
    items: AssociationDto[]
    total: number
    page: number
    pageSize: number
    /** Das mais recentes para as antigas, até o limite de uma página. */
    changes: ReleaseChangeDto[]
    /** Operações medidas no projeto e quantas têm entrega confirmada. */
    operations: number
    linked: number
}

/** Dados de cada consulta do contrato. */
export interface ObservabilityData {
    projects: ProjectDto[]
    overview: OverviewDto
    series: SeriesDto
    operations: OperationsDto
    compare: CompareDto
    evidence: EvidenceDto
    associations: AssociationsDto
}

export interface ObservabilityOptionsDto {
    environments: ObservabilityEnvironment[]
    releases: ReleaseDto[]
    features: { value: string; label: string }[]
    operations: { value: string; label: string; feature: string }[]
    tasks: { value: string; label: string; epicId: string | null }[]
    epics: { value: string; label: string }[]
}

export interface PanelHealthDto {
    /** Uma linha por tipo de consulta já usado: as pesadas não se escondem atrás das leves. */
    reads: { query: ObservabilityQuery; stats: StatsDto }[]
    detail: StatsDto
    /** Gravações e conferências do cadastro, pela tela ou por um agente. */
    registry: { save: StatsDto; check: StatsDto }
    association: { operations: number; linked: number }
    lastRunAt: string | null
    consolidatedUntil: string | null
    lastError: string | null
}

export interface TaskObservabilityDto {
    projects: { id: string; name: string; archived: boolean; confirmed: AssociationDto[]; hypotheses: AssociationDto[]; releases: { id: string; label: string; startedAt: string }[]; state: DeliveriesState }[]
}

/** Métrica acumulada que um projeto expõe. */
export interface MetricDto {
    name: string
    type: "counter" | "sum" | "histogram"
    help: string | null
    labels: { name: string; values: string[]; truncated: boolean }[]
    limits: number[] | null
}

export interface ProjectMetricsDto {
    project: string
    metrics: MetricDto[]
    /** O projeto expõe mais séries do que o limite da leitura. */
    truncated: boolean
    /** Já publica as operações do SDK, que não precisam de mapeamento. */
    sdk: boolean
    suggested: MetricGroupOutput[]
}

export interface SourceListDto<T> {
    state: "ok" | "unavailable"
    message: string | null
    items: T[]
}

export interface TargetDto {
    project: string
    /** `null` = a fonte não respondeu; é o último alvo visto. */
    up: boolean | null
    registered: boolean
}

export interface EnvironmentOptionDto {
    id: string
    name: string
    slug: string
    repository: string | null
}

export interface ObservabilitySourcesDto {
    targets: SourceListDto<TargetDto>
    websites: SourceListDto<{ id: string; name: string; domain: string }>
    environments: EnvironmentOptionDto[]
    repositories: string[]
}

export interface ObservabilityProjectDetailDto {
    id: string
    name: string
    website: { id: string; name: string; domain: string } | null
    /** Domínio que a rotina ainda procura no Umami. */
    websiteHint: string | null
    environment: { id: string; name: string } | null
    repository: string | null
    /** Mapeamento atual, no formato da edição. */
    groups: MetricGroupOutput[]
    sdkNames: { value: string; label: string; feature: string }[]
    /** Operações do SDK encontradas; nulo = nenhuma. */
    sdk: { since: string; operations: string[] } | null
    /** Desde quando vale o mapeamento atual; nulo = desde o início dos dados. */
    mappingSince: string | null
    /** Motivo de o mapeamento não poder mudar aqui. */
    mappingLocked: string | null
    /** Há horas consolidadas: uma mudança vale só da hora corrente em diante. */
    consolidated: boolean
    archivable: boolean
    archivedAt: string | null
    version: number
    updatedAt: string
    updatedBy: { name: string; via: "screen" | "agent" | "token" | "migration" }
}

/** Problema num campo do cadastro. O caminho é o do formulário (`groups`, 0, `histogram`). */
export interface ProjectIssue {
    path: (string | number)[]
    message: string
}

export interface SourceCheckDto {
    state: "ok" | "partial" | "missing" | "unavailable"
    message: string
}

/** O que cada fonte devolveu, sem gravar nada. Nulo = não foi pedido. */
export interface ProjectCheckDto {
    window: { from: string; to: string }
    prometheus: (SourceCheckDto & { operations: OperationDto[]; sdk: boolean; issues: ProjectIssue[]; warnings: ProjectIssue[]; unclassified: { group: number; field: "total" | "failures"; values: string[] }[] }) | null
    umami: (SourceCheckDto & { pageviews: number; events: { name: string; count: number }[] }) | null
    versions: SourceCheckDto | null
    repository: SourceCheckDto | null
}

/** Evento `observability-updated`: só o projeto e o que mudou. */
export interface ObservabilityUpdatedEvent {
    project: string
    part: ObservabilityPart
}
