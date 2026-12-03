import { randomBytes } from "node:crypto"
import { dbConnect } from "@/lib/db"
import { BuildLease } from "@/lib/db/models/BuildLease"

/**
 * Reserva compartilhada de uma fila de build (OPE-242, servidores remotos dos Ambientes): a fila em memória só serializa
 * dentro do processo; a reserva no banco vale entre processos (produção e prévias no mesmo banco). Prazo curto renovado
 * pelo dono; um processo que morre libera a fila quando o prazo vence.
 */

/** Prazo da reserva (renovada a cada terço dele enquanto o build roda). */
export const BUILD_LEASE_TTL_MS = 60_000

/** Dono único deste processo + vez. */
export const newLeaseOwner = () => `${process.pid}-${randomBytes(6).toString("hex")}`

const isDuplicate = (error: unknown) => (error as { code?: number })?.code === 11000

/** Tenta reservar a fila (atômico: a chave é única; uma reserva vencida sai antes). `true` = reservada por `owner`. */
export async function acquireBuildLease(key: string, owner: string, ttlMs = BUILD_LEASE_TTL_MS): Promise<boolean> {
    await dbConnect()
    const now = new Date()
    const renewed = await BuildLease.updateOne({ key, owner }, { $set: { expiresAt: new Date(now.getTime() + ttlMs) } })
    if (renewed.matchedCount > 0) return true
    await BuildLease.deleteOne({ key, expiresAt: { $lte: now } })
    try {
        await BuildLease.create({ key, owner, expiresAt: new Date(now.getTime() + ttlMs) })
        return true
    } catch (error) {
        if (isDuplicate(error)) return false
        throw error
    }
}

/** Renova o prazo; `false` = a reserva não é mais deste dono (venceu e outro pegou). */
export async function renewBuildLease(key: string, owner: string, ttlMs = BUILD_LEASE_TTL_MS): Promise<boolean> {
    const result = await BuildLease.updateOne({ key, owner }, { $set: { expiresAt: new Date(Date.now() + ttlMs) } })
    return result.matchedCount > 0
}

export async function releaseBuildLease(key: string, owner: string): Promise<void> {
    await BuildLease.deleteOne({ key, owner })
}

/** Há uma reserva viva da fila (de qualquer processo)? */
export async function isBuildLeased(key: string): Promise<boolean> {
    await dbConnect()
    return Boolean(await BuildLease.exists({ key, expiresAt: { $gt: new Date() } }))
}
