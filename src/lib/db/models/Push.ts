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

export interface IPushViewing {
    /** `null` depois que a janela deixa de mostrar a mesa. */
    workbenchId: string | null
    windowId: string
    /** Ordem do relato na janela: um relato atrasado não desfaz o seguinte. */
    seq: number
    /** Chegada do relato: só diz até quando a marca vale. */
    at: Date
    /** Instante em que a janela viu a mesa em foco, na hora do servidor; `null` se ela ainda não sabe convertê-la. */
    seenAt: Date | null
}

export interface IPushSubscription {
    /** SHA-256 do endereço de entrega: o mesmo dispositivo nunca vira dois registros. */
    _id: string
    /** Endereço e chaves do navegador (JSON) cifrados. */
    secret: EncryptedSecret
    /** Origem pública usada para assinar o envio (`https://...`). */
    origin: string | null
    /** Mesa que uma janela em foco deste dispositivo mostra (só os que precisam exibir todo push recebido). */
    viewing?: IPushViewing | null
    createdAt: Date
    updatedAt: Date
}

const PushSubscriptionSchema = new Schema<IPushSubscription>(
    {
        _id: { type: String, required: true },
        secret: { type: Schema.Types.Mixed, required: true },
        origin: { type: String, default: null },
        viewing: { type: Schema.Types.Mixed, default: null },
    },
    { collection: "push_subscriptions", versionKey: false, timestamps: true },
)

export interface IAttentionDelivery {
    /** Identidade da reserva: o pedido mais recente dela. */
    key: string
    /** Quando o pedido foi reservado. */
    at: Date
    /** Por id do dispositivo. Sai daqui assim que termina. */
    devices: Record<string, IAttentionDevice>
}

export interface IAttentionDevice {
    /** Tentativas já feitas. */
    attempts: number
    /** Pedidos que ele ainda não recebeu. */
    keys: string[]
    /** O aviso ia sair e ficou sem resultado gravado, só onde todo push precisa aparecer: pode já ter sido mostrado, não se repete. */
    sending?: boolean
}

export interface IWorkbenchAttention {
    /** Id da mesa. */
    _id: string
    /** Pedidos já avisados (os mais recentes). */
    keys: string[]
    /** Aviso à espera de entrega em algum dispositivo; um pedido novo substitui o anterior. */
    delivery: IAttentionDelivery | null
    /** Versão do registro: toda gravação soma 1. */
    rev: number
}

const WorkbenchAttentionSchema = new Schema<IWorkbenchAttention>(
    {
        _id: { type: String, required: true },
        keys: { type: [String], default: [] },
        delivery: { type: Schema.Types.Mixed, default: null },
        rev: { type: Number, default: 0 },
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
