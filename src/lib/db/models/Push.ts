import { Schema, model, models, type Model } from "mongoose"
import type { EncryptedSecret } from "@/lib/crypto/secretBox"

/**
 * Notificações do navegador (OPE-286):
 * - `push_vapid`: o par de chaves do servidor (um documento, a privada cifrada);
 * - `push_subscriptions`: um documento por dispositivo com as notificações ativas;
 * - `workbench_attention`: um documento por mesa, com os pedidos já avisados e o aviso ainda por entregar.
 */

export interface IPushVapid {
    _id: string
    publicKey: string
    privateKey: EncryptedSecret
}

const PushVapidSchema = new Schema<IPushVapid>(
    {
        _id: { type: String, required: true },
        publicKey: { type: String, required: true },
        privateKey: { type: Schema.Types.Mixed, required: true },
    },
    { collection: "push_vapid", versionKey: false, timestamps: true },
)

export interface IPushSubscription {
    /** SHA-256 do endereço de entrega: o mesmo dispositivo nunca vira dois registros. */
    _id: string
    /** Endereço e chaves do navegador (JSON) cifrados. */
    secret: EncryptedSecret
    /** Origem pública usada para assinar o envio (`https://...`). */
    origin: string | null
    createdAt: Date
    updatedAt: Date
}

const PushSubscriptionSchema = new Schema<IPushSubscription>(
    {
        _id: { type: String, required: true },
        secret: { type: Schema.Types.Mixed, required: true },
        origin: { type: String, default: null },
    },
    { collection: "push_subscriptions", versionKey: false, timestamps: true },
)

export interface IAttentionDelivery {
    key: string
    reason: string
    devices: { id: string; attempts: number }[]
}

export interface IWorkbenchAttention {
    /** Id da mesa. */
    _id: string
    /** Pedidos já avisados (os mais recentes). */
    keys: string[]
    /** Aviso à espera de entrega em algum dispositivo; um pedido novo substitui o anterior. */
    delivery: IAttentionDelivery | null
}

const WorkbenchAttentionSchema = new Schema<IWorkbenchAttention>(
    {
        _id: { type: String, required: true },
        keys: { type: [String], default: [] },
        delivery: { type: Schema.Types.Mixed, default: null },
    },
    { collection: "workbench_attention", versionKey: false, timestamps: true, minimize: false },
)

if (process.env.NODE_ENV === "development") {
    delete models.PushVapid
    delete models.PushSubscription
    delete models.WorkbenchAttention
}

export const PushVapid: Model<IPushVapid> = (models.PushVapid as Model<IPushVapid>) || model<IPushVapid>("PushVapid", PushVapidSchema)
export const PushSubscription: Model<IPushSubscription> = (models.PushSubscription as Model<IPushSubscription>) || model<IPushSubscription>("PushSubscription", PushSubscriptionSchema)
export const WorkbenchAttention: Model<IWorkbenchAttention> = (models.WorkbenchAttention as Model<IWorkbenchAttention>) || model<IWorkbenchAttention>("WorkbenchAttention", WorkbenchAttentionSchema)
