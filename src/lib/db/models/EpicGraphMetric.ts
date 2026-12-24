import { Schema, model, models, type Model } from "mongoose"

const RETENTION_SECONDS = 90 * 24 * 60 * 60

/** Contadores por hora da medição do grafo de épicos (OPE-273). */
export interface IEpicGraphMetric {
    /** Dimensões concatenadas: cada combinação tem um documento por hora. */
    _id: string
    hour: Date
    environment: "production" | "preview" | "development"
    /** Versão do deploy registrado no Opex; `null` = o ambiente não está cadastrado. */
    version: string | null
    operation: string
    outcome: "ok" | "error"
    nodes: string
    edges: string
    count: number
    totalMs: number
    /** Quantas medições couberam em cada faixa de duração (`le_250`). */
    durations: Record<string, number>
}

const EpicGraphMetricSchema = new Schema<IEpicGraphMetric>(
    {
        _id: { type: String, required: true },
        hour: { type: Date, required: true },
        environment: { type: String, required: true },
        version: { type: String, default: null },
        operation: { type: String, required: true },
        outcome: { type: String, required: true },
        nodes: { type: String, required: true },
        edges: { type: String, required: true },
        count: { type: Number, default: 0 },
        totalMs: { type: Number, default: 0 },
        durations: { type: Schema.Types.Mixed, default: {} },
    },
    { collection: "epic_graph_metrics", versionKey: false },
)
EpicGraphMetricSchema.index({ hour: 1 }, { expireAfterSeconds: RETENTION_SECONDS })

if (process.env.NODE_ENV === "development") {
    delete models.EpicGraphMetric
}

export const EpicGraphMetric: Model<IEpicGraphMetric> = (models.EpicGraphMetric as Model<IEpicGraphMetric>) || model<IEpicGraphMetric>("EpicGraphMetric", EpicGraphMetricSchema)
