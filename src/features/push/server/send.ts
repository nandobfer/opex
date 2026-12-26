import { loggerFor } from "@/lib/logger"
import type { PushPayload } from "../constants"
import type { PushSubscriptionInput } from "../schemas"
import { openPushConnection } from "./connection"
import { vapidKeys } from "./vapid"

const log = loggerFor({ module: "push" })

/** Validade do aviso no serviço de entrega, com o dispositivo desligado. */
const TTL_SECONDS = 24 * 60 * 60
/** Do início da conexão até a resposta. */
const TIMEOUT_MS = 15_000
/** Vezes que o conteúdo é montado de novo porque o estado mudou antes da liberação; depois disso, fica para a próxima tentativa. */
const MAX_ROUNDS = 3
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

export function pushOutcomeOf(status: number): PushOutcome {
    if (status >= 200 && status < 300) return "sent"
    if (status === 404 || status === 410) return "gone"
    return status === 408 || status === 429 || status >= 500 ? "retry" : "rejected"
}

/**
 * Cifra, assina e entrega um aviso. Nunca lança por falha de rede. A conexão é aberta primeiro, e `compose` lê e monta o conteúdo
 * com ela pronta. `release`, onde o envio não pode ser refeito, registra isso e confere na mesma operação se o que foi lido ainda
 * vale (`false`: mudou, e o conteúdo é montado de novo). Depois dele nada é aguardado até o aviso sair.
 */
export async function sendPush(target: PushTarget, compose: () => Promise<PushPayload | null>, release?: () => Promise<boolean>): Promise<PushOutcome> {
    const [{ generateRequestDetails }, keys] = await Promise.all([import("web-push"), vapidKeys()])
    // Só a classe do erro: a mensagem pode trazer o endereço de entrega.
    const networkFailure = (error: unknown) => log.warn({ deviceId: target.id, reason: error instanceof Error ? error.name : "desconhecido" }, "[push] Falha de rede no envio")
    const connection = await openPushConnection(target.subscription.endpoint, AbortSignal.timeout(TIMEOUT_MS)).catch(networkFailure)
    if (!connection) return "retry"
    try {
        for (let round = 0; round < MAX_ROUNDS; round++) {
            const payload = await compose()
            if (!payload) return "stale"
            const { headers, body } = generateRequestDetails(target.subscription, JSON.stringify(payload), {
                vapidDetails: { subject: target.origin ?? FALLBACK_SUBJECT, ...keys },
                TTL: TTL_SECONDS,
                urgency: "high",
                topic: payload.tag,
                contentEncoding: "aes128gcm",
            })
            if (release && !(await release())) continue
            const status = await connection.post(headers as Record<string, string | number>, body!).catch(networkFailure)
            if (status === undefined) return connection.posted ? "unknown" : "retry"
            const outcome = pushOutcomeOf(status)
            if (outcome !== "sent") log.warn({ deviceId: target.id, status, outcome }, "[push] Aviso não entregue")
            return outcome
        }
        return "retry"
    } finally {
        connection.close()
    }
}
