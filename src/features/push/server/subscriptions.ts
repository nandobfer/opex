import { createHash } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { decryptSecret, encryptSecret, isSecretBoxConfigured } from "@/lib/crypto/secretBox"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { PushSubscription, type IPushSubscription, type IPushViewing } from "@/lib/db/models/Push"
import { workbenchPath } from "@/features/agentic/constants"
import { PUSH_AUDIT_DEVICE, PUSH_SETTINGS_PATH, needsVisiblePush, type PushPayload } from "../constants"
import type { PushDeviceDto, PushSubscriptionInput, PushViewingInput, RegisterPushInput } from "../schemas"
import { sendPush, type PushOutcome } from "./send"

/** Dispositivos com as notificações ativas. O endereço e as chaves do navegador nunca saem daqui em claro. */

const deviceIdOf = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex")

/** Registra ou atualiza o dispositivo (repetir a mesma inscrição não cria outro nem repete a auditoria). */
export async function registerPushDevice(input: RegisterPushInput, origin: string, actorId: string): Promise<PushDeviceDto> {
    if (!isSecretBoxConfigured()) throw new DomainError(400, "Defina INTEGRATIONS_ENCRYPTION_KEY no servidor para usar as notificações.", "PUSH_ENCRYPTION_MISSING")
    await dbConnect()
    const { endpoint, keys } = input.subscription
    const id = deviceIdOf(endpoint)
    const saved = await PushSubscription.updateOne({ _id: id }, { $set: { secret: encryptSecret(JSON.stringify({ endpoint, keys })), origin: origin.startsWith("https://") ? origin : null } }, { upsert: true })
    const replaced = input.replaces ? deviceIdOf(input.replaces) : null
    if (replaced && replaced !== id) await PushSubscription.deleteOne({ _id: replaced })
    if (saved.upsertedCount) await recordAudit({ userId: actorId, entidade: PUSH_AUDIT_DEVICE, entidadeId: id, acao: AcaoAuditoria.CRIAR, depois: { notificacoes: "ativadas", ...(replaced ? { substitui: replaced } : {}) } })
    return { id }
}

export async function removePushDevice(id: string, actorId: string): Promise<void> {
    await dbConnect()
    const removed = await PushSubscription.deleteOne({ _id: id })
    if (removed.deletedCount) await recordAudit({ userId: actorId, entidade: PUSH_AUDIT_DEVICE, entidadeId: id, acao: AcaoAuditoria.EXCLUIR, antes: { notificacoes: "ativadas" } })
}

export async function pushDeviceIds(): Promise<string[]> {
    await dbConnect()
    const docs = await PushSubscription.find({}).select({ _id: 1 }).lean()
    return docs.map((doc) => String(doc._id))
}

/**
 * Registra a mesa em foco no dispositivo. O relato que chega fora de ordem é ignorado. Sair só apaga a marca da própria
 * janela: o foco pode já estar em outra.
 */
export async function setPushViewing({ deviceId, windowId, workbenchId, seq, seenAt }: PushViewingInput): Promise<void> {
    await dbConnect()
    const viewing: IPushViewing = { workbenchId, windowId, seq, at: new Date(), seenAt: seenAt === null ? null : new Date(seenAt) }
    const inOrder = { $or: [{ "viewing.windowId": { $ne: windowId } }, { "viewing.seq": { $lt: seq } }] }
    const mine = { $or: [{ "viewing.workbenchId": null }, { "viewing.windowId": windowId }] }
    await PushSubscription.updateOne({ _id: deviceId, $and: workbenchId ? [inOrder] : [inOrder, mine] }, { $set: { viewing } })
}

export async function pushViewing(id: string): Promise<IPushViewing | null> {
    await dbConnect()
    return (await PushSubscription.findById(id).select({ viewing: 1 }).lean())?.viewing ?? null
}

/**
 * Envia a um dispositivo; a inscrição que o navegador já descartou é apagada aqui. `compose` monta o conteúdo por último
 * (`null` = não há mais o que avisar). Onde todo push precisa aparecer, um envio repetido recriaria o aviso já dispensado:
 * `beforeOnlySend` é chamado com a conexão já aberta, para quem envia registrar que ele não pode ser refeito (uma queda até
 * ali ainda permite tentar de novo), `compose` roda antes e depois dele, e a falha sem certeza da entrega volta como `unknown`.
 * Nos outros, o service worker reconhece a repetição, e a mesma falha é `retry`.
 */
export async function sendToDevice(id: string, compose: () => Promise<PushPayload | null>, beforeOnlySend?: () => Promise<unknown>): Promise<PushOutcome> {
    await dbConnect()
    const doc = (await PushSubscription.findById(id).lean()) as IPushSubscription | null
    if (!doc) return "gone"
    const subscription = JSON.parse(decryptSecret(doc.secret)) as PushSubscriptionInput
    const mustShow = needsVisiblePush(subscription.endpoint)
    const composeForDevice = async () => {
        const payload = await compose()
        return payload && mustShow ? { ...payload, mustShow } : payload
    }
    const outcome = await sendPush({ id, subscription, origin: doc.origin }, composeForDevice, mustShow ? beforeOnlySend : undefined)
    if (outcome === "gone") await PushSubscription.deleteOne({ _id: id })
    return outcome === "unknown" && !mustShow ? "retry" : outcome
}

export async function sendTestPush(id: string): Promise<void> {
    const outcome = await sendToDevice(id, async () => ({ kind: "test", title: "Notificações do Opex", body: "Tudo certo: este dispositivo recebe os avisos das mesas de trabalho.", url: PUSH_SETTINGS_PATH, tag: "opex-teste" }))
    if (outcome === "sent") return
    if (outcome === "gone") throw new DomainError(410, "O navegador descartou a inscrição deste dispositivo. Ative as notificações de novo.", "PUSH_DEVICE_GONE")
    throw new DomainError(502, "O serviço de notificações do navegador não aceitou o envio. Tente novamente em instantes.", "PUSH_SEND_FAILED")
}

/** Aviso de uma mesa que espera o dono: `requests` são os pedidos em aberto, e o primeiro dá o motivo. */
export function workbenchPushPayload(workbench: { id: string; taskId: string; taskCode: string; taskTitle: string }, requests: { key: string; reason: string }[]): PushPayload {
    return {
        kind: "workbench",
        title: `${workbench.taskCode} · ${workbench.taskTitle}`.slice(0, 200),
        body: requests[0]!.reason,
        url: workbenchPath(workbench.taskId),
        tag: workbench.id,
        workbenchId: workbench.id,
        keys: requests.map((request) => request.key),
    }
}
