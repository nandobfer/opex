import { Schema, model, models, type Model } from "mongoose"
import type { TelemetryEnvironment, TelemetryErrorType, TelemetryOutcome, TelemetryRejection, TelemetrySide } from "@nandobfer/integracoes/telemetria"

/** Coleções da telemetria (OPE-275). Ver aicontext/modules/telemetry.md. */

/** Contadores por hora: medições de uma operação ou o que a própria coleta perdeu (`transport`). */
export interface ITelemetryRollup {
    /** Dimensões concatenadas: cada combinação tem um documento por hora. */
    _id: string
    kind: "operation" | "transport"
    environment: TelemetryEnvironment
    hour: Date
    version?: string | null
    buildId?: string | null
    operation?: string
    side?: TelemetrySide
    outcome?: TelemetryOutcome
    errorType?: TelemetryErrorType | null
    count?: number
    estimated?: number
    totalMs?: number
    /** Contagem por faixa de `TELEMETRY_BUCKETS`, pelo índice. */
    buckets?: Record<string, number>
    batches?: number
    dropped?: number
    failed?: number
    /** Medições em lotes que o servidor recusou. */
    refused?: number
    sends?: number
    sendMs?: number
    /** Lotes recusados e a divisão por motivo. */
    rejected?: number
    rejectedBy?: Partial<Record<TelemetryRejection, number>>
    limited?: number
    lastAt: Date
    expiresAt: Date
}

const number = { type: Number }
const TelemetryRollupSchema = new Schema<ITelemetryRollup>(
    {
        _id: { type: String, required: true },
        kind: { type: String, required: true },
        environment: { type: String, required: true },
        hour: { type: Date, required: true },
        version: { type: String },
        buildId: { type: String },
        operation: { type: String },
        side: { type: String },
        outcome: { type: String },
        errorType: { type: String },
        count: number,
        estimated: number,
        totalMs: number,
        buckets: { type: Schema.Types.Mixed },
        batches: number,
        dropped: number,
        failed: number,
        refused: number,
        sends: number,
        sendMs: number,
        rejected: number,
        rejectedBy: { type: Schema.Types.Mixed },
        limited: number,
        lastAt: { type: Date, required: true },
        expiresAt: { type: Date, required: true },
    },
    { collection: "telemetry_rollups", versionKey: false },
)
TelemetryRollupSchema.index({ environment: 1, hour: 1 })
TelemetryRollupSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

/** Até onde os contadores de um ambiente estão gravados por inteiro. */
export interface ITelemetryFlush {
    /** Ambiente. */
    _id: TelemetryEnvironment
    /** Avança só quando tudo o que foi medido até aqui entrou em `telemetry_rollups`. */
    savedUntil: Date
}

const TelemetryFlushSchema = new Schema<ITelemetryFlush>({ _id: { type: String, required: true }, savedUntil: { type: Date, required: true } }, { collection: "telemetry_flushes", versionKey: false })

/** Trecho em que um processo pode ter terminado com contadores na memória: da última gravação confirmada ao início do seguinte. */
export interface ITelemetryLoss {
    /** `ambiente|início`: repetir o registro do mesmo trecho não o duplica. */
    _id: string
    environment: TelemetryEnvironment
    from: Date
    to: Date
    expiresAt: Date
}

const TelemetryLossSchema = new Schema<ITelemetryLoss>(
    {
        _id: { type: String, required: true },
        environment: { type: String, required: true },
        from: { type: Date, required: true },
        to: { type: Date, required: true },
        expiresAt: { type: Date, required: true },
    },
    { collection: "telemetry_losses", versionKey: false },
)
TelemetryLossSchema.index({ environment: 1, to: 1 })
TelemetryLossSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

/** Versão executada num ambiente. */
export interface ITelemetryRelease {
    /** `ambiente|build`. */
    _id: string
    environment: TelemetryEnvironment
    version: string | null
    buildId: string
    commit: string | null
    /** Primeiro início. */
    startedAt: Date
    lastStartedAt: Date
    /** Inícios de processo: definem os intervalos em que a versão esteve no ar, inclusive depois de voltar a uma anterior. */
    starts?: Date[]
    expiresAt: Date
}

const TelemetryReleaseSchema = new Schema<ITelemetryRelease>(
    {
        _id: { type: String, required: true },
        environment: { type: String, required: true },
        version: { type: String, default: null },
        buildId: { type: String, required: true },
        commit: { type: String, default: null },
        startedAt: { type: Date, required: true },
        lastStartedAt: { type: Date, required: true },
        starts: { type: [Date], default: [] },
        expiresAt: { type: Date, required: true },
    },
    { collection: "telemetry_releases", versionKey: false },
)
TelemetryReleaseSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

/** Operações que cada ambiente sabe medir. */
export interface ITelemetryCatalog {
    /** `ambiente|operação`. */
    _id: string
    environment: TelemetryEnvironment
    operation: string
    feature: string
    side: TelemetrySide
    label: string
    /** Evento do Umami da mesma operação. */
    event: string | null
    /** Build que registrou a operação pela última vez. */
    buildId: string | null
    updatedAt: Date
}

const TelemetryCatalogSchema = new Schema<ITelemetryCatalog>(
    {
        _id: { type: String, required: true },
        environment: { type: String, required: true },
        operation: { type: String, required: true },
        feature: { type: String, required: true },
        side: { type: String, required: true },
        label: { type: String, required: true },
        event: { type: String, default: null },
        buildId: { type: String, default: null },
        updatedAt: { type: Date, required: true },
    },
    { collection: "telemetry_catalog", versionKey: false },
)

/** Contagem de uma operação no Prometheus. */
export interface PrometheusOperationCount {
    operation: string
    count: number
    errors: number
}

export interface UmamiEventCount {
    name: string
    count: number
}

/** O que cada fonte sabe de um projeto. Uma fonte fora do ar não apaga a última leitura. */
export interface ITelemetryProject {
    _id: string
    name: string
    prometheus?: { up: boolean; lastScrapeAt: Date | null; sdk: boolean; enabled: boolean | null; operations: PrometheusOperationCount[]; releases: { buildId: string | null; operations: PrometheusOperationCount[] }[]; checkedAt: Date } | null
    umami?: { websiteId: string; domain: string | null; pageviews: number; events: UmamiEventCount[]; releases: { buildId: string; events: UmamiEventCount[] }[]; checkedAt: Date } | null
}

const TelemetryProjectSchema = new Schema<ITelemetryProject>(
    {
        _id: { type: String, required: true },
        name: { type: String, required: true },
        prometheus: { type: Schema.Types.Mixed, default: null },
        umami: { type: Schema.Types.Mixed, default: null },
    },
    { collection: "telemetry_projects", versionKey: false },
)

/** Resultado da última verificação de uma fonte externa. */
export interface ITelemetrySource {
    /** `ambiente|fonte`: a prévia não alcança a mesma rede da produção. */
    _id: string
    /** `ok` = a fonte respondeu; não diz se há sinais. */
    state: "ok" | "denied" | "transport" | "unconfigured"
    message: string | null
    checkedAt: Date
}

const TelemetrySourceSchema = new Schema<ITelemetrySource>(
    {
        _id: { type: String, required: true },
        state: { type: String, required: true },
        message: { type: String, default: null },
        checkedAt: { type: Date, required: true },
    },
    { collection: "telemetry_sources", versionKey: false },
)

export const TelemetryRollup: Model<ITelemetryRollup> = (models.TelemetryRollup as Model<ITelemetryRollup>) || model<ITelemetryRollup>("TelemetryRollup", TelemetryRollupSchema)
export const TelemetryFlush: Model<ITelemetryFlush> = (models.TelemetryFlush as Model<ITelemetryFlush>) || model<ITelemetryFlush>("TelemetryFlush", TelemetryFlushSchema)
export const TelemetryLoss: Model<ITelemetryLoss> = (models.TelemetryLoss as Model<ITelemetryLoss>) || model<ITelemetryLoss>("TelemetryLoss", TelemetryLossSchema)
export const TelemetryRelease: Model<ITelemetryRelease> = (models.TelemetryRelease as Model<ITelemetryRelease>) || model<ITelemetryRelease>("TelemetryRelease", TelemetryReleaseSchema)
export const TelemetryCatalog: Model<ITelemetryCatalog> = (models.TelemetryCatalog as Model<ITelemetryCatalog>) || model<ITelemetryCatalog>("TelemetryCatalog", TelemetryCatalogSchema)
export const TelemetryProject: Model<ITelemetryProject> = (models.TelemetryProject as Model<ITelemetryProject>) || model<ITelemetryProject>("TelemetryProject", TelemetryProjectSchema)
export const TelemetrySource: Model<ITelemetrySource> = (models.TelemetrySource as Model<ITelemetrySource>) || model<ITelemetrySource>("TelemetrySource", TelemetrySourceSchema)
