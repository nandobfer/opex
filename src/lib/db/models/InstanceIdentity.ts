import { Schema, model, models, type Model } from "mongoose"

/**
 * Identidade desta instância do Opex (`instance_identity`, OPE-251): um documento só (`_id: "instance"`) com o id do
 * usuário final enviado (em hash) aos provedores de IA customizados que exigem um identificador estável (ex.: o
 * `safety_identifier` do Kado). Criado sob demanda; cada banco (instância) tem o seu, e a prévia, que usa o mesmo banco,
 * envia o mesmo valor.
 */

export const INSTANCE_IDENTITY_ID = "instance"

export interface IInstanceIdentity {
    _id: string
    endUserId: string
    createdAt: Date
    updatedAt: Date
}

const InstanceIdentitySchema = new Schema<IInstanceIdentity>(
    {
        _id: { type: String, required: true },
        endUserId: { type: String, required: true },
    },
    { collection: "instance_identity", versionKey: false, timestamps: true },
)

if (process.env.NODE_ENV === "development") {
    delete models.InstanceIdentity
}

export const InstanceIdentity: Model<IInstanceIdentity> = (models.InstanceIdentity as Model<IInstanceIdentity>) || model<IInstanceIdentity>("InstanceIdentity", InstanceIdentitySchema)
