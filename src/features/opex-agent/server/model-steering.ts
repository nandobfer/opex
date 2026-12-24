import { experimental_createSteering, type UserModelMessage } from "ai"
import { loggerFor } from "@/lib/logger"
import type { OpexProviderId } from "../constants"
import { resolveFileMarkers } from "./files"
import type { OpexSteerEntry } from "./hub"
import { acceptedFileKinds } from "./turn-history"

/**
 * Ponte com o `experimental_steering` da AI SDK (OPE-280): único arquivo que usa essa API experimental. A SDK entrega as
 * mensagens entre as etapas, na ordem, sem cancelar o modelo nem as ferramentas; se o modelo já ia terminar, abre mais
 * uma etapa. A entrega é confirmada pela parte `steering-message` do stream.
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

export interface ModelSteering {
    /** Opção `experimental_steering` do `streamText`. */
    steering: ReturnType<typeof experimental_createSteering>
    /** Recebe as mensagens do turno (`setSteerSink`). */
    sink: (entry: OpexSteerEntry) => void
    /** Registra a entrega (parte `steering-message`). */
    delivered: (id: string, stepNumber: number) => void
    hasDelivered: () => boolean
    /** Mensagens entregues, no formato gravado (arquivos como marcadores). */
    messages: () => unknown[]
    /** Histórico do turno: em cada etapa, as mensagens entregues nela e depois as do modelo. */
    weave: (steps: readonly { response: { messages: readonly unknown[] } }[]) => unknown[]
}

export function createModelSteering(provider: OpexProviderId, model: string, signal: AbortSignal): ModelSteering {
    const steering = experimental_createSteering()
    const entries = new Map<string, OpexSteerEntry>()
    const deliveries: { entry: OpexSteerEntry; stepNumber: number }[] = []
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
        delivered: (id, stepNumber) => {
            const entry = entries.get(id)
            if (entry) deliveries.push({ entry, stepNumber })
        },
        hasDelivered: () => deliveries.length > 0,
        messages: () => deliveries.map(({ entry }) => toMessage(entry)),
        weave: (steps) => steps.flatMap((step, index) => [...deliveries.filter((item) => item.stepNumber === index).map(({ entry }) => toMessage(entry)), ...step.response.messages]),
    }
}
