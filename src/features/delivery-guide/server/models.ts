import { Schema, model, models, type Model, type Types } from "mongoose"
import { dbConnect } from "@/lib/db"
import type { DeliveryGuideState } from "../constants"
import type { DeliveryGuideItem } from "../types"

/** Guia de uma versão do código de uma mesa — `agentic_delivery_guides` (um por mesa + versão; OPE-282). */
export interface IDeliveryGuide {
    _id: Types.ObjectId
    workbenchId: string
    taskId: string
    taskCode: string
    /** Impressão digital das mudanças em relação à base: igual antes e depois do commit ou do merge da base. */
    fingerprint: string
    /** Árvore do git congelada que o agente leu e a base da comparação. */
    tree: string
    base: string
    state: DeliveryGuideState
    items: DeliveryGuideItem[]
    /** Mudanças que ficaram fora do guia por citarem nomes que não existem no código. */
    omitted: number
    error: string | null
    model: string | null
    /** Execução dona do registro: toda gravação da geração exige este id (resposta atrasada não grava). */
    runId: string
    autoAttempts: number
    /** Conferência mais nova da mesa que usou este guia: uma conferência só substitui guias de números menores. */
    ticket: number
    heartbeatAt: Date
    /** Sessões do OpenCode ainda não excluídas (as que sobrarem são tentadas de novo na próxima geração da mesa). */
    sessions: string[]
    usage: { costUsd: number; inputTokens: number; outputTokens: number; reasoningTokens: number }
    startedAt: Date
    finishedAt: Date | null
    createdAt: Date
    updatedAt: Date
}

const DeliveryGuideSchema = new Schema<IDeliveryGuide>(
    {
        workbenchId: { type: String, required: true },
        taskId: { type: String, required: true },
        taskCode: { type: String, required: true },
        fingerprint: { type: String, required: true },
        tree: { type: String, required: true },
        base: { type: String, required: true },
        state: { type: String, required: true },
        items: { type: [Schema.Types.Mixed] as unknown as DeliveryGuideItem[], default: [] },
        omitted: { type: Number, default: 0 },
        error: { type: String, default: null },
        model: { type: String, default: null },
        runId: { type: String, required: true },
        autoAttempts: { type: Number, default: 0 },
        ticket: { type: Number, default: 0 },
        heartbeatAt: { type: Date, required: true },
        sessions: { type: [String], default: [] },
        usage: {
            costUsd: { type: Number, default: 0 },
            inputTokens: { type: Number, default: 0 },
            outputTokens: { type: Number, default: 0 },
            reasoningTokens: { type: Number, default: 0 },
        },
        startedAt: { type: Date, required: true },
        finishedAt: { type: Date, default: null },
    },
    { collection: "agentic_delivery_guides", versionKey: false, timestamps: true },
)
DeliveryGuideSchema.index({ workbenchId: 1, fingerprint: 1 }, { unique: true })

export const DeliveryGuide: Model<IDeliveryGuide> = (models.DeliveryGuide as Model<IDeliveryGuide>) || model<IDeliveryGuide>("DeliveryGuide", DeliveryGuideSchema)

let indexesReady: Promise<void> | null = null

/** Conecta e garante os índices da coleção (uma vez por processo). */
export async function deliveryGuideDb(): Promise<void> {
    await dbConnect()
    indexesReady ??= DeliveryGuide.createIndexes()
        .then(() => undefined)
        .catch((error: unknown) => {
            indexesReady = null
            throw error
        })
    await indexesReady
}
