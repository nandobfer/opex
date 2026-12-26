import type * as https from "node:https"
import type { AddressInfo, LookupFunction, Socket } from "node:net"

/**
 * Serviço de entrega de mentira, com TLS de verdade em `127.0.0.1` (chave combinada, sem certificado). O teste troca o
 * `request` do `node:https` por `pskRequest` e a checagem de endereço do `guarded-fetch`, que recusaria o endereço local.
 */
const PSK = { ciphers: "PSK-AES128-GCM-SHA256", maxVersion: "TLSv1.2" } as const
const key = Buffer.from("0123456789abcdef0123456789abcdef", "hex")

/** `request` é o original: o mock do `node:https` importa este arquivo, que por isso não pode importá-lo no topo. */
export const pskRequest = (request: typeof https.request) => (url: URL, options: https.RequestOptions) =>
    request(url, { ...options, ...PSK, checkServerIdentity: () => undefined, pskCallback: () => ({ psk: key, identity: "teste" }) } as https.RequestOptions)

export const localLookup: LookupFunction = (_host, options, callback) => (options.all ? callback(null, [{ address: "127.0.0.1", family: 4 }]) : callback(null, "127.0.0.1", 4))

export async function startPushService() {
    const requests: { method?: string; url?: string; headers: https.RequestOptions["headers"]; body: Buffer }[] = []
    const sockets = new Set<Socket>()
    /** Bytes recebidos já decifrados, inclusive de requisição incompleta. */
    const state = { received: 0, reply: 201 as number | "drop" | "silence" }
    const { createServer } = await import("node:https")
    const server = createServer({ ...PSK, pskCallback: () => key } as https.ServerOptions, (request, response) => {
        const chunks: Buffer[] = []
        request.on("data", (chunk: Buffer) => chunks.push(chunk))
        request.on("end", () => {
            requests.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks) })
            if (state.reply === "drop") request.socket.destroy()
            else if (state.reply !== "silence") response.writeHead(state.reply).end()
        })
    })
    server.on("secureConnection", (socket: Socket) => {
        sockets.add(socket)
        socket.on("error", () => undefined)
        socket.on("data", (chunk: Buffer) => (state.received += chunk.length))
        socket.on("close", () => sockets.delete(socket))
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    return {
        requests,
        sockets,
        state,
        port: (server.address() as AddressInfo).port,
        dropConnections: () => sockets.forEach((socket) => socket.destroy()),
        close: () => {
            sockets.forEach((socket) => socket.destroy())
            return new Promise<void>((resolve) => server.close(() => resolve()))
        },
    }
}
