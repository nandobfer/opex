import { beforeEach, describe, expect, it, vi } from "vitest"
import { buildServiceWorkerScript, serviceWorkerConfig } from "@/features/pwa/service-worker"

const ORIGIN = "https://opex.test"
const payload = { kind: "workbench", title: "OPE-1 · Tarefa", body: "Aguardando revisão do plano", url: "/desenvolvimento/t1", tag: "w1", workbenchId: "w1", keys: ["stage:x"] }

/** Janela simulada: `viewing` é a mesa na tela; `null` não responde às mensagens. */
function fakeWindow(path: string, options: { focused?: boolean; viewing?: string; silent?: boolean } = {}) {
    const client = {
        url: `${ORIGIN}${path}`,
        focused: options.focused ?? false,
        messages: [] as { type: string; url?: string }[],
        postMessage: (message: { type: string; workbenchId?: string; url?: string }, [port]: MessagePort[]) => {
            client.messages.push(message)
            if (options.silent) return
            port!.postMessage(message.type === "opex:push-viewing" ? message.workbenchId === options.viewing : true)
        },
        focus: vi.fn(async () => client),
        navigate: vi.fn(async () => client),
    }
    return client
}

function setup(windows: ReturnType<typeof fakeWindow>[] = [], basePath = "") {
    const listeners = new Map<string, (event: Record<string, unknown>) => void>()
    const state = new Map<string, Response>()
    const self = {
        location: { origin: ORIGIN },
        navigator: { locks: { request: vi.fn(async (_: string, run: () => Promise<unknown>) => run()) } },
        caches: { open: async () => ({ match: async (url: string) => state.get(url)?.clone(), put: async (url: string, response: Response) => void state.set(url, response) }) },
        clients: { claim: vi.fn(), matchAll: vi.fn(async () => windows), openWindow: vi.fn(async () => null) },
        registration: { showNotification: vi.fn(async () => undefined), pushManager: { subscribe: vi.fn(async () => ({ toJSON: () => ({ endpoint: "nova" }) })) } },
        fetch: vi.fn(async () => new Response(JSON.stringify({ data: { publicKey: "chave" } }))),
        addEventListener: (type: string, listener: (event: Record<string, unknown>) => void) => listeners.set(type, listener),
    }
    new Function("self", buildServiceWorkerScript(serviceWorkerConfig("v1", basePath)))(self)
    const dispatch = async (type: string, event: Record<string, unknown>) => {
        const pending: Promise<unknown>[] = []
        listeners.get(type)!({ ...event, waitUntil: (promise: Promise<unknown>) => pending.push(promise) })
        await Promise.all(pending)
    }
    const close = vi.fn()
    return { self, state, close, push: (data: unknown = payload) => dispatch("push", { data: { json: () => data } }), click: () => dispatch("notificationclick", { notification: { data: payload, close } }), dispatch }
}

beforeEach(() => vi.useRealTimers())

describe("push no service worker", () => {
    it("mostra a tarefa e o motivo; o pedido novo da mesma mesa substitui e alerta de novo", async () => {
        const env = setup()
        await env.push()
        expect(env.self.registration.showNotification).toHaveBeenCalledWith("OPE-1 · Tarefa", expect.objectContaining({ body: "Aguardando revisão do plano", tag: "w1", renotify: true }))
    })

    it("não mostra quando a janela em foco já exibe a mesa", async () => {
        const env = setup([fakeWindow("/desenvolvimento/t1", { focused: true, viewing: "w1" })])
        await env.push()
        expect(env.self.registration.showNotification).not.toHaveBeenCalled()
    })

    it.each([
        ["em foco em outra tela", { focused: true, viewing: "w2" }],
        ["na mesa, mas sem foco", { focused: false, viewing: "w1" }],
        ["em foco que não responde", { focused: true, silent: true }],
    ])("mostra com a janela %s", async (_, options) => {
        const env = setup([fakeWindow("/desenvolvimento/t1", options)])
        await env.push()
        expect(env.self.registration.showNotification).toHaveBeenCalledTimes(1)
    })

    it("o mesmo pedido reenviado não alerta de novo; outro pedido da mesa alerta", async () => {
        const env = setup()
        await env.push()
        await env.push()
        expect(env.self.registration.showNotification).toHaveBeenCalledTimes(1)
        await env.push({ ...payload, keys: ["stage:y"] })
        expect(env.self.registration.showNotification).toHaveBeenCalledTimes(2)
    })

    it("reenviado só com parte dos pedidos do aviso anterior, também não alerta", async () => {
        const env = setup()
        await env.push({ ...payload, keys: ["permission:p1", "form:f1"] })
        await env.push({ ...payload, keys: ["form:f1"] })
        expect(env.self.registration.showNotification).toHaveBeenCalledTimes(1)
        await env.push({ ...payload, keys: ["form:f2", "form:f1"] })
        expect(env.self.registration.showNotification).toHaveBeenCalledTimes(2)
    })

    it("onde todo push precisa aparecer, mostra até com a mesa em foco", async () => {
        const env = setup([fakeWindow("/desenvolvimento/t1", { focused: true, viewing: "w1" })])
        await env.push({ ...payload, mustShow: true })
        expect(env.self.registration.showNotification).toHaveBeenCalledTimes(1)
    })

    it("o teste aparece mesmo com o Opex em foco", async () => {
        const env = setup([fakeWindow("/configuracoes/notificacoes", { focused: true, viewing: "w1" })])
        await env.push({ kind: "test", title: "Teste", body: "ok", url: "/configuracoes/notificacoes", tag: "opex-teste" })
        expect(env.self.registration.showNotification).toHaveBeenCalledTimes(1)
    })
})

describe("clique na notificação", () => {
    it("foca a janela que já mostra a mesa, sem navegar", async () => {
        const other = fakeWindow("/tarefas", { focused: true })
        const viewing = fakeWindow("/desenvolvimento/t1", { viewing: "w1" })
        const env = setup([other, viewing])
        await env.click()
        expect(env.close).toHaveBeenCalled()
        expect(viewing.focus).toHaveBeenCalled()
        expect(viewing.messages.map((message) => message.type)).toEqual(["opex:push-viewing"])
        expect(other.focus).not.toHaveBeenCalled()
    })

    it("foca uma janela do Opex e pede a navegação interna, sem recarregar", async () => {
        const app = fakeWindow("/tarefas")
        const env = setup([app])
        await env.click()
        expect(app.focus).toHaveBeenCalled()
        expect(app.messages.at(-1)).toEqual({ type: "opex:push-navigate", url: "/desenvolvimento/t1" })
        expect(app.navigate).not.toHaveBeenCalled()
    })

    it("janela que não responde é levada pelo navegador; sem janela do dono, abre uma nova", async () => {
        const login = fakeWindow("/login", { silent: true })
        const env = setup([login])
        await env.click()
        expect(login.navigate).toHaveBeenCalledWith("/desenvolvimento/t1")

        const portal = setup([fakeWindow("/base/cliente/acme"), fakeWindow("/outro-app")], "/base")
        await portal.click()
        expect(portal.self.clients.openWindow).toHaveBeenCalledWith("/base/desenvolvimento/t1")
    })
})

describe("troca da inscrição pelo navegador", () => {
    it("não refaz a inscrição que o dono desativou", async () => {
        const env = setup()
        // Desativada enquanto a chave pública era buscada.
        env.self.fetch.mockImplementationOnce(async () => {
            env.state.set("/__push-state/choice", new Response(JSON.stringify({ intent: "off" })))
            return new Response(JSON.stringify({ data: { publicKey: "chave" } }))
        })
        await env.dispatch("pushsubscriptionchange", { oldSubscription: { endpoint: "antiga", options: { applicationServerKey: null } } })
        expect(env.self.registration.pushManager.subscribe).not.toHaveBeenCalled()
        expect(env.self.fetch).toHaveBeenCalledTimes(1)
    })

    it("inscreve de novo e troca o registro no servidor", async () => {
        const env = setup()
        await env.dispatch("pushsubscriptionchange", { oldSubscription: { endpoint: "antiga", options: { applicationServerKey: null } } })
        expect(env.self.registration.pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: "chave" })
        const [url, init] = env.self.fetch.mock.calls.at(-1) as unknown as [string, RequestInit]
        expect(url).toBe("/api/push/subscriptions")
        expect(JSON.parse(String(init.body))).toEqual({ subscription: { endpoint: "nova" }, replaces: "antiga" })
    })
})
