import { experimental_createSteering, type UserModelMessage } from "ai"
import { loggerFor } from "@/lib/logger"
import type { OpexProviderId } from "../constants"
import { resolveFileMarkers } from "./files"
import type { OpexSteerEntry } from "./hub"
import { acceptedFileKinds } from "./turn-history"

/**
 * Ponte com o `experimental_steering` da AI SDK (OPE-280): único arquivo que usa essa API experimental. A SDK entrega as
 * mensagens entre as etapas, na ordem, sem cancelar o modelo nem as ferramentas; se o modelo já ia terminar, abre mais
 * uma etapa. A parte `steering-message` do stream sai ANTES da chamada ao modelo: ela só diz em que etapa a mensagem entrou.
 * A entrega é confirmada pela primeira saída do modelo nessa etapa; sem ela (falha do provedor, Parar), a mensagem segue pendente.
 */

const log = loggerFor({ module: "opex-agent", feature: "steer" })

/** Bytes em base64: a SDK compara as mensagens em JSON, e um arquivo em `Uint8Array` viraria um texto enorme. */
function withBase64(message: unknown): UserModelMessage {
    const typed = message as { role: "user"; content: unknown }
    if (!Array.isArray(typed.content)) return typed as UserModelMessage
    const encode = (value: unknown) => (value instanceof Uint8Array ? Buffer.from(value).toString("base64") : value)
    return {
        ...typed,
        content: typed.content.map((part: { type?: string; image?: unknown; data?: unknown }) => (part.type === "image" ? { ...part, image: encode(part.image) } : part.type === "file" ? { ...part, data: encode(part.data) } : part)),
    } as UserModelMessage
}

export interface SteeredStep {
    response: { messages: readonly unknown[] }
}

export interface ModelSteering {
    /** Opção `experimental_steering` do `streamText`. */
    steering: ReturnType<typeof experimental_createSteering>
    /** Recebe as mensagens do turno (`setSteerSink`). */
    sink: (entry: OpexSteerEntry) => void
    /** A mensagem entrou no pedido da etapa (parte `steering-message`), ainda sem resposta do modelo. */
    taken: (id: string, stepNumber: number) => void
    /** O modelo respondeu à etapa: devolve os ids das mensagens que ela entregou. */
    confirm: () => string[]
    hasDelivered: () => boolean
    /** Histórico do turno: em cada etapa, as mensagens entregues nela e depois as do modelo. */
    weave: (steps: readonly SteeredStep[]) => unknown[]
    /** Mensagens entregues da etapa `from` em diante (a que não terminou). */
    after: (from: number) => unknown[]
}

export function createModelSteering(provider: OpexProviderId, model: string, signal: AbortSignal): ModelSteering {
    const steering = experimental_createSteering()
    const entries = new Map<string, OpexSteerEntry>()
    const deliveries: { entry: OpexSteerEntry; stepNumber: number }[] = []
    let unconfirmed: { entry: OpexSteerEntry; stepNumber: number }[] = []
    let queue: Promise<void> = Promise.resolve()
    let broken = false
    const toMessage = (entry: OpexSteerEntry) => ({ role: "user", content: entry.content })
    return {
        steering,
        sink: (entry) => {
            entries.set(entry.id, entry)
            // Em série: o download de um anexo não pode deixar a mensagem seguinte passar na frente.
            queue = queue.then(async () => {
                if (broken) return
                try {
                    const accepted = entry.files.length ? await acceptedFileKinds(provider, model, signal) : undefined
                    const [message] = await resolveFileMarkers([toMessage(entry)], provider, accepted)
                    void steering.steer(withBase64(message), { id: entry.id })
                } catch (error) {
                    // Esta e as seguintes ficam pendentes e abrem o próximo turno, na ordem.
                    broken = true
                    log.warn({ err: error, messageId: entry.id }, "[opex] falha ao preparar a mensagem para o turno em andamento")
                }
            })
        },
        taken: (id, stepNumber) => {
            const entry = entries.get(id)
            if (entry) unconfirmed.push({ entry, stepNumber })
        },
        confirm: () => {
            const confirmed = unconfirmed
            unconfirmed = []
            deliveries.push(...confirmed)
            return confirmed.map(({ entry }) => entry.id)
        },
        hasDelivered: () => deliveries.length > 0,
        after: (from) => deliveries.filter((item) => item.stepNumber >= from).map(({ entry }) => toMessage(entry)),
        weave: (steps) => steps.flatMap((step, index) => [...deliveries.filter((item) => item.stepNumber === index).map(({ entry }) => toMessage(entry)), ...step.response.messages]),
    }
}
