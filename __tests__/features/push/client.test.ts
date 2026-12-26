/** @vitest-environment happy-dom */

import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), remove: vi.fn() }))
vi.mock("@/lib/api", () => ({ api: { get: mocks.get, post: mocks.post, delete: mocks.remove }, unwrapApi: (response: { data: unknown }) => response.data }))
vi.mock("@/features/push/support", () => ({ pushSupport: () => "ready", readPushEnvironment: () => ({}) }))

import { disablePushDevice, enablePushDevice, readPushDevice, reportPushViewing, syncPushDevice, testPushDevice } from "@/features/push/client"

const config = { data: { data: { publicKey: "AQAB" } } }
let endpoint: string
let current: { endpoint: string; options: { applicationServerKey: null }; toJSON: () => unknown; unsubscribe: () => Promise<boolean> } | null
const subscribe = vi.fn(async () => {
    current = {
        endpoint,
        options: { applicationServerKey: null },
        toJSON: () => ({ endpoint }),
        unsubscribe: async () => {
            current = null
            return true
        },
    }
    return current
})

beforeEach(() => {
    vi.clearAllMocks()
    endpoint = "https://push.test/a"
    current = null
    mocks.get.mockReset().mockResolvedValue(config)
    mocks.post.mockReset().mockResolvedValue({ data: { data: { id: "d1" } } })
    mocks.remove.mockReset().mockResolvedValue({})
    const store = new Map<string, Response>()
    vi.stubGlobal("caches", { open: async () => ({ match: async (url: string) => store.get(url)?.clone(), put: async (url: string, response: Response) => void store.set(url, response) }) })
    const tails = new Map<string, Promise<unknown>>()
    const request = (name: string, run: () => Promise<unknown>) => {
        const result = (tails.get(name) ?? Promise.resolve()).then(run)
        tails.set(name, result.catch(() => undefined))
        return result
    }
    Object.defineProperty(navigator, "locks", { value: { request }, configurable: true })
    Object.defineProperty(navigator, "serviceWorker", { value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => current, subscribe } }) }, configurable: true })
    vi.stubGlobal("Notification", { permission: "granted", requestPermission: async () => "granted" })
})

describe("desativar prevalece sobre o que está em andamento", () => {
    it.each([
        ["a sincronização", () => syncPushDevice()],
        ["o envio de teste", () => testPushDevice().catch(() => undefined)],
    ])("%s de outra aba, presa no GET, não recria a inscrição", async (_, start) => {
        await enablePushDevice()
        let release!: (value: unknown) => void
        mocks.get.mockReturnValue(new Promise((resolve) => (release = resolve)))
        const other = start()
        await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
        expect(await disablePushDevice()).toBe("inactive")
        release(config)
        await other
        expect(current).toBeNull()
        expect(subscribe).toHaveBeenCalledTimes(1)
        expect(mocks.post).toHaveBeenCalledTimes(1)
        expect(await readPushDevice()).toBe("inactive")
    })

    it("com o registro já a caminho, a desativação espera e remove o que ele criou", async () => {
        await enablePushDevice()
        current = null
        let release!: (value: unknown) => void
        mocks.post.mockReturnValue(new Promise((resolve) => (release = resolve)))
        const sync = syncPushDevice()
        await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2))
        const disable = disablePushDevice()
        release({ data: { data: { id: "d1" } } })
        await Promise.all([sync, disable])
        expect(current).toBeNull()
        expect(mocks.remove).toHaveBeenCalledTimes(1)
    })
})

describe("uma tentativa que falha só desfaz a própria mudança", () => {
    /** Próxima chamada presa até `fail()`. */
    const hold = (mock: typeof mocks.get) => {
        let fail!: (error: Error) => void
        mock.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
        return () => fail(new Error("rede"))
    }

    it.each([
        ["mais nova", true],
        ["mais antiga", false],
    ])("ativação %s que dá certo em outra aba fica, mesmo que esta falhe depois", async (_, newer) => {
        let release!: (value: unknown) => void
        const succeed = () => mocks.get.mockReturnValueOnce(new Promise((resolve) => (release = resolve)))
        let fail!: () => void
        if (newer) fail = hold(mocks.get)
        else succeed()
        const first = enablePushDevice()
        await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1))
        if (newer) succeed()
        else fail = hold(mocks.get)
        const second = enablePushDevice()
        await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))

        const [good, bad] = newer ? [second, first] : [first, second]
        release(config)
        expect(await good).toBe("active")
        fail()
        await expect(bad).rejects.toThrow("rede")
        expect(current).not.toBeNull()
        expect(await readPushDevice()).toBe("active")
    })

    it("duas ativações que falham deixam o dispositivo desligado", async () => {
        const failures = [hold(mocks.get), hold(mocks.get)]
        const attempts = [enablePushDevice(), enablePushDevice()].map((attempt) => expect(attempt).rejects.toThrow("rede"))
        await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
        failures.forEach((fail) => fail())
        await Promise.all(attempts)
        await syncPushDevice()
        expect(current).toBeNull()
        expect(await readPushDevice()).toBe("inactive")
    })

    it("desativação que falha não religa o que outra aba desativou", async () => {
        await enablePushDevice()
        const fail = hold(mocks.remove)
        const first = disablePushDevice()
        await vi.waitFor(() => expect(mocks.remove).toHaveBeenCalledTimes(1))
        const second = disablePushDevice()
        fail()
        await expect(first).rejects.toThrow("rede")
        expect(await second).toBe("inactive")
        await syncPushDevice()
        expect(current).toBeNull()
    })
})

describe("inscrição do dispositivo", () => {
    it("ao abrir, refaz a que o navegador perdeu e não ativa quem nunca ativou", async () => {
        await syncPushDevice()
        expect(subscribe).not.toHaveBeenCalled()
        await enablePushDevice()
        current = null
        await syncPushDevice()
        expect(current).not.toBeNull()
    })

    it("falha ao ativar não deixa inscrição nem ativa sozinha depois", async () => {
        mocks.post.mockRejectedValueOnce(new Error("rede"))
        await expect(enablePushDevice()).rejects.toThrow("rede")
        expect(current).toBeNull()
        await syncPushDevice()
        expect(current).toBeNull()
    })

    it("falha ao desativar mantém ativada", async () => {
        await enablePushDevice()
        mocks.remove.mockRejectedValueOnce(new Error("rede"))
        await expect(disablePushDevice()).rejects.toThrow("rede")
        expect(await readPushDevice()).toBe("active")
    })

    it("só o Safari informa ao servidor a mesa em foco, com o instante observado na hora do servidor", async () => {
        const report = (seq: number, observedAt: number) => reportPushViewing({ workbenchId: "w1", windowId: "janela", seq, observedAt })
        await enablePushDevice()
        await report(1, 0)
        expect(mocks.post).toHaveBeenCalledTimes(1)
        endpoint = "https://web.push.apple.com/abc"
        current = null
        await syncPushDevice()

        const clock = vi.spyOn(performance, "now").mockReturnValue(1_000)
        // O relógio do servidor está horas à frente do aparelho: só a resposta dele conta.
        mocks.post.mockResolvedValue({ data: { data: { now: 9_000_000 } } })
        await report(2, 900)
        expect(mocks.post).toHaveBeenLastCalledWith("/push/viewing", { deviceId: expect.stringMatching(/^[a-f0-9]{64}$/), windowId: "janela", workbenchId: "w1", seq: 2, seenAt: null }, expect.anything())
        // Observado 4 s depois daquela resposta e enviado só aos 60 s: vale o instante observado.
        clock.mockReturnValue(61_000)
        await report(3, 5_000)
        expect(mocks.post.mock.lastCall![1]).toMatchObject({ seq: 3, seenAt: 9_004_000 })
        clock.mockRestore()
    })
})
