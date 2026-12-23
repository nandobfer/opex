import { randomUUID } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { EpicLock } from "@/lib/db/models/Epic"
import { EPIC_ERROR } from "../constants"

/**
 * Trava com prazo no banco para as gravações que conferem ciclo e filiação. Fica no banco (e não em memória) porque a
 * prévia e a produção gravam na mesma base.
 */

const LOCK_ID = "links"
const LEASE_MS = 20_000
const WAIT_MS = 100
const ATTEMPTS = 100

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function acquire(holder: string): Promise<boolean> {
    const now = new Date()
    const taken = await EpicLock.updateOne({ _id: LOCK_ID, expiresAt: { $lte: now } }, { $set: { holder, expiresAt: new Date(now.getTime() + LEASE_MS) } })
    if (taken.matchedCount) return true
    if (await EpicLock.exists({ _id: LOCK_ID })) return false
    try {
        await EpicLock.create({ _id: LOCK_ID, holder, expiresAt: new Date(now.getTime() + LEASE_MS) })
        return true
    } catch {
        // Chave repetida: outro processo criou a trava antes.
        return false
    }
}

export async function withLinksLock<T>(run: () => Promise<T>): Promise<T> {
    await dbConnect()
    const holder = randomUUID()
    for (let attempt = 0; !(await acquire(holder)); attempt++) {
        if (attempt >= ATTEMPTS) throw new DomainError(409, "Outra alteração de épico está em andamento. Tente de novo em instantes.", EPIC_ERROR.locked)
        await wait(WAIT_MS)
    }
    try {
        return await run()
    } finally {
        await EpicLock.updateOne({ _id: LOCK_ID, holder }, { $set: { expiresAt: new Date(0) } })
    }
}
