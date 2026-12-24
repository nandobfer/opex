import { Schema, model, models, type Model } from "mongoose"
import type { MappingVersion, Pause } from "@/features/observability/logic/mapping"

/** Coleções da observabilidade dos projetos (OPE-276, OPE-283). Ver aicontext/modules/observability.md. */

type Environment = "production" | "preview" | "development"

/** Por onde o cadastro foi alterado. */
export type ProjectChangeVia = "screen" | "agent" | "token" | "migration"

/** Projeto acompanhado: vínculos com as fontes e o mapeamento das métricas. Ver `ObservedProject`. */
export interface IObservabilityProject {
    /** Label `project` do Prometheus. Imutável: horas, versões, operações, vínculos e concessões apontam para ela. */
    _id: string
    name: string
    /** Site do Umami. A leitura usa só o `id`; nome e domínio são os últimos vistos, para exibição. */
    website: { id: string; name: string; domain: string } | null
    /** Domínio a procurar enquanto não há site (migração). Some quando o site é encontrado ou escolhido. */
    websiteHint: string | null
    environmentId: string | null
    /** Desde quando o ambiente vale; nulo = desde o primeiro deploy guardado. */
    environmentSince: Date | null
    /** `dono/nome` no GitHub. */
    repository: string | null
    /** Versões do mapeamento: cada hora é lida com a que valia nela. Vazia = sem métricas próprias. */
    mappings: MappingVersion[]
    /** Nome e funcionalidade exibidos, por operação (`grupo.valor`). Valem para todo o histórico. */
    operations: { operation: string; feature: string; label: string }[]
    features: { id: string; label: string }[]
    /** Operações do SDK encontradas no Prometheus, preenchido pela rotina. `since`: a partir daí a métrica é esperada. */
    sdk: { since: Date; operations: { value: string; feature: string }[] } | null
    /** Repositórios anteriores: as versões publicadas a partir deles continuam com as entregas de lá. */
    pastRepositories: string[]
    /** Quando a rotina gravou as primeiras horas. A partir daí uma mudança de mapeamento só vale da hora corrente em diante. */
    historyAt: Date | null
    /** Períodos arquivados. */
    pauses: Pause[]
    archivedAt: Date | null
    /** Sobe a cada edição do cadastro (não com o que a rotina preenche). */
    version: number
    createdAt: Date
    updatedAt: Date
    updatedBy: { id: string; name: string; via: ProjectChangeVia }
}

const ObservabilityProjectSchema = new Schema<IObservabilityProject>(
    {
        _id: { type: String, required: true },
        name: { type: String, required: true },
        website: { type: Schema.Types.Mixed, default: null },
        websiteHint: { type: String, default: null },
        environmentId: { type: String, default: null },
        environmentSince: { type: Date, default: null },
        repository: { type: String, default: null },
        mappings: { type: Schema.Types.Mixed, default: () => [] },
        operations: { type: Schema.Types.Mixed, default: () => [] },
        features: { type: Schema.Types.Mixed, default: () => [] },
        sdk: { type: Schema.Types.Mixed, default: null },
        pastRepositories: { type: [String], default: [] },
        historyAt: { type: Date, default: null },
        pauses: { type: Schema.Types.Mixed, default: () => [] },
        archivedAt: { type: Date, default: null },
        version: { type: Number, required: true },
        createdAt: { type: Date, required: true },
        updatedAt: { type: Date, required: true },
        updatedBy: { type: Schema.Types.Mixed, required: true },
    },
    { collection: "observability_projects", versionKey: false, minimize: false },
)

/** Medições de uma operação no trecho. Nome e funcionalidade saem do cadastro do projeto na leitura. */
export interface IObservabilityRow {
    operation: string
    layer: "operation" | "request"
    count: number
    /** Total sem a amostragem do SDK; ausente = igual a `count`. */
    estimated?: number
    ok: number
    cancelled: number
    errors: Record<string, number>
    timed: number
    totalMs: number
    buckets: number[] | null
    limits: number[] | null
}

/** Parte de uma hora em que uma versão esteve no ar. */
export interface IObservabilitySegment {
    startAt: Date
    endAt: Date
    releaseId: string | null
    /** Fração do trecho com as métricas coletadas (0 a 1). */
    coverage: number
    /** Métricas que não apareceram com o alvo respondendo. */
    missing: string[]
    /** Só operações com medições. */
    rows: IObservabilityRow[]
}

/** Uma hora fechada. Os trechos ficam no mesmo documento: refazer a hora troca todos de uma vez, sem leitura pela metade. */
export interface IObservabilityHour {
    /** `projeto|ambiente|hora`: gravar de novo substitui, nunca soma. */
    _id: string
    project: string
    environment: Environment
    hour: Date
    /** Maior cobertura entre os trechos; zero = hora sem coleta. */
    coverage: number
    segments: IObservabilitySegment[]
    computedAt: Date
    expiresAt: Date
}

const ObservabilityHourSchema = new Schema<IObservabilityHour>(
    {
        _id: { type: String, required: true },
        project: { type: String, required: true },
        environment: { type: String, required: true },
        hour: { type: Date, required: true },
        coverage: { type: Number, required: true },
        segments: { type: Schema.Types.Mixed, required: true },
        computedAt: { type: Date, required: true },
        expiresAt: { type: Date, required: true },
    },
    { collection: "observability_hours", versionKey: false, minimize: false },
)
ObservabilityHourSchema.index({ project: 1, environment: 1, hour: 1 })
ObservabilityHourSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

/** Versão que esteve no ar. Cópia própria: `environment_deploys` expira em 90 dias. */
export interface IObservabilityRelease {
    /** `projeto|ambiente|releaseId`. */
    _id: string
    project: string
    environment: Environment
    /** Build do Opex ou commit do deploy. */
    releaseId: string
    version: string | null
    commit: string | null
    starts: Date[]
    source: "telemetry" | "deploy"
    expiresAt: Date
}

const ObservabilityReleaseSchema = new Schema<IObservabilityRelease>(
    {
        _id: { type: String, required: true },
        project: { type: String, required: true },
        environment: { type: String, required: true },
        releaseId: { type: String, required: true },
        version: { type: String, default: null },
        commit: { type: String, default: null },
        starts: { type: [Date], default: [] },
        source: { type: String, required: true },
        expiresAt: { type: Date, required: true },
    },
    { collection: "observability_releases", versionKey: false },
)
ObservabilityReleaseSchema.index({ project: 1, environment: 1 })
ObservabilityReleaseSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

/** Commits que mudaram entre duas versões. Um par de commits não muda: basta uma consulta com sucesso ao GitHub. */
export interface IObservabilityDiff {
    /** `projeto|base..head`; base vazia = histórico recente da primeira versão conhecida. */
    _id: string
    project: string
    state: "ok" | "failed"
    added: string[]
    removed: string[]
    /** A lista do GitHub foi cortada pelo limite. */
    truncated: boolean
    message: string | null
    attempts: number
    checkedAt: Date
    expiresAt: Date
}

const ObservabilityDiffSchema = new Schema<IObservabilityDiff>(
    {
        _id: { type: String, required: true },
        project: { type: String, required: true, index: true },
        state: { type: String, required: true },
        added: { type: [String], default: [] },
        removed: { type: [String], default: [] },
        truncated: { type: Boolean, default: false },
        message: { type: String, default: null },
        attempts: { type: Number, default: 0 },
        checkedAt: { type: Date, required: true },
        expiresAt: { type: Date, required: true },
    },
    { collection: "observability_diffs", versionKey: false },
)
ObservabilityDiffSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

/** Operação já medida: alimenta os filtros e diz em qual versão ela apareceu. */
export interface IObservabilityOperation {
    /** `projeto|ambiente|operação`. */
    _id: string
    project: string
    environment: Environment
    operation: string
    firstSeenAt: Date
    /** Versão no ar na primeira medição. */
    firstReleaseId: string | null
    lastSeenAt: Date
    expiresAt: Date
}

const ObservabilityOperationSchema = new Schema<IObservabilityOperation>(
    {
        _id: { type: String, required: true },
        project: { type: String, required: true },
        environment: { type: String, required: true },
        operation: { type: String, required: true },
        firstSeenAt: { type: Date, required: true },
        firstReleaseId: { type: String, default: null },
        lastSeenAt: { type: Date, required: true },
        expiresAt: { type: Date, required: true },
    },
    { collection: "observability_operations", versionKey: false },
)
ObservabilityOperationSchema.index({ project: 1, environment: 1 })
ObservabilityOperationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export interface IOperationLinkEvent {
    at: Date
    action: "confirmed" | "rejected" | "removed"
    by: string
}

/** Decisão do dono sobre uma operação pertencer a uma entrega. Hipóteses não são gravadas. */
export interface IOperationLink {
    /** `projeto|operação|tarefa`. */
    _id: string
    project: string
    operation: string
    taskId: string
    /** Nulo = decisão desfeita; o histórico continua. */
    state: "confirmed" | "rejected" | null
    origin: "manual" | "hypothesis"
    validFrom: Date | null
    validTo: Date | null
    history: IOperationLinkEvent[]
    updatedAt: Date
}

const OperationLinkSchema = new Schema<IOperationLink>(
    {
        _id: { type: String, required: true },
        project: { type: String, required: true },
        operation: { type: String, required: true },
        taskId: { type: String, required: true, index: true },
        state: { type: String, default: null },
        origin: { type: String, required: true },
        validFrom: { type: Date, default: null },
        validTo: { type: Date, default: null },
        history: { type: [new Schema<IOperationLinkEvent>({ at: { type: Date, required: true }, action: { type: String, required: true }, by: { type: String, required: true } }, { _id: false })], default: [] },
        updatedAt: { type: Date, required: true },
    },
    { collection: "operation_links", versionKey: false },
)
OperationLinkSchema.index({ project: 1, state: 1, operation: 1, taskId: 1 })

/** Ocorrência individual, só com valores fechados: sem mensagem, endereço, identificador ou conteúdo. */
export interface IObservabilityEvidence {
    project: string
    environment: Environment
    at: Date
    hour: Date
    operation: string
    kind: "error" | "slow"
    errorType: string | null
    status: number | null
    durationMs: number
    releaseId: string | null
    /** Referência da linha de log. */
    ref: string | null
    expiresAt: Date
}

const ObservabilityEvidenceSchema = new Schema<IObservabilityEvidence>(
    {
        project: { type: String, required: true },
        environment: { type: String, required: true },
        at: { type: Date, required: true },
        hour: { type: Date, required: true },
        operation: { type: String, required: true },
        kind: { type: String, required: true },
        errorType: { type: String, default: null },
        status: { type: Number, default: null },
        durationMs: { type: Number, required: true },
        releaseId: { type: String, default: null },
        ref: { type: String, default: null },
        expiresAt: { type: Date, required: true },
    },
    { collection: "observability_evidence", versionKey: false },
)
ObservabilityEvidenceSchema.index({ project: 1, environment: 1, at: -1 })
ObservabilityEvidenceSchema.index({ environment: 1, hour: 1 })
ObservabilityEvidenceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export interface IObservabilitySignal {
    state: "ok" | "partial" | "missing" | "unavailable" | "unchecked"
    message: string
    checkedAt: Date | null
}

/** Andamento da consolidação e a última situação das fontes de um projeto. */
export interface IObservabilityState {
    /** `projeto|ambiente`. */
    _id: string
    project: string
    environment: Environment
    /** `false`: alvo do Prometheus sem cadastro no Opex. */
    mapped: boolean
    /** Tudo antes disto está em `observability_hours` ou em `gaps`. */
    consolidatedUntil: Date | null
    lastRunAt: Date | null
    lastError: string | null
    /** Trechos que o Prometheus apagou antes da consolidação. */
    gaps: { from: Date; to: Date }[]
    prometheus: IObservabilitySignal | null
    umami: IObservabilitySignal | null
}

const ObservabilityStateSchema = new Schema<IObservabilityState>(
    {
        _id: { type: String, required: true },
        project: { type: String, required: true },
        environment: { type: String, required: true },
        mapped: { type: Boolean, default: true },
        consolidatedUntil: { type: Date, default: null },
        lastRunAt: { type: Date, default: null },
        lastError: { type: String, default: null },
        gaps: { type: [new Schema({ from: { type: Date, required: true }, to: { type: Date, required: true } }, { _id: false })], default: [] },
        prometheus: { type: Schema.Types.Mixed, default: null },
        umami: { type: Schema.Types.Mixed, default: null },
    },
    { collection: "observability_state", versionKey: false },
)

/** Acesso temporário de um agente no host (OpenCode) a uma parte dos dados. O segredo só existe como hash. */
export interface IObservabilityGrant {
    _id: string
    secretHash: string
    projects: string[]
    environments: Environment[]
    from: Date
    to: Date
    issuedBy: string
    createdAt: Date
    revokedAt: Date | null
    expiresAt: Date
}

const ObservabilityGrantSchema = new Schema<IObservabilityGrant>(
    {
        _id: { type: String, required: true },
        secretHash: { type: String, required: true },
        projects: { type: [String], required: true },
        environments: { type: [String], required: true },
        from: { type: Date, required: true },
        to: { type: Date, required: true },
        issuedBy: { type: String, required: true },
        createdAt: { type: Date, required: true },
        revokedAt: { type: Date, default: null },
        expiresAt: { type: Date, required: true },
    },
    { collection: "observability_grants", versionKey: false },
)
ObservabilityGrantSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export const ObservabilityProject: Model<IObservabilityProject> = (models.ObservabilityProject as Model<IObservabilityProject>) || model<IObservabilityProject>("ObservabilityProject", ObservabilityProjectSchema)
export const ObservabilityHour: Model<IObservabilityHour> = (models.ObservabilityHour as Model<IObservabilityHour>) || model<IObservabilityHour>("ObservabilityHour", ObservabilityHourSchema)
export const ObservabilityRelease: Model<IObservabilityRelease> = (models.ObservabilityRelease as Model<IObservabilityRelease>) || model<IObservabilityRelease>("ObservabilityRelease", ObservabilityReleaseSchema)
export const ObservabilityDiff: Model<IObservabilityDiff> = (models.ObservabilityDiff as Model<IObservabilityDiff>) || model<IObservabilityDiff>("ObservabilityDiff", ObservabilityDiffSchema)
export const ObservabilityOperation: Model<IObservabilityOperation> = (models.ObservabilityOperation as Model<IObservabilityOperation>) || model<IObservabilityOperation>("ObservabilityOperation", ObservabilityOperationSchema)
export const OperationLink: Model<IOperationLink> = (models.OperationLink as Model<IOperationLink>) || model<IOperationLink>("OperationLink", OperationLinkSchema)
export const ObservabilityEvidence: Model<IObservabilityEvidence> = (models.ObservabilityEvidence as Model<IObservabilityEvidence>) || model<IObservabilityEvidence>("ObservabilityEvidence", ObservabilityEvidenceSchema)
export const ObservabilityState: Model<IObservabilityState> = (models.ObservabilityState as Model<IObservabilityState>) || model<IObservabilityState>("ObservabilityState", ObservabilityStateSchema)
export const ObservabilityGrant: Model<IObservabilityGrant> = (models.ObservabilityGrant as Model<IObservabilityGrant>) || model<IObservabilityGrant>("ObservabilityGrant", ObservabilityGrantSchema)
