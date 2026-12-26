import { request as httpsRequest } from "node:https"

/** Conexão com o serviço de entrega, já aberta (DNS e TLS) e sem nada enviado. */
export interface PushConnection {
    /** O aviso começou a sair: a partir daqui, uma falha não diz se ele foi aceito. */
    readonly posted: boolean
    /** Envia e devolve o status. Rejeita sem enviar (`posted` falso) se a conexão já caiu. */
    post(headers: Record<string, string | number>, body: Buffer): Promise<number>
    close(): void
}

/**
 * Abre a conexão antes de haver o que enviar, para quem envia decidir com ela pronta. O `fetch` junta as duas coisas numa
 * chamada só; aqui o `node:https` só escreve no `end`. O endereço vem do navegador: a mesma checagem do `guarded-fetch` recusa
 * destino interno, e o `lookup` a repete no endereço em que o socket conecta. Uma conexão por envio, sem redirecionamento.
 */
export async function openPushConnection(endpoint: string, signal: AbortSignal): Promise<PushConnection> {
    const { assertUrlIsSafeToFetch, createGuardedLookup } = await import("guarded-fetch")
    const { url } = await assertUrlIsSafeToFetch(endpoint, { httpsOnly: true })
    const request = httpsRequest(url, { method: "POST", agent: false, lookup: createGuardedLookup(), signal })
    let settled = false
    let posted = false
    const status = new Promise<number>((resolve, reject) => {
        request.once("response", (response) => resolve(response.statusCode ?? 0))
        request.on("error", reject)
    }).finally(() => (settled = true))
    // A conexão pode cair enquanto ninguém espera a resposta.
    status.catch(() => undefined)
    await Promise.race([status, new Promise<void>((resolve) => request.once("socket", (socket) => socket.once("secureConnect", resolve)))])
    return {
        get posted() {
            return posted
        },
        post(headers, body) {
            if (settled || request.destroyed) return status
            for (const [name, value] of Object.entries(headers)) request.setHeader(name, value)
            posted = true
            request.end(body)
            return status
        },
        close: () => void request.destroy(),
    }
}
