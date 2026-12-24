import { Schema, model, models, type Model } from "mongoose"

/**
 * Execução dos épicos (OPE-274), ver `aicontext/modules/epics.md`:
 * - `epic_dispatches`: um registro por encaminhamento de uma entrega à fila da central. É o que distingue a tarefa posta na
 *   fila pelo épico da que o dono arrastou: a pausa e o limite do épico só valem para a primeira;
 * - `epic_execution_metrics`: contadores por hora das decisões de orquestração, sem ids nem textos;
 * - `epic_hold_ledgers`: um documento por épico com o que segura cada entrega e o que falta somar nos contadores.
 */

export type EpicDispatchOrigin = "automatic" | "selection"
export type EpicDispatchStatus = "queued" | "started" | "withdrawn" | "failed" | "cancelled"

export interface IEpicDispatch {
    epicId: string
    taskId: string
    /** Execução automática que encaminhou; `null` na seleção do dono. */
    runId: string | null
    cycle: number
    origin: EpicDispatchOrigin
    status: EpicDispatchStatus
    /** Coluna da fila usada: trocar a coluna na central não conta como retirada pelo dono. */
    queueColumn: string
    /** Coluna de onde o card saiu: é para onde ele volta se o encaminhamento for cancelado. */
    fromColumn: string | null
    /** Quando o card chegou à coluna da fila; `null` = o registro existe, mas o card ainda não foi movido. */
    placedAt: Date | null
    /** Um processo está movendo o card até este instante. */
    placingUntil: Date | null
    attempts: number
    /** Só depois deste instante uma nova tentativa de abrir a mesa é feita. */
    nextAttemptAt: Date | null
    /** Categoria limitada (`HOLD_REASONS` e `DISPATCH_END_REASONS`), nunca texto livre. */
    reason: string | null
    workbenchId: string | null
    actorId: string
    endedAt: Date | null
    createdAt: Date
    updatedAt: Date
}

const EpicDispatchSchema = new Schema<IEpicDispatch>(
    {
        epicId: { type: String, required: true },
        taskId: { type: String, required: true },
        runId: { type: String, default: null },
        cycle: { type: Number, default: 1 },
        origin: { type: String, required: true },
        status: { type: String, required: true },
        queueColumn: { type: String, required: true },
        fromColumn: { type: String, default: null },
        placedAt: { type: Date, default: null },
        placingUntil: { type: Date, default: null },
        attempts: { type: Number, default: 0 },
        nextAttemptAt: { type: Date, default: null },
        reason: { type: String, default: null },
        workbenchId: { type: String, default: null },
        actorId: { type: String, required: true },
        endedAt: { type: Date, default: null },
    },
    { collection: "epic_dispatches", versionKey: false, timestamps: true },
)
// Um só encaminhamento pendente por tarefa, mesmo com dois processos encaminhando ao mesmo tempo.
EpicDispatchSchema.index({ taskId: 1 }, { unique: true, partialFilterExpression: { status: "queued" } })
EpicDispatchSchema.index({ epicId: 1, createdAt: -1 })

const RETENTION_SECONDS = 90 * 24 * 60 * 60

export interface IEpicExecutionMetric {
    /** Dimensões concatenadas: cada combinação tem um documento por hora. */
    _id: string
    hour: Date
    environment: "production" | "preview" | "development"
    /** Build do Opex (versão e horário), sem o commit: a versão sozinha se repete entre deploys. `null` = desconhecido. */
    version: string | null
    mode: string
    event: string
    reason: string
    count: number
    totalMs: number
    /** Contagens de espera já somadas (`IEpicHoldCount.id`, aleatório): impede somar de novo depois de uma queda. */
    receipts?: string[]
}

/** O que identifica um contador. */
export type EpicMetricKey = Omit<IEpicExecutionMetric, "count" | "totalMs" | "receipts">

const EpicExecutionMetricSchema = new Schema<IEpicExecutionMetric>(
    {
        _id: { type: String, required: true },
        hour: { type: Date, required: true },
        environment: { type: String, required: true },
        version: { type: String, default: null },
        mode: { type: String, required: true },
        event: { type: String, required: true },
        reason: { type: String, required: true },
        count: { type: Number, default: 0 },
        totalMs: { type: Number, default: 0 },
        receipts: { type: [String], default: undefined },
    },
    { collection: "epic_execution_metrics", versionKey: false },
)
EpicExecutionMetricSchema.index({ hour: 1 }, { expireAfterSeconds: RETENTION_SECONDS })

/** O que segura uma entrega e desde quando. */
export interface IEpicHold {
    reason: string
    since: Date
}

/** Esperas iguais que começaram ou terminaram e ainda não entraram no contador. */
export interface IEpicHoldCount {
    /** Recibo no contador: somar de novo a mesma contagem não muda nada. */
    id: string
    /** Contador fixado na hora da mudança: outro deploy ou outra hora não o trocam na repetição. */
    metric: EpicMetricKey
    count: number
    durationMs: number
    /** Já enviada ao contador: não recebe mais nada. */
    sealed: boolean
}

export interface IEpicHoldLedger {
    /** Tarefa principal do épico. */
    _id: string
    /** Muda a cada gravação. */
    rev: string
    /** Muda só quando as esperas são observadas de novo. */
    observed: string
    /** Por entrega. */
    holds: Record<string, IEpicHold>
    /** Quantas entregas esperam. */
    waiting: number
    counts: IEpicHoldCount[]
    /** Última tentativa de somar: o registro que falha vai para o fim da fila. */
    triedAt: Date
}

const EpicHoldLedgerSchema = new Schema<IEpicHoldLedger>(
    {
        _id: { type: String, required: true },
        rev: { type: String, required: true },
        observed: { type: String, required: true },
        holds: { type: Schema.Types.Mixed, default: {} },
        waiting: { type: Number, default: 0 },
        counts: { type: [Schema.Types.Mixed] as unknown as IEpicHoldCount[], default: [] },
        triedAt: { type: Date, required: true },
    },
    { collection: "epic_hold_ledgers", versionKey: false, minimize: false },
)

if (process.env.NODE_ENV === "development") {
    for (const name of ["EpicDispatch", "EpicExecutionMetric", "EpicHoldLedger"]) delete models[name]
}

export const EpicDispatch: Model<IEpicDispatch> = (models.EpicDispatch as Model<IEpicDispatch>) || model<IEpicDispatch>("EpicDispatch", EpicDispatchSchema)
export const EpicExecutionMetric: Model<IEpicExecutionMetric> = (models.EpicExecutionMetric as Model<IEpicExecutionMetric>) || model<IEpicExecutionMetric>("EpicExecutionMetric", EpicExecutionMetricSchema)
export const EpicHoldLedger: Model<IEpicHoldLedger> = (models.EpicHoldLedger as Model<IEpicHoldLedger>) || model<IEpicHoldLedger>("EpicHoldLedger", EpicHoldLedgerSchema)
