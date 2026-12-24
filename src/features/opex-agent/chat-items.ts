import type { OpexLiveMessage, OpexMessageDto } from "./types"

export type ChatItem = { kind: "message"; message: OpexMessageDto } | { kind: "live"; live: OpexLiveMessage; streaming: boolean }

/**
 * Junta as mensagens gravadas, a resposta ao vivo e a recém-terminada (até a gravada chegar). A mensagem enviada durante
 * a execução (OPE-280) aparece uma vez só: dentro da resposta, no ponto do envio, ou logo depois dela enquanto não entrou.
 */
export function buildChatItems(messages: readonly OpexMessageDto[], live: OpexLiveMessage | null, settled: OpexLiveMessage | null): ChatItem[] {
    const known = new Set(messages.map((message) => message.id))
    const replies: { live: OpexLiveMessage; streaming: boolean }[] = []
    if (settled && settled.id !== live?.id && !known.has(settled.id)) replies.push({ live: settled, streaming: false })
    if (live && !known.has(live.id)) replies.push({ live, streaming: true })

    const inside = new Set<string>()
    for (const reply of replies) {
        for (const part of reply.live.parts) {
            if (part.type !== "steer") continue
            inside.add(part.id)
            if (part.clientId) inside.add(part.clientId)
        }
    }
    const absorbed = new Set(live?.absorbed ?? [])
    const before: ChatItem[] = []
    const after = new Map<string, ChatItem[]>(replies.map((reply) => [reply.live.id, []]))
    for (const message of messages) {
        if (inside.has(message.id) || (message.clientId && inside.has(message.clientId))) continue
        const item: ChatItem = { kind: "message", message }
        const turnId = message.steer?.turnId
        // As que abriram o turno ao vivo ficam acima dele, mesmo que a lista ainda as traga como pendentes.
        if (turnId && after.has(turnId) && !(turnId === live?.id && absorbed.has(message.id))) after.get(turnId)!.push(item)
        else before.push(item)
    }
    return [...before, ...replies.flatMap((reply): ChatItem[] => [{ kind: "live", ...reply }, ...after.get(reply.live.id)!])]
}

/** A resposta ao vivo e a gravada têm o mesmo id: a troca não remonta nem reanima o balão. */
export const chatItemKey = (item: ChatItem): string => (item.kind === "live" ? item.live.id : item.message.id)
