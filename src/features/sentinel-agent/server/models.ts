import { Schema, model, models, type Model, type Types } from "mongoose"
import { dbConnect } from "@/lib/db"
import type { CalibrationState, DeviationMode, EvaluationState, ReviewOutcome, TriageOutcome } from "../constants"
import type { CalibrationStartInput } from "../schemas"
import type { CalibrationReport, ModelSwitch, PlanItem, ReviewHunk } from "../types"

/**
 * Coleções do Agente Sentinela (OPE-232; índices garantidos no primeiro uso, sem migração). Ver
 * `aicontext/modules/sentinel-agent.md`.
 */

interface EvaluationBase {
    _id: Types.ObjectId
    workbenchId: string
    centralId: string
    taskId: string
    taskCode: string
    taskTitle: string
    state: EvaluationState
    error: string | null
    threshold: number
    /** Quem deu a nota (`provedor/modelo`). */
    scorer: string | null
    /** Redator principal da execução (`provedor/modelo`, OPE-248); ausente nas avaliações antigas. */
    writer?: string | null
    costUsd: number
    /** Trocas de modelo pela corrente de fallback (D12). */
    modelSwitches: ModelSwitch[]
    /** Modelos que de fato responderam, por parte (OPE-248, F6); ausente nas avaliações anteriores. */
    modelsUsed?: { writer: string[]; scorer: string[] } | null
    startedAt: Date
    finishedAt: Date | null
    createdAt: Date
    updatedAt: Date
}

/** Triagem de uma versão do plano — `sentinel_triages`. */
export interface ISentinelTriage extends EvaluationBase {
    planVersion: number
    outcome: TriageOutcome | null
    items: PlanItem[]
    /** Itens descartados, cortados e criados para caminho obrigatório (os sem nota saem dos itens). */
    coverage: { proposed: number; discarded: number; cut: number; pathItems: number } | null
}

/** Conferência de desvios de uma implementação — `sentinel_reviews`. */
export interface ISentinelReview extends EvaluationBase {
    planVersion: number | null
    scope: "full" | "fix"
    baseRef: string | null
    headSha: string | null
    mode: DeviationMode
    outcome: ReviewOutcome | null
    hunks: ReviewHunk[]
    truncated: boolean
    /** Arquivos fora da conferência (lockfiles e gerados). */
    excludedFiles: string[]
    /** Arquivos cuja seção do diff não pôde ser lida (não avaliados). */
    unreadableFiles: string[]
}

/** Calibração (backtest) — `sentinel_calibrations`. */
export interface ISentinelCalibration {
    _id: Types.ObjectId
    state: CalibrationState
    params: CalibrationStartInput
    progress: { done: number; total: number; step: string | null }
    report: CalibrationReport | null
    error: string | null
    costUsd: number
    /** Limiar aplicado antes da OPE-248 (lido como o da triagem). */
    appliedThreshold: number | null
    /** Limiar aplicado por execução (OPE-248). */
    appliedThresholds?: { triage: number | null; review: number | null } | null
    /** Revisão da configuração (ms do `updatedAt`) que gravou cada limiar aplicado: ordena aplicações concorrentes (F4). */
    appliedRevisions?: { triage: number; review: number } | null
    cancelRequested: boolean
    heartbeatAt: Date | null
    finishedAt: Date | null
    createdAt: Date
    updatedAt: Date
}

const base = {
    workbenchId: { type: String, required: true },
    centralId: { type: String, required: true },
    taskId: { type: String, required: true },
    taskCode: { type: String, required: true },
    taskTitle: { type: String, default: "" },
    state: { type: String, required: true },
    error: { type: String, default: null },
    threshold: { type: Number, required: true },
    scorer: { type: String, default: null },
    writer: { type: String, default: null },
    costUsd: { type: Number, default: 0 },
    modelSwitches: { type: Schema.Types.Mixed, default: [] },
    modelsUsed: { type: Schema.Types.Mixed, default: null },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
}

const SentinelTriageSchema = new Schema<ISentinelTriage>(
    { ...base, planVersion: { type: Number, required: true }, outcome: { type: String, default: null }, items: { type: Schema.Types.Mixed, default: [] }, coverage: { type: Schema.Types.Mixed, default: null } },
    { collection: "sentinel_triages", versionKey: false, timestamps: true, minimize: false },
)
SentinelTriageSchema.index({ workbenchId: 1, createdAt: -1 })
SentinelTriageSchema.index({ createdAt: -1 })

const SentinelReviewSchema = new Schema<ISentinelReview>(
    {
        ...base,
        planVersion: { type: Number, default: null },
        scope: { type: String, default: "full" },
        baseRef: { type: String, default: null },
        headSha: { type: String, default: null },
        mode: { type: String, default: "pause" },
        outcome: { type: String, default: null },
        hunks: { type: Schema.Types.Mixed, default: [] },
        truncated: { type: Boolean, default: false },
        excludedFiles: { type: [String], default: [] },
        unreadableFiles: { type: [String], default: [] },
    },
    { collection: "sentinel_reviews", versionKey: false, timestamps: true, minimize: false },
)
SentinelReviewSchema.index({ workbenchId: 1, createdAt: -1 })
SentinelReviewSchema.index({ createdAt: -1 })

const SentinelCalibrationSchema = new Schema<ISentinelCalibration>(
    {
        state: { type: String, required: true },
        params: { type: Schema.Types.Mixed, required: true },
        progress: { type: Schema.Types.Mixed, default: () => ({ done: 0, total: 0, step: null }) },
        report: { type: Schema.Types.Mixed, default: null },
        error: { type: String, default: null },
        costUsd: { type: Number, default: 0 },
        appliedThreshold: { type: Number, default: null },
        appliedThresholds: { type: Schema.Types.Mixed, default: null },
        appliedRevisions: { type: Schema.Types.Mixed, default: null },
        cancelRequested: { type: Boolean, default: false },
        heartbeatAt: { type: Date, default: null },
        finishedAt: { type: Date, default: null },
    },
    { collection: "sentinel_calibrations", versionKey: false, timestamps: true, minimize: false },
)
SentinelCalibrationSchema.index({ createdAt: -1 })

export const SentinelTriage: Model<ISentinelTriage> = (models.SentinelTriage as Model<ISentinelTriage>) || model<ISentinelTriage>("SentinelTriage", SentinelTriageSchema)
export const SentinelReview: Model<ISentinelReview> = (models.SentinelReview as Model<ISentinelReview>) || model<ISentinelReview>("SentinelReview", SentinelReviewSchema)
export const SentinelCalibration: Model<ISentinelCalibration> = (models.SentinelCalibration as Model<ISentinelCalibration>) || model<ISentinelCalibration>("SentinelCalibration", SentinelCalibrationSchema)

let indexesReady: Promise<void> | null = null

/** Conecta e garante os índices das coleções (uma vez por processo). */
export async function sentinelDb(): Promise<void> {
    await dbConnect()
    indexesReady ??= Promise.all([SentinelTriage.createIndexes(), SentinelReview.createIndexes(), SentinelCalibration.createIndexes()])
        .then(() => undefined)
        .catch((error: unknown) => {
            indexesReady = null
            throw error
        })
    await indexesReady
}
