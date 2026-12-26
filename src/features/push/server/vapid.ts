import { DomainError } from "@/lib/api/route"
import { decryptSecret, encryptSecret, isSecretBoxConfigured } from "@/lib/crypto/secretBox"
import { dbConnect } from "@/lib/db"
import { PushVapid } from "@/lib/db/models/Push"

/** Par de chaves do servidor (VAPID): nasce no primeiro uso e não muda, porque cada inscrição fica presa à chave pública. */

const VAPID_ID = "default"

export interface VapidKeys {
    publicKey: string
    privateKey: string
}

export async function vapidPublicKey(): Promise<string> {
    await dbConnect()
    const current = await PushVapid.findById(VAPID_ID).lean()
    if (current) return current.publicKey
    if (!isSecretBoxConfigured()) throw new DomainError(400, "Defina INTEGRATIONS_ENCRYPTION_KEY no servidor para usar as notificações.", "PUSH_ENCRYPTION_MISSING")
    const { generateVAPIDKeys } = await import("web-push")
    const created = generateVAPIDKeys()
    // Dois primeiros usos ao mesmo tempo: só um grava, e os dois leem o par gravado.
    await PushVapid.updateOne({ _id: VAPID_ID }, { $setOnInsert: { publicKey: created.publicKey, privateKey: encryptSecret(created.privateKey) } }, { upsert: true }).catch((error: unknown) => {
        if ((error as { code?: number }).code !== 11000) throw error
    })
    const saved = await PushVapid.findById(VAPID_ID).lean()
    if (!saved) throw new DomainError(500, "Não foi possível gerar as chaves das notificações.", "PUSH_VAPID_MISSING")
    return saved.publicKey
}

/** Par completo para assinar um envio (só no servidor). */
export async function vapidKeys(): Promise<VapidKeys> {
    await vapidPublicKey()
    const saved = await PushVapid.findById(VAPID_ID).lean()
    if (!saved) throw new DomainError(500, "Não foi possível ler as chaves das notificações.", "PUSH_VAPID_MISSING")
    return { publicKey: saved.publicKey, privateKey: decryptSecret(saved.privateKey) }
}
