import type { GuardedFetch } from "guarded-fetch"
import { loggerFor } from "@/lib/logger"
import type { PushPayload } from "../constants"
import type { PushSubscriptionInput } from "../schemas"
import { vapidKeys } from "./vapid"

const log = loggerFor({ module: "push" })

/** Validade do aviso no serviço de entrega, com o dispositivo desligado. */
const TTL_SECONDS = 24 * 60 * 60
/** Maior que o prazo de conexão do Node (10 s): assim "não conectou" não se confunde com "conectou e não respondeu". */
const TIMEOUT_MS = 15_000
/** Contato exigido pelo protocolo quando a origem do dispositivo não é HTTPS (só `localhost`). */
const FALLBACK_SUBJECT = "https://github.com/nandobfer/opex"

/** `gone`: a inscrição não existe mais; `retry`: falha passageira, nada foi entregue; `unknown`: a conexão caiu sem resposta
 *  e o serviço pode ter aceitado; `rejected`: recusa que repetir não resolve; `stale`: deixou de valer antes da entrega. */
export type PushOutcome = "sent" | "gone" | "retry" | "unknown" | "rejected" | "stale"

export interface PushTarget {
    /** Id do dispositivo (o único dado dele que vai para o log). */
    id: string
    subscription: PushSubscriptionInput
    origin: string | null
}

let guarded: Promise<GuardedFetch> | null = null

/** O endereço de entrega vem do navegador: a conexão passa pela checagem de endereço interno. */
const pushFetch = (): Promise<GuardedFetch> => (guarded ??= import("guarded-fetch").then(({ createGuardedFetch }) => createGuardedFetch({})))

export function pushOutcomeOf(status: number): PushOutcome {
    if (status >= 200 && status < 300) return "sent"
    if (status === 404 || status === 410) return "gone"
    return status === 408 || status === 429 || status >= 500 ? "retry" : "rejected"
}

/** A falha foi antes de a requisição sair (endereço ou conexão)? Na dúvida, não. */
function failedToConnect(error: unknown): boolean {
    for (let current = error, depth = 0; current instanceof Error && depth < 5; current = current.cause, depth++) {
        const { code, syscall } = current as NodeJS.ErrnoException
        if (code === "UND_ERR_CONNECT_TIMEOUT" || code === "hostname_unsafe" || current instanceof AggregateError) return true
        if (syscall && /^(connect$|query|getaddrinfo)/.test(syscall)) return true
    }
    return false
}

/**
 * Cifra, assina e entrega um aviso. Nunca lança por falha de rede. `compose` roda depois de tudo que demora a preparar;
 * `beforeRequest`, com a requisição já pronta, imediatamente antes de ela sair.
 */
export async function sendPush(target: PushTarget, compose: () => Promise<PushPayload | null>, beforeRequest?: () => Promise<unknown>): Promise<PushOutcome> {
    const [{ generateRequestDetails }, keys, deliver] = await Promise.all([import("web-push"), vapidKeys(), pushFetch()])
    const payload = await compose()
    if (!payload) return "stale"
    const details = generateRequestDetails(target.subscription, JSON.stringify(payload), {
        vapidDetails: { subject: target.origin ?? FALLBACK_SUBJECT, ...keys },
        TTL: TTL_SECONDS,
        urgency: "high",
        topic: payload.tag,
        contentEncoding: "aes128gcm",
    })
    // O tamanho do corpo é calculado pelo próprio fetch.
    const headers = Object.fromEntries(Object.entries(details.headers).filter(([name]) => name.toLowerCase() !== "content-length").map(([name, value]) => [name, String(value)]))
    const body = details.body ? new Uint8Array(details.body) : null
    await beforeRequest?.()
    try {
        const response = await deliver(details.endpoint, { method: details.method, headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) })
        await response.body?.cancel().catch(() => undefined)
        const outcome = pushOutcomeOf(response.status)
        if (outcome !== "sent") log.warn({ deviceId: target.id, status: response.status, outcome }, "[push] Aviso não entregue")
        return outcome
    } catch (error) {
        // Só a classe do erro: a mensagem do fetch pode trazer o endereço de entrega.
        log.warn({ deviceId: target.id, reason: error instanceof Error ? error.name : "desconhecido" }, "[push] Falha de rede no envio")
        return failedToConnect(error) ? "retry" : "unknown"
    }
}
