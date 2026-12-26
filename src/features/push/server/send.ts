import type { GuardedFetch } from "guarded-fetch"
import { loggerFor } from "@/lib/logger"
import type { PushPayload } from "../constants"
import type { PushSubscriptionInput } from "../schemas"
import { vapidKeys } from "./vapid"

const log = loggerFor({ module: "push" })

/** Validade do aviso no serviço de entrega, com o dispositivo desligado. */
const TTL_SECONDS = 24 * 60 * 60
const TIMEOUT_MS = 10_000
/** Contato exigido pelo protocolo quando a origem do dispositivo não é HTTPS (só `localhost`). */
const FALLBACK_SUBJECT = "https://github.com/nandobfer/opex"

/** `gone`: a inscrição não existe mais; `retry`: falha passageira; `rejected`: recusa que repetir não resolve;
 *  `stale`: o aviso deixou de valer antes da entrega. */
export type PushOutcome = "sent" | "gone" | "retry" | "rejected" | "stale"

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

/** Cifra, assina e entrega um aviso. Nunca lança por falha de rede. `stillValid` é conferido por último, logo antes da requisição. */
export async function sendPush(target: PushTarget, payload: PushPayload, stillValid?: () => Promise<boolean>): Promise<PushOutcome> {
    const { generateRequestDetails } = await import("web-push")
    const details = generateRequestDetails(target.subscription, JSON.stringify(payload), {
        vapidDetails: { subject: target.origin ?? FALLBACK_SUBJECT, ...(await vapidKeys()) },
        TTL: TTL_SECONDS,
        urgency: "high",
        topic: payload.tag,
        contentEncoding: "aes128gcm",
    })
    // O tamanho do corpo é calculado pelo próprio fetch.
    const headers = Object.fromEntries(Object.entries(details.headers).filter(([name]) => name.toLowerCase() !== "content-length").map(([name, value]) => [name, String(value)]))
    const deliver = await pushFetch()
    if (stillValid && !(await stillValid())) return "stale"
    try {
        const response = await deliver(details.endpoint, { method: details.method, headers, body: details.body ? new Uint8Array(details.body) : null, signal: AbortSignal.timeout(TIMEOUT_MS) })
        await response.body?.cancel().catch(() => undefined)
        const outcome = pushOutcomeOf(response.status)
        if (outcome !== "sent") log.warn({ deviceId: target.id, status: response.status, outcome }, "[push] Aviso não entregue")
        return outcome
    } catch (error) {
        // Só a classe do erro: a mensagem do fetch pode trazer o endereço de entrega.
        log.warn({ deviceId: target.id, reason: error instanceof Error ? error.name : "desconhecido" }, "[push] Falha de rede no envio")
        return "retry"
    }
}
