import { Schema, model, models, type Model } from "mongoose"
import type { EpicExecutionMode } from "./Epic"

/**
 * Execução dos épicos (OPE-274), ver `aicontext/modules/epics.md`:
 * - `epic_dispatches`: um registro por encaminhamento de uma entrega à fila da central. É o que distingue a tarefa posta na
 *   fila pelo épico da que o dono arrastou: a pausa e o limite do épico só valem para a primeira;
 * - `epic_execution_metrics`: contadores por hora das decisões de orquestração, sem ids nem textos;
 * - `epic_hold_observations`: o que segurava cada entrega em cada observação, guardado por mais 7 dias depois de contado;
 * - `epic_hold_ledgers`: um documento por épico com as esperas já contadas e o que falta somar nos contadores.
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

/** O que segurava as entregas de um épico num instante. O conteúdo nunca muda: a ordem vem do horário, não da gravação. */
export interface IEpicHoldObservation {
    /** Sorteado na observação: repetir a gravação não duplica. */
    _id: string
    epicId: string
    at: Date
    /** Desempate no mesmo instante. */
    seq: number
    /** Dimensões de quem observou; `null` = o épico foi excluído, e as esperas somem sem contar. */
    origin: (Pick<EpicMetricKey, "environment" | "version"> & { mode: EpicExecutionMode }) | null
    /** Motivo por entrega. */
    reasons: Record<string, string>
    /** Quantas entregas esperavam. */
    waiting: number
    /** Já entrou na conta: fica guardada para refazê-la se outra do mesmo período chegar atrasada. */
    counted: boolean
}

const EpicHoldObservationSchema = new Schema<IEpicHoldObservation>(
    {
        _id: { type: String, required: true },
        epicId: { type: String, required: true },
        at: { type: Date, required: true },
        seq: { type: Number, required: true },
        origin: { type: Schema.Types.Mixed, default: null },
        reasons: { type: Schema.Types.Mixed, default: {} },
        waiting: { type: Number, default: 0 },
        counted: { type: Boolean, default: false },
    },
    { collection: "epic_hold_observations", versionKey: false, minimize: false },
)
EpicHoldObservationSchema.index({ epicId: 1, at: 1 })
EpicHoldObservationSchema.index({ counted: 1, at: 1 })
EpicHoldObservationSchema.index({ at: 1 }, { expireAfterSeconds: RETENTION_SECONDS })

/** O que segura uma entrega e desde quando. */
export interface IEpicHold {
    reason: string
    since: Date
}

/** Esperas iguais que começaram ou terminaram e ainda não entraram no contador. Negativa quando corrige o que já foi somado. */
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
    /** Horário da última observação contada. */
    at: Date | null
    /** Situação antes da observação mais antiga ainda guardada: é de onde a conta é refeita. */
    base: { at: Date | null; holds: Record<string, IEpicHold> }
    /** Últimas observações contadas: a que uma queda deixar sem a marca de contada não conta de novo. */
    folded: string[]
    /** Por entrega. */
    holds: Record<string, IEpicHold>
    /** Quantas entregas esperam. */
    waiting: number
    counts: IEpicHoldCount[]
}

const EpicHoldLedgerSchema = new Schema<IEpicHoldLedger>(
    {
        _id: { type: String, required: true },
        rev: { type: String, required: true },
        at: { type: Date, default: null },
        base: { type: Schema.Types.Mixed, default: () => ({ at: null, holds: {} }) },
        folded: { type: [String], default: [] },
        holds: { type: Schema.Types.Mixed, default: {} },
        waiting: { type: Number, default: 0 },
        counts: { type: [Schema.Types.Mixed] as unknown as IEpicHoldCount[], default: [] },
    },
    { collection: "epic_hold_ledgers", versionKey: false, minimize: false },
)

if (process.env.NODE_ENV === "development") {
    for (const name of ["EpicDispatch", "EpicExecutionMetric", "EpicHoldObservation", "EpicHoldLedger"]) delete models[name]
}

export const EpicDispatch: Model<IEpicDispatch> = (models.EpicDispatch as Model<IEpicDispatch>) || model<IEpicDispatch>("EpicDispatch", EpicDispatchSchema)
export const EpicExecutionMetric: Model<IEpicExecutionMetric> = (models.EpicExecutionMetric as Model<IEpicExecutionMetric>) || model<IEpicExecutionMetric>("EpicExecutionMetric", EpicExecutionMetricSchema)
export const EpicHoldObservation: Model<IEpicHoldObservation> = (models.EpicHoldObservation as Model<IEpicHoldObservation>) || model<IEpicHoldObservation>("EpicHoldObservation", EpicHoldObservationSchema)
export const EpicHoldLedger: Model<IEpicHoldLedger> = (models.EpicHoldLedger as Model<IEpicHoldLedger>) || model<IEpicHoldLedger>("EpicHoldLedger", EpicHoldLedgerSchema)
