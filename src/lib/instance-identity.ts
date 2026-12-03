import { randomUUID } from "node:crypto"
import { dbConnect } from "@/lib/db"
import { INSTANCE_IDENTITY_ID, InstanceIdentity } from "@/lib/db/models/InstanceIdentity"

/**
 * Usuário final das gerações dos provedores de IA customizados (OPE-251). No Opex o usuário final é sempre o dono, então o
 * id é o da **instância**: um UUID gravado uma vez no banco (upsert atômico) e guardado em memória. É o mesmo em todas as
 * chamadas, agentes e features, sobrevive a reinícios e trocas de chave e muda entre instâncias (cada uma tem o seu banco).
 * Devolve o id cru: a biblioteca envia só o SHA-256 dele. O valor nunca vai para log, auditoria ou evento.
 */

let pending: Promise<string> | null = null

const isDuplicateKey = (error: unknown): boolean => Boolean(error && typeof error === "object" && (error as { code?: unknown }).code === 11000)

async function readOrCreate(): Promise<string> {
    await dbConnect()
    const filter = { _id: INSTANCE_IDENTITY_ID }
    try {
        const doc = await InstanceIdentity.findOneAndUpdate(filter, { $setOnInsert: { endUserId: randomUUID() } }, { upsert: true, new: true }).lean()
        if (doc?.endUserId) return doc.endUserId
    } catch (error) {
        // Dois processos criando ao mesmo tempo: o índice de `_id` recusa o segundo, que lê o que ficou gravado.
        if (!isDuplicateKey(error)) throw error
    }
    const existing = await InstanceIdentity.findOne(filter).lean()
    if (!existing?.endUserId) throw new Error("Identidade da instância não encontrada")
    return existing.endUserId
}

export function instanceEndUserId(): Promise<string> {
    if (!pending) {
        pending = readOrCreate()
        pending.catch(() => {
            pending = null
        })
    }
    return pending
}

/** Só para testes: esquece o valor em memória (simula um reinício). */
export function resetInstanceEndUserIdCache(): void {
    pending = null
}
