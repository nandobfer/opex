import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { localLookup, startPushService } from "../../helpers/push-service"

/** Conexão real (TLS local): o que importa é o que chega, e quando, ao serviço de entrega. */

const guard = vi.hoisted(() => ({ check: vi.fn(), lookup: vi.fn() }))

vi.mock("node:https", async (original) => {
    const actual = await original<typeof import("node:https")>()
    return { ...actual, request: (await import("../../helpers/push-service")).pskRequest(actual.request) }
})
vi.mock("guarded-fetch", async (original) => ({ ...(await original<typeof import("guarded-fetch")>()), assertUrlIsSafeToFetch: guard.check, createGuardedLookup: () => guard.lookup }))

import { openPushConnection } from "@/features/push/server/connection"

let service: Awaited<ReturnType<typeof startPushService>>
let endpoint: string
const signal = () => AbortSignal.timeout(5_000)

beforeEach(async () => {
    service = await startPushService()
    endpoint = `https://push.test:${service.port}/entrega/abc`
    guard.check.mockReset().mockImplementation(async (url: string) => ({ url: new URL(url), hostname: "push.test" }))
    guard.lookup.mockReset().mockImplementation(localLookup)
})
afterEach(() => service.close())

describe("conexão com o serviço de entrega", () => {
    it("aberta, nada foi enviado; o aviso só sai no envio", async () => {
        const connection = await openPushConnection(endpoint, signal())
        await vi.waitFor(() => expect(service.sockets.size).toBe(1))
        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(service.state.received).toBe(0)
        expect(connection.posted).toBe(false)

        expect(await connection.post({ TTL: 60, Topic: "mesa", "Content-Length": 3 }, Buffer.from("abc"))).toBe(201)
        expect(connection.posted).toBe(true)
        expect(service.requests).toHaveLength(1)
        expect(service.requests[0]).toMatchObject({ method: "POST", url: "/entrega/abc", headers: { ttl: "60", topic: "mesa", "content-length": "3" }, body: Buffer.from("abc") })
        connection.close()
    })

    it("com o DNS parado, desiste no prazo sem conectar", async () => {
        guard.lookup.mockImplementation(() => undefined)
        await expect(openPushConnection(endpoint, AbortSignal.timeout(100))).rejects.toThrow()
        expect(service.sockets.size).toBe(0)
    })

    it("a conexão que caiu antes do envio falha sem dizer que o aviso saiu", async () => {
        const connection = await openPushConnection(endpoint, signal())
        await vi.waitFor(() => expect(service.sockets.size).toBe(1))
        service.dropConnections()
        await new Promise((resolve) => setTimeout(resolve, 50))
        await expect(connection.post({}, Buffer.from("abc"))).rejects.toThrow()
        expect(connection.posted).toBe(false)
        expect(service.requests).toHaveLength(0)
    })

    it.each(["drop", "silence"] as const)("depois do envio, a falha (%s) deixa a entrega incerta", async (reply) => {
        service.state.reply = reply
        const connection = await openPushConnection(endpoint, AbortSignal.timeout(500))
        await expect(connection.post({}, Buffer.from("abc"))).rejects.toThrow()
        expect(connection.posted).toBe(true)
        expect(service.requests).toHaveLength(1)
    })

    it("recusa endereço interno antes de conectar e na resolução do nome", async () => {
        const real = await vi.importActual<typeof import("guarded-fetch")>("guarded-fetch")
        guard.check.mockImplementation(real.assertUrlIsSafeToFetch)
        await expect(openPushConnection(`https://127.0.0.1:${service.port}/`, signal())).rejects.toMatchObject({ code: "hostname_unsafe" })
        await expect(openPushConnection("http://push.test/", signal())).rejects.toMatchObject({ code: "protocol_not_allowed" })

        // O nome mudou de endereço entre a checagem e a conexão: vale a recusa do `lookup`.
        guard.check.mockImplementation(async (url: string) => ({ url: new URL(url), hostname: "push.test" }))
        guard.lookup.mockImplementation((_host, _options, callback) => callback(new real.GuardedFetchError("hostname_unsafe", "interno"), ""))
        await expect(openPushConnection(endpoint, signal())).rejects.toMatchObject({ code: "hostname_unsafe" })
        expect(service.sockets.size).toBe(0)
    })
})
