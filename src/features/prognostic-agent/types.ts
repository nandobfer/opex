import type { EpicStatus } from "@/lib/db/models/Epic"
import type { ColumnIcon } from "@/features/tasks/board"
import type { ObservabilityEnvironment, ObservabilityQuery, ObservabilityTab } from "@/features/observability/constants"
import type { MetricLayer } from "@/features/observability/metric-types"
import type { AssociationDto, CoverageDto, SourceId, Verdict } from "@/features/observability/types"
import type { ComparisonResult, Confidence, ConfigSource, Effort, FindingCategory, FindingKind, HealthResult, HealthState, PrognosticEngine, ProposalStatus, ProposalType, RunStage, RunStatus, RunTrigger, Severity } from "./constants"
import type { PrognosticLimits, PrognosticSettings, ProposalBrief, ProposalContent } from "./schemas"

export type FactMetric = "usage" | "error_rate" | "average" | "p50" | "p95" | "occurrences" | "pageviews" | "event"
export type FactUnit = "medições" | "ms" | "fração" | "ocorrências" | "visitas" | "eventos"

/** Consulta que devolveu a medição, no formato dos filtros da observabilidade: abrir de novo mostra o mesmo recorte. */
export interface FactView {
    tab: ObservabilityTab
    from: string
    to: string
    releases: string[]
    features: string[]
    operations: string[]
    tasks: string[]
    epics: string[]
    /** Comparação entre duas versões; `null` = com o período anterior ou sem comparação. */
    versions: { a: string; b: string } | null
    kind: "error" | "slow" | null
}

export interface FactReference {
    label: string
    value: number | null
    denominator: number | null
    /** Dá para dizer se subiu ou desceu? Contagens exigem o mesmo tempo no ar e uma mudança maior que a falta de coleta. */
    comparable: boolean
    from: string
    to: string
    /** Consulta própria da referência; `null` = a mesma da medição. */
    view: FactView | null
}

/** Uma medição lida da E05. O relatório cita o id; número, unidade, período e referência vêm sempre daqui. */
export interface FactDraft {
    /** A mesma medição tem sempre a mesma chave: ler de novo não cria outro fato. */
    key: string
    metric: FactMetric
    label: string
    /** `null` = sem medição: a coleta não comprova que foi zero. */
    value: number | null
    unit: FactUnit
    /** Total sobre o qual o valor foi calculado; `null` quando não se aplica. */
    denominator: number | null
    reference: FactReference | null
    verdict: Verdict | null
    projectId: string
    environment: ObservabilityEnvironment
    layer: MetricLayer | null
    operation: string | null
    /** Entrega a que a medição pertence: só com vínculo confirmado e exclusivo. `null` = fica no épico. */
    taskId: string | null
    window: { from: string; to: string }
    coverage: CoverageDto
    /** Fração das medições recebidas; `null` = não informado. */
    sampling: number | null
    approximate: boolean
    source: SourceId
    gaps: string[]
    evidenceId: string
    query: ObservabilityQuery
    view: FactView
}

export interface FactDto extends FactDraft {
    id: string
    collectedAt: string
}

export interface DeliveryScopeDto {
    taskId: string
    code: string
    title: string
    order: number
    /** Primeira entrada em produção; `null` = não publicada ou sem registro. */
    publishedAt: string | null
    /** Publicação mais recente que trouxe um PR da entrega. */
    lastPublishedAt: string | null
    releases: { id: string; label: string }[]
    /** Trechos em que a entrega esteve no ar: um rollback encerra um, uma nova publicação abre outro. */
    exposure: { from: string; to: string }[]
    project: { id: string; name: string } | null
    /** Pode entrar na análise? Sem isto, `reason` explica. */
    selectable: boolean
    reason: string | null
}

export type GapCode = "project" | "publication" | "time" | "link" | "shared" | "usage" | "sample" | "coverage" | "reference" | "source"
export interface EvidenceGapDto {
    code: GapCode
    message: string
}

/** O que a coleta sem IA encontrou para uma entrega (ou para o épico, com `taskId` nulo). */
export interface EvidenceCheckDto {
    taskId: string | null
    code: string | null
    title: string
    ready: boolean
    publishedAt: string | null
    hoursOnAir: number | null
    count: number
    coverage: CoverageDto | null
    operations: { operation: string; label: string }[]
    missing: EvidenceGapDto[]
}

export interface FindingDto {
    id: string
    title: string
    kind: FindingKind
    category: FindingCategory
    severity: Severity
    confidence: Confidence
    confidenceReason: string
    /** Ajuste feito pelo Opex (confiança reduzida ou atribuição levada ao épico). */
    adjustments: string[]
    taskId: string | null
    code: string | null
    impact: string
    /** O que os dados mostram, escrito pelo Opex: uma frase por fato citado. */
    statements: string[]
    facts: string[]
    hypotheses: string[]
    counterEvidence: { text: string; facts: string[] }[]
}

/** Medição de uma operação num período, guardada na análise: a original da E05 expira. */
export interface LevelDto {
    count: number
    attempts: number
    errors: number
    averageMs: number | null
    p50Ms: number | null
    p95Ms: number | null
    sampling: number | null
    coverage: CoverageDto
    from: string
    to: string
    /** Horas efetivamente no ar entre `from` e `to`, sem os trechos em que saiu; `null` = desconhecido. */
    hours: number | null
}

/** Linha de base de uma operação avaliada: o período anterior e o analisado. */
export interface OperationBaseline {
    taskId: string | null
    projectId: string
    operation: string
    label: string
    layer: MetricLayer
    before: LevelDto | null
    after: LevelDto
}

export type ComparedMetric = "error_rate" | "average" | "p50" | "p95"

export interface MeasureComparisonDto {
    projectId: string
    operation: string
    label: string
    metric: ComparedMetric
    /** Antes do problema; `null` = nível desconhecido. */
    before: LevelDto | null
    /** Quando o achado foi feito. */
    problem: LevelDto
    /** Depois da correção; `null` = sem leitura. */
    after: LevelDto | null
    /** Correções no ar durante todo o período medido: a medição só vale para elas. */
    corrections?: string[]
    result: ComparisonResult
    reason: string
}

/** Um achado com correção publicada, reavaliado nesta análise. */
export interface FindingComparisonDto {
    /** `<análise>:<achado>` de origem: a mesma em todas as reavaliações. */
    key: string
    signal: string
    runId: string
    findingId: string
    title: string
    severity: Severity
    taskId: string | null
    code: string | null
    corrections: { taskId: string; code: string; publishedAt: string }[]
    /** Período medido depois da correção, com as horas em que ela esteve no ar; `null` = não houve leitura. */
    window: { from: string; to: string; hours: number } | null
    /** Versões no ar no período: outras mudanças também podem ter influenciado. */
    releases: string[]
    result: ComparisonResult
    reason: string
    measures: MeasureComparisonDto[]
}

export interface RunTriggerDto {
    kind: RunTrigger
    /** Medições exigidas por operação nesta análise. */
    minSample: number
}

export interface ProposalDraft {
    /** Mesma sugestão para o mesmo alvo: evita repetir uma proposta aberta. */
    fingerprint: string
    title: string
    type: ProposalType
    taskId: string | null
    code: string | null
    findings: string[]
    impact: string
    risk: string
    effort: Effort
    expectedResult: string
    reassessment: string
    /** Alvo, tipo e operações citadas: reconhece a mesma sugestão com outro título. `null` = sem operação citada. */
    signalKey?: string | null
    /** Ausente ou `null` nas análises anteriores à OPE-278 ou quando o agente não a escreveu direito. */
    brief?: ProposalBrief | null
}

export interface ProposalDto extends ProposalDraft {
    id: string
    /** Primeira análise que fez a sugestão. */
    runId: string
    epicId: string
    status: ProposalStatus
    createdAt: string
    /** Análises posteriores que chegaram à mesma sugestão. */
    seenIn: string[]
    brief: ProposalBrief | null
    /** Identifica o texto e a análise de origem mostrados; toda decisão leva a versão vista. */
    version: string
    /** O texto atual é do dono. `outdated`: uma análise mais nova trouxe outro texto, que não o substituiu. */
    edited: { at: string; outdated: boolean } | null
    decision: { by: string; at: string; reason: string | null } | null
    /** Aprovação em andamento ou parada no meio. */
    operationKey: string | null
    /** Tarefa criada pela aprovação. */
    task: { id: string; code: string; title: string } | null
}

/** Proposta com tudo o que o painel mostra (OPE-278). */
export interface ProposalDetailDto extends ProposalDto {
    /** Análise a que os achados e fatos pertencem (a mais recente que chegou à sugestão). */
    sourceRunId: string
    evidence: { finding: FindingDto; facts: FactDto[] }[]
    /** Descrição da tarefa como será gravada e enviada à issue. */
    description: string
    /** Falta conteúdo: completar antes de aprovar. */
    incomplete: boolean
    /** Para onde a tarefa e a issue irão. */
    target: { projectId: string | null; projectName: string | null; repo: string | null }
    suggestedDependencies: { id: string; code: string; title: string }[]
    /** Tarefas do épico que podem ser marcadas como dependência. */
    dependencyOptions: { id: string; code: string; title: string }[]
}

export interface ProposalEditDto {
    content: ProposalContent
    at: Date
    by: { id: string; name: string }
}

/** De onde veio a tarefa aprovada, congelado na aprovação. Não é dependência. */
export interface ProposalOrigin {
    runId: string
    appVersion: string
    /** Entrega investigada; `null` = o épico. */
    taskId: string | null
    findings: string[]
    /** Versões publicadas que a análise examinou. */
    releases: string[]
}

export interface ReportDto {
    summary: string
    findings: FindingDto[]
    limitations: string[]
    /** O que não passou na validação, com o motivo. */
    discarded: { findings: number; proposals: number; reasons: string[] }
}

export interface HealthDecision {
    taskId: string
    /** `null` = sem evidência para mudar: o último resultado válido continua. */
    state: HealthResult | null
    reason: string
}

export interface HealthDto {
    taskId: string
    code: string
    title: string
    state: HealthState
    reason: string
    /** Último resultado válido. */
    result: { state: HealthResult; reason: string; runId: string; at: string; windowTo: string; /** "Estável" cujo período já venceu. */ expired: boolean } | null
    /** A tentativa mais recente não chegou a um resultado novo. */
    lastAttempt: { runId: string; status: RunStatus; at: string } | null
}

/** Saúde com a base em que o último resultado se apoia (OPE-278). */
export interface EpicHealthDto extends HealthDto {
    coverage: CoverageDto | null
    /** Do achado mais grave da entrega; `null` = resultado sem achado. */
    confidence: Confidence | null
}

/** Aba Saúde de uma entrega ou, na tarefa principal, o que vale só para o épico. */
export interface DeliveryHealthDto {
    /** `null` na tarefa principal: a saúde é de cada entrega. */
    health: EpicHealthDto | null
    /** Análise de onde vêm os achados e indicadores. */
    source: { runId: string; window: { from: string; to: string }; at: string } | null
    findings: { finding: FindingDto; facts: FactDto[] }[]
    indicators: FactDto[]
    /** O que faltou para avaliar na última análise. */
    missing: EvidenceGapDto[]
    history: { runId: string; status: RunStatus; state: HealthResult | null; reason: string; window: { from: string; to: string }; at: string }[]
    proposals: ProposalDto[]
    expiredFacts: Record<string, "partial" | "full">
}

export interface StageDto {
    id: RunStage
    startedAt: string | null
    finishedAt: string | null
    outcome: "ok" | "error" | "skipped" | null
}

export interface RunStepDto {
    at: string
    stage: RunStage
    kind: "info" | "read" | "model" | "warning" | "error"
    label: string
}

export interface UsageDto {
    inputTokens: number
    outputTokens: number
    cachedTokens: number
    reasoningTokens: number
    totalTokens: number
    steps: number
}

export interface RunCostDto {
    /** Preço de tabela dos tokens usados; `null` = sem preço conhecido. */
    tableUsd: number | null
    /** O que foi de fato cobrado; `null` = desconhecido (nunca é zero presumido). */
    effectiveUsd: number | null
    /** Informado pelo motor, sem confirmação de cobrança. */
    estimatedUsd: number | null
    note: string | null
}

/** Consumo e limites mostrados antes do disparo e congelados na análise. */
export interface ConsumptionDto {
    origin: string
    /** Cota conhecida da assinatura ou da conta. */
    quota: { state: "ok" | "exhausted" | "unknown"; message: string; windows: { label: string; percentUsed: number; resetsAt: string | null }[] }
    pricing: { known: boolean; message: string }
}

export interface FrozenConfigDto {
    source: ConfigSource
    settings: PrognosticSettings
    provider: string | null
    providerLabel: string
    model: string
    modelLabel: string
    variant: string | null
}

export interface EpicRefDto {
    id: string
    code: string
    title: string
    color: string
    icon: ColumnIcon
    status: EpicStatus
}

export interface RunSummaryDto {
    id: string
    epic: EpicRefDto
    status: RunStatus
    stage: RunStage
    message: string | null
    engine: PrognosticEngine
    model: string
    window: { from: string; to: string }
    deliveries: number
    findings: number | null
    proposals: number | null
    usage: UsageDto
    cost: RunCostDto
    author: string
    createdAt: string
    startedAt: string
    finishedAt: string | null
    retryOf: string | null
    trigger: RunTrigger
}

export interface RunDetailDto extends RunSummaryDto {
    /** Versão do Opex que executou. */
    appVersion: string
    scope: { whole: boolean; deliveries: DeliveryScopeDto[]; excluded: { taskId: string; code: string; title: string; reason: string }[] }
    previousFrom: string
    config: FrozenConfigDto
    consumption: ConsumptionDto
    stages: StageDto[]
    steps: RunStepDto[]
    checks: EvidenceCheckDto[]
    report: ReportDto | null
    facts: FactDto[]
    proposalsList: ProposalDto[]
    health: HealthDecision[]
    comparisons: FindingComparisonDto[]
    failedStage: RunStage | null
    /** Nova tentativa feita a partir desta. */
    retriedBy: string | null
    canCancel: boolean
    canRetry: boolean
    /** Fatos cujo original já expirou na E05, no todo ou em parte: vale a cópia. */
    expiredFacts: Record<string, "partial" | "full">
}

export interface RunListDto {
    items: RunSummaryDto[]
    total: number
    page: number
    pageSize: number
}

/** Um ciclo de evolução: a análise, as tarefas aprovadas dela e a análise que as reavaliou. */
export interface CycleDto {
    number: number
    runId: string
    trigger: RunTrigger
    startedAt: string
    window: { from: string; to: string }
    findings: number
    tasks: { id: string; code: string; title: string; delivered: boolean; /** Cancelada: não será entregue. */ cancelled: boolean }[]
    openProposals: number
    /** Análise que mediu as correções entregues, ou a seguinte quando não há correção; `null` = ciclo aberto. */
    nextRunId: string | null
    endedAt: string | null
    /** Reavaliação das correções deste ciclo. */
    comparisons: FindingComparisonDto[]
    /** Encerrado e sem nada pendente: pode aparecer recolhido no grafo. */
    settled: boolean
    durationMs: number | null
    cost: RunCostDto
}

export interface EngineCheckDto {
    ok: boolean
    /** Motivo acionável do bloqueio. */
    reason: string | null
}

export interface SettingsDto {
    settings: PrognosticSettings
    isDefault: boolean
    updatedAt: string | null
    check: EngineCheckDto
}

export interface EpicSettingsDto {
    epicId: string
    /** `null` = usa o padrão do agente. */
    override: PrognosticSettings | null
    inherited: PrognosticSettings
    updatedAt: string | null
}

export interface LinkCandidateDto extends AssociationDto {
    projectId: string
    /** A operação aparece em mais de uma entrega: mesmo confirmada, fica no épico. */
    shared: boolean
}

export interface PreviewDto {
    epic: EpicRefDto
    window: { from: string; to: string; previousFrom: string }
    deliveries: DeliveryScopeDto[]
    /** Entrega → as que dependem dela dentro do épico (P2). */
    dependents: Record<string, string[]>
    links: LinkCandidateDto[]
    settings: { source: Exclude<ConfigSource, "run">; settings: PrognosticSettings }
    activeRun: { id: string; status: RunStatus } | null
    /** Motivo que impede qualquer análise deste épico agora. */
    blocked: string | null
}

export interface EngineStatusDto extends EngineCheckDto {
    providerLabel: string
    modelLabel: string
    consumption: ConsumptionDto
    limits: PrognosticLimits
}

export interface PrognosticRunEvent {
    id: string
    epicId: string
    status: RunStatus
    stage: RunStage
}
