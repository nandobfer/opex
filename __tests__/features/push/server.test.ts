import { createECDH, randomBytes } from "node:crypto"
import * as webPush from "web-push"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryModel } from "../../helpers/memory-model"

const mocks = vi.hoisted(() => ({ vapid: null as unknown as MemoryModel, devices: null as unknown as MemoryModel, open: vi.fn(), post: vi.fn(), close: vi.fn(), audit: vi.fn(), log: vi.fn() }))

vi.mock("web-push", async (original) => {
    const actual = await original<typeof import("web-push")>()
    return { ...actual, generateRequestDetails: vi.fn(actual.generateRequestDetails) }
})
vi.mock("@/features/push/server/connection", () => ({ openPushConnection: mocks.open }))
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
const payload = workbenchPushPayload({ id: "a".repeat(24), taskId: "t1", taskCode: "OPE-1", taskTitle: "Tarefa" }, [{ key: "form:f1", reason: "Aguardando você" }])
const compose = async () => payload

beforeEach(() => {
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", randomBytes(32).toString("base64"))
    mocks.vapid.docs.length = 0
    mocks.devices.docs.length = 0
    mocks.audit.mockReset()
    mocks.log.mockReset()
    mocks.post.mockReset().mockResolvedValue(201)
    mocks.close.mockReset()
    mocks.open.mockReset().mockImplementation(async () => ({ posted: true, post: mocks.post, close: mocks.close }))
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
        expect(await sendToDevice(id, compose)).toBe("sent")
        const [url, signal] = mocks.open.mock.calls[0]!
        const [headers, body] = mocks.post.mock.calls[0]!
        expect(url).toBe(ENDPOINT)
        expect(headers).toMatchObject({ TTL: 86400, Topic: "a".repeat(24), Urgency: "high", "Content-Encoding": "aes128gcm" })
        expect(headers.Authorization).toMatch(/^vapid /)
        expect(signal).toBeInstanceOf(AbortSignal)
        expect(Buffer.from(body).toString("latin1")).not.toContain("OPE-1")
        expect(payload).toMatchObject({ title: "OPE-1 · Tarefa", body: "Aguardando você", tag: "a".repeat(24) })
    })

    it("não sai se o aviso deixou de valer, e a inscrição fica", async () => {
        const { id } = await register()
        expect(await sendToDevice(id, async () => null)).toBe("stale")
        expect(mocks.post).not.toHaveBeenCalled()
        expect(mocks.close).toHaveBeenCalled()
        expect(mocks.devices.docs).toHaveLength(1)
    })

    it.each([
        ["https://web.push.apple.com/abc", true],
        [ENDPOINT, undefined],
    ])("%s: marca o aviso que precisa aparecer", async (endpoint, mustShow) => {
        const { id } = await register(subscription(endpoint))
        await sendToDevice(id, compose)
        expect(JSON.parse(String(vi.mocked(webPush.generateRequestDetails).mock.lastCall![1])).mustShow).toBe(mustShow)
    })

    it.each([404, 410])("%i remove a inscrição", async (status) => {
        const { id } = await register()
        mocks.post.mockResolvedValue(status)
        expect(await sendToDevice(id, compose)).toBe("gone")
        expect(mocks.devices.docs).toHaveLength(0)
    })

    it.each([429, 503])("%i mantém a inscrição para tentar de novo", async (status) => {
        const { id } = await register()
        mocks.post.mockResolvedValue(status)
        expect(await sendToDevice(id, compose)).toBe("retry")
        expect(mocks.devices.docs).toHaveLength(1)
    })

    const APPLE = "https://web.push.apple.com/abc"

    it("não conectou: nada foi entregue, tenta de novo até no Safari, sem registrar o envio", async () => {
        mocks.open.mockRejectedValue(new Error("conexão"))
        const mark = vi.fn()
        expect(await sendToDevice((await register(subscription(APPLE))).id, compose, mark)).toBe("retry")
        expect(mark).not.toHaveBeenCalled()
    })

    it.each([
        ["caiu antes de o aviso sair: nada foi entregue", false, "retry"],
        ["caiu depois: pode ter sido entregue, e só o Safari não repete", true, "unknown"],
    ])("a conexão %s", async (_, posted, safari) => {
        mocks.post.mockRejectedValue(new Error("conexão"))
        mocks.open.mockImplementation(async () => ({ posted, post: mocks.post, close: mocks.close }))
        expect(await sendToDevice((await register(subscription(APPLE))).id, compose)).toBe(safari)
        expect(await sendToDevice((await register()).id, compose)).toBe("retry")
    })

    it("no Safari, marca e relê antes do envio; nos outros, só lê e envia", async () => {
        const steps: string[] = []
        const composeStep = async () => {
            steps.push("ler")
            return payload
        }
        const mark = async () => {
            // A releitura só vale se começar depois de confirmada a marca.
            await new Promise((resolve) => setTimeout(resolve, 5))
            steps.push("marcar")
        }
        mocks.open.mockImplementation(async () => {
            steps.push("conectar")
            return { posted: true, post: mocks.post, close: mocks.close }
        })
        mocks.post.mockImplementation(async () => {
            steps.push("enviar")
            return 201
        })
        await sendToDevice((await register(subscription(APPLE))).id, composeStep, mark)
        await sendToDevice((await register()).id, composeStep, mark)
        expect(steps).toEqual(["conectar", "ler", "marcar", "ler", "enviar", "conectar", "ler", "enviar"])
    })

    it("sem a marca gravada, o aviso não sai", async () => {
        const failed = new Error("a entrega mudou")
        await expect(sendToDevice((await register(subscription(APPLE))).id, compose, () => Promise.reject(failed))).rejects.toBe(failed)
        expect(mocks.post).not.toHaveBeenCalled()
        expect(mocks.close).toHaveBeenCalled()
    })

    it("depois da marca, sai o que foi relido, e nada se o aviso deixou de valer", async () => {
        const { id } = await register(subscription(APPLE))
        const reread = (next: typeof payload | null) => vi.fn(async () => next).mockResolvedValueOnce(payload)
        expect(await sendToDevice(id, reread(null), async () => {})).toBe("stale")
        expect(mocks.post).not.toHaveBeenCalled()
        expect(await sendToDevice(id, reread({ ...payload, body: "Aguardando outra coisa" }), async () => {})).toBe("sent")
        expect(JSON.parse(String(vi.mocked(webPush.generateRequestDetails).mock.lastCall![1])).body).toBe("Aguardando outra coisa")
    })

    it("falha de rede vira nova tentativa, sem o endereço no log", async () => {
        const { id } = await register()
        mocks.post.mockRejectedValue(new TypeError(`falha: ${ENDPOINT}`))
        expect(await sendToDevice(id, compose)).toBe("retry")
        expect(mocks.log).toHaveBeenCalled()
        expect(JSON.stringify(mocks.log.mock.calls)).not.toContain("push.test")
    })

    it("o teste explica a falha", async () => {
        const { id } = await register()
        await expect(sendTestPush(id)).resolves.toBeUndefined()
        mocks.post.mockResolvedValue(503)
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

    describe("mesa em foco", () => {
        const [A, B] = ["a".repeat(24), "b".repeat(24)]
        const report = (id: string, windowId: string, seq: number, workbenchId: string | null, seenAt: number | null = null) =>
            VIEWING(new Request("https://opex.test/api/push/viewing", { method: "POST", body: JSON.stringify({ deviceId: id, windowId, workbenchId, seq, seenAt }) }) as never, { params: Promise.resolve({}) } as never)

        it("guarda o instante observado e responde a hora do servidor; sair só apaga a marca da própria janela", async () => {
            const { id } = await register()
            const { data } = await (await report(id, "j1", 1, A)).json()
            expect(Math.abs(data.now - Date.now())).toBeLessThan(5_000)
            await report(id, "j2", 1, B, 1_000)
            await report(id, "j1", 2, null)
            expect(await pushViewing(id)).toMatchObject({ workbenchId: B, windowId: "j2", seenAt: new Date(1_000) })
            await report(id, "j2", 2, null)
            expect((await pushViewing(id))?.workbenchId).toBeNull()
            expect((await report(id, "j1", 3, "x")).status).toBe(400)
        })

        it("ignora o relato que chega depois do seguinte da mesma janela", async () => {
            const { id } = await register()
            await report(id, "j1", 1, A)
            await report(id, "j1", 3, null)
            await report(id, "j1", 2, A)
            expect((await pushViewing(id))?.workbenchId).toBeNull()
        })

        it("a saída vale mesmo se a entrada ainda não chegou", async () => {
            const { id } = await register()
            await report(id, "j1", 2, null)
            await report(id, "j1", 1, A)
            expect((await pushViewing(id))?.workbenchId).toBeNull()
        })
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
