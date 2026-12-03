import { Schema, model, models, type Model } from "mongoose"

/**
 * Reserva de uma fila de build entre processos (`build_leases`, OPE-242): a produção e as prévias dividem o banco e o
 * mesmo servidor remoto. Um documento por fila (`key`), com o dono e o prazo; quem segura renova o prazo enquanto builda.
 */

export interface IBuildLease {
    key: string
    owner: string
    expiresAt: Date
    /** Job remoto do build que segura a fila (a reserva vencida só passa adiante com ele terminado). */
    jobId?: string | null
    jobLocation?: string | null
    /** Conta SSH que iniciou o job (diagnóstico de uma fila presa). */
    jobAccount?: string | null
    createdAt: Date
    updatedAt: Date
}

const BuildLeaseSchema = new Schema<IBuildLease>(
    {
        key: { type: String, required: true, unique: true },
        owner: { type: String, required: true },
        expiresAt: { type: Date, required: true },
        jobId: { type: String, default: null },
        jobLocation: { type: String, default: null },
        jobAccount: { type: String, default: null },
    },
    { collection: "build_leases", versionKey: false, timestamps: true },
)

if (process.env.NODE_ENV === "development") {
    delete models.BuildLease
}

export const BuildLease: Model<IBuildLease> = (models.BuildLease as Model<IBuildLease>) || model<IBuildLease>("BuildLease", BuildLeaseSchema)
