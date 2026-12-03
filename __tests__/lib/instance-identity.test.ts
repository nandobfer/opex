import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Identidade da instância (OPE-251): o id do usuário final que o Opex informa à biblioteca para os provedores de IA
 * customizados. Um UUID gravado uma vez por banco: o mesmo entre chamadas e reinícios, outro numa outra instância.
 */

const db = vi.hoisted(() => ({
    banks: new Map<string, Map<string, { _id: string; endUserId: string }>>(),
    current: "opex",
    calls: 0,
    duplicateOnce: false,
}))

const collection = () => {
    let bank = db.banks.get(db.current)
    if (!bank) db.banks.set(db.current, (bank = new Map()))
    return bank
}

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(async () => undefined) }))

vi.mock("@/lib/db/models/InstanceIdentity", () => ({
    INSTANCE_IDENTITY_ID: "instance",
    InstanceIdentity: {
        findOneAndUpdate: (filter: { _id: string }, update: { $setOnInsert: { endUserId: string } }) => ({
            lean: async () => {
                db.calls += 1
                if (db.duplicateOnce) {
                    db.duplicateOnce = false
                    // Outro processo gravou entre a busca e a inserção deste.
                    collection().set(filter._id, { _id: filter._id, endUserId: "gravado-pelo-outro" })
                    throw Object.assign(new Error("E11000 duplicate key error"), { code: 11000 })
                }
                const bank = collection()
                if (!bank.has(filter._id)) bank.set(filter._id, { _id: filter._id, endUserId: update.$setOnInsert.endUserId })
                return bank.get(filter._id)!
            },
        }),
        findOne: (filter: { _id: string }) => ({ lean: async () => collection().get(filter._id) ?? null }),
    },
}))

import { instanceEndUserId, resetInstanceEndUserIdCache } from "@/lib/instance-identity"

beforeEach(() => {
    db.banks.clear()
    db.current = "opex"
    db.calls = 0
    db.duplicateOnce = false
    resetInstanceEndUserIdCache()
})

describe("instanceEndUserId", () => {
    it("devolve o mesmo UUID entre chamadas e consulta o banco uma vez só", async () => {
        const [first, second] = await Promise.all([instanceEndUserId(), instanceEndUserId()])
        const third = await instanceEndUserId()
        expect(first).toMatch(/^[0-9a-f-]{36}$/)
        expect(second).toBe(first)
        expect(third).toBe(first)
        expect(db.calls).toBe(1)
    })

    it("um reinício (memória zerada) no mesmo banco devolve o mesmo valor", async () => {
        const before = await instanceEndUserId()
        resetInstanceEndUserIdCache()
        expect(await instanceEndUserId()).toBe(before)
    })

    it("outra instância (outro banco) devolve outro valor", async () => {
        const owner = await instanceEndUserId()
        resetInstanceEndUserIdCache()
        db.current = "opex-alfredo"
        const other = await instanceEndUserId()
        expect(other).not.toBe(owner)
    })

    it("criação simultânea entre processos (E11000): relê e devolve o valor gravado", async () => {
        db.duplicateOnce = true
        expect(await instanceEndUserId()).toBe("gravado-pelo-outro")
    })
})

describe("gancho do runtime da central", () => {
    it("configureIaServer recebe o endUserId que devolve o id da instância", async () => {
        const configureIaServer = vi.fn()
        vi.resetModules()
        vi.doMock("@nandobfer/integracoes/ia/server", async (importOriginal) => ({ ...(await importOriginal<object>()), configureIaServer }))
        await import("@/lib/integrations/runtime")
        const hooks = configureIaServer.mock.calls[0]![0] as { endUserId: (context: { providerId: string; origin: string | null }) => Promise<string | null> }
        const { instanceEndUserId: fresh } = await import("@/lib/instance-identity")
        expect(await hooks.endUserId({ providerId: "custom-kado", origin: null })).toBe(await fresh())
    })
})
