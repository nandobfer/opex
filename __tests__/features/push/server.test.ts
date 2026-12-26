import { createECDH, randomBytes } from "node:crypto"
import * as webPush from "web-push"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryModel } from "../../helpers/memory-model"

const mocks = vi.hoisted(() => ({ vapid: null as unknown as MemoryModel, devices: null as unknown as MemoryModel, fetch: vi.fn(), audit: vi.fn(), log: vi.fn() }))

vi.mock("web-push", async (original) => {
    const actual = await original<typeof import("web-push")>()
    return { ...actual, generateRequestDetails: vi.fn(actual.generateRequestDetails) }
})
vi.mock("guarded-fetch", () => ({ createGuardedFetch: () => mocks.fetch }))
vi.mock("@/lib/logger", () => ({ logger: { warn: mocks.log }, loggerFor: () => ({ warn: mocks.log }) }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: mocks.audit, AcaoAuditoria: { CRIAR: "CRIAR", EXCLUIR: "EXCLUIR" } }))
vi.mock("@/lib/db/models/Push", async () => {
    const { memoryModel } = await import("../../helpers/memory-model")
    return { PushVapid: (mocks.vapid = memoryModel()), PushSubscription: (mocks.devices = memoryModel()) }
})

import { DELETE } from "@/app/api/push/subscriptions/[deviceId]/route"
import { POST } from "@/app/api/push/subscriptions/route"
import { POST as VIEWING } from "@/app/api/push/viewing/route"
import { pushViewing, registerPushDevice, sendTestPush, sendToDevice, workbenchPushPayload } from "@/features/push/server/subscriptions"
import { vapidPublicKey } from "@/features/push/server/vapid"
import { resolveAuthDecision } from "@/features/auth/paths"

const ENDPOINT = "https://push.test/entrega/segredo-do-dispositivo"

function subscription(endpoint = ENDPOINT) {
    const ecdh = createECDH("prime256v1")
    ecdh.generateKeys()
    return { endpoint, keys: { p256dh: ecdh.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") } }
}
const register = (input = subscription()) => registerPushDevice({ subscription: input }, "https://opex.test", "dono")
const payload = workbenchPushPayload({ id: "a".repeat(24), taskId: "t1", taskCode: "OPE-1", taskTitle: "Tarefa" }, { key: "form:f1", reason: "Aguardando você" })

beforeEach(() => {
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", randomBytes(32).toString("base64"))
    mocks.vapid.docs.length = 0
    mocks.devices.docs.length = 0
    mocks.audit.mockReset()
    mocks.log.mockReset()
    mocks.fetch.mockReset().mockResolvedValue(new Response(null, { status: 201 }))
})

describe("chaves e inscrições", () => {
    it("gera um par só, com a privada cifrada", async () => {
        const [first, second] = await Promise.all([vapidPublicKey(), vapidPublicKey()])
        expect(first).toBe(second)
        expect(mocks.vapid.docs).toHaveLength(1)
        expect(mocks.vapid.docs[0]!.privateKey).toMatchObject({ iv: expect.any(String), ct: expect.any(String) })
    })

    it("registrar de novo não duplica nem repete a auditoria; o endereço nunca fica em claro", async () => {
        const input = subscription()
        const { id } = await register(input)
        expect(await register(input)).toEqual({ id })
        expect(mocks.devices.docs).toHaveLength(1)
        expect(mocks.audit).toHaveBeenCalledTimes(1)
        expect(JSON.stringify([mocks.devices.docs, mocks.audit.mock.calls])).not.toContain("segredo-do-dispositivo")
    })

    it("a inscrição trocada pelo navegador substitui a anterior", async () => {
        await register()
        const { id } = await registerPushDevice({ subscription: subscription("https://push.test/nova"), replaces: ENDPOINT }, "https://opex.test", "dono")
        expect(mocks.devices.docs.map((doc) => doc._id)).toEqual([id])
    })
})

describe("envio", () => {
    it("assina, cifra e envia com validade, tópico da mesa e prazo", async () => {
        const { id } = await register()
        expect(await sendToDevice(id, payload)).toBe("sent")
        const [url, init] = mocks.fetch.mock.calls[0]!
        expect(url).toBe(ENDPOINT)
        expect(init.headers).toMatchObject({ TTL: "86400", Topic: "a".repeat(24), Urgency: "high", "Content-Encoding": "aes128gcm" })
        expect(init.headers.Authorization).toMatch(/^vapid /)
        expect(init.signal).toBeInstanceOf(AbortSignal)
        expect(Buffer.from(init.body).toString("latin1")).not.toContain("OPE-1")
        expect(payload).toMatchObject({ title: "OPE-1 · Tarefa", body: "Aguardando você", tag: "a".repeat(24) })
    })

    it("não sai se o aviso deixou de valer, e a inscrição fica", async () => {
        const { id } = await register()
        expect(await sendToDevice(id, payload, async () => false)).toBe("stale")
        expect(mocks.fetch).not.toHaveBeenCalled()
        expect(mocks.devices.docs).toHaveLength(1)
    })

    it.each([
        ["https://web.push.apple.com/abc", true],
        [ENDPOINT, undefined],
    ])("%s: marca o aviso que precisa aparecer", async (endpoint, mustShow) => {
        const { id } = await register(subscription(endpoint))
        await sendToDevice(id, payload)
        expect(JSON.parse(String(vi.mocked(webPush.generateRequestDetails).mock.lastCall![1])).mustShow).toBe(mustShow)
    })

    it.each([404, 410])("%i remove a inscrição", async (status) => {
        const { id } = await register()
        mocks.fetch.mockResolvedValue(new Response(null, { status }))
        expect(await sendToDevice(id, payload)).toBe("gone")
        expect(mocks.devices.docs).toHaveLength(0)
    })

    it.each([429, 503])("%i mantém a inscrição para tentar de novo", async (status) => {
        const { id } = await register()
        mocks.fetch.mockResolvedValue(new Response(null, { status }))
        expect(await sendToDevice(id, payload)).toBe("retry")
        expect(mocks.devices.docs).toHaveLength(1)
    })

    it("falha de rede vira nova tentativa, sem o endereço no log", async () => {
        const { id } = await register()
        mocks.fetch.mockRejectedValue(new TypeError(`fetch failed: ${ENDPOINT}`))
        expect(await sendToDevice(id, payload)).toBe("retry")
        expect(mocks.log).toHaveBeenCalled()
        expect(JSON.stringify(mocks.log.mock.calls)).not.toContain("push.test")
    })

    it("o teste explica a falha", async () => {
        const { id } = await register()
        await expect(sendTestPush(id)).resolves.toBeUndefined()
        mocks.fetch.mockResolvedValue(new Response(null, { status: 503 }))
        await expect(sendTestPush(id)).rejects.toMatchObject({ code: "PUSH_SEND_FAILED" })
        await expect(sendTestPush("0".repeat(64))).rejects.toMatchObject({ code: "PUSH_DEVICE_GONE" })
    })
})

describe("rotas /api/push", () => {
    const post = (body: unknown) => POST(new Request("https://opex.test/api/push/subscriptions", { method: "POST", body: JSON.stringify(body) }) as never, { params: Promise.resolve({}) } as never)

    it("registra devolvendo só o id e desativa por ele", async () => {
        const response = await post({ subscription: subscription() })
        const { data } = await response.json()
        expect(Object.keys(data)).toEqual(["id"])
        const removed = await DELETE(new Request("https://opex.test") as never, { params: Promise.resolve({ deviceId: data.id }) } as never)
        expect(removed.status).toBe(200)
        expect(mocks.devices.docs).toHaveLength(0)
    })

    it("guarda a mesa em foco; sair só apaga a marca da própria janela", async () => {
        const { id } = await register()
        const report = async (windowId: string, workbenchId: string | null) => (await VIEWING(new Request("https://opex.test/api/push/viewing", { method: "POST", body: JSON.stringify({ deviceId: id, windowId, workbenchId }) }) as never, { params: Promise.resolve({}) } as never)).status
        expect(await report("j1", "a".repeat(24))).toBe(200)
        expect(await report("j2", "b".repeat(24))).toBe(200)
        await report("j1", null)
        expect(await pushViewing(id)).toMatchObject({ workbenchId: "b".repeat(24), windowId: "j2" })
        await report("j2", null)
        expect(await pushViewing(id)).toBeNull()
        expect(await report("j1", "x")).toBe(400)
    })

    it("recusa endereço sem HTTPS e chave inválida", async () => {
        expect((await post({ subscription: subscription("http://push.test/x") })).status).toBe(400)
        expect((await post({ subscription: { ...subscription(), keys: { p256dh: "x", auth: "y" } } })).status).toBe(400)
    })

    it("exige sessão do dono: sem sessão ou com sessão do portal, não passa", () => {
        expect(resolveAuthDecision("/api/push/subscriptions", null).action).not.toBe("allow")
        expect(resolveAuthDecision("/api/push/subscriptions", { kind: "client" } as never).action).not.toBe("allow")
    })
})
