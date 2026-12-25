import { randomUUID } from "node:crypto"
import { isMessageNotFoundError, isSessionNotFoundError } from "@opencode/client"
import type { OpencodeClient } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client"
import type { OpexSteerEntry } from "@/features/opex-agent/server/hub"
import { markSteerDelivered, setSteerInbox } from "@/features/opex-agent/server/steer"
import type { IOpexFileRef } from "@/lib/db/models/Opex"
import { BACKGROUND_REQUEST_TIMEOUT_MS, sessionIsActive } from "@/lib/ai/opencode-background"
import { steerAgentTurn } from "@/lib/ai/opencode-run"
import { loggerFor } from "@/lib/logger"

/**
 * Entrega das mensagens enviadas durante a execução do Agente Maddox (OPE-280): cada uma vai para a caixa de entrada da
 * sessão do OpenCode (`delivery: "steer"`), que a entrega entre as etapas e avisa por `session.inbox.delivered`. O que
 * não foi entregue até o fim da execução sai da caixa: deixado lá, iria junto do próximo prompt e seria respondido duas vezes.
 */

const log = loggerFor({ module: "maddox-agent", feature: "steer" })

/** `reclaimed`: fora do OpenCode, pode ser enviada de novo. `delivered`: já está na sessão. `unknown`: não deu para saber. */
export type InboxState = "reclaimed" | "delivered" | "unknown"

export const newInboxId = (): string => `msg_${randomUUID().replaceAll("-", "")}`

/** Tira a mensagem da caixa de entrada; se não estiver mais lá, confere se chegou à sessão. */
export async function reclaimInboxItem(client: OpencodeClient, sessionId: string, inboxId: string): Promise<InboxState> {
    const options = () => ({ signal: AbortSignal.timeout(BACKGROUND_REQUEST_TIMEOUT_MS) })
    try {
        await client.session.inbox.cancel({ sessionID: sessionId, inboxID: inboxId }, options())
        return "reclaimed"
    } catch {
        // Já entregue, nunca recebida ou sem conexão: as leituras abaixo dizem qual.
    }
    try {
        const items = await client.session.inbox.list({ sessionID: sessionId }, options())
        if (items.some((item) => item.id === inboxId)) return "unknown"
    } catch (error) {
        // Sessão removida no OpenCode: a mensagem não está em lugar nenhum e pode ir para a sessão nova.
        return isSessionNotFoundError(error) ? "reclaimed" : "unknown"
    }
    try {
        await client.session.message.get({ sessionID: sessionId, messageID: inboxId }, options())
        return "delivered"
    } catch (error) {
        return isMessageNotFoundError(error) || isSessionNotFoundError(error) ? "reclaimed" : "unknown"
    }
}

export interface OpencodeSteering {
    /** Recebe as mensagens do turno (`setSteerSink`); guarda as que chegam com a entrega fechada. */
    sink: (entry: OpexSteerEntry) => void
    /** O OpenCode aceitou o prompt da execução: a partir daqui as mensagens entram depois dele. */
    open: () => void
    /** Entrega confirmada pelo OpenCode. */
    delivered: (inboxId: string) => Promise<void>
    /** Fim da execução: para de enviar e recolhe o que não foi entregue. */
    close: () => Promise<void>
}

export function createOpencodeSteering(options: {
    client: OpencodeClient
    /** Sessão do Opex. */
    sessionId: string
    opencodeSessionId: string
    /** Id do turno no `runAgentTurn`. */
    turnId: string
    promptOf: (text: string, files: readonly IOpexFileRef[]) => Promise<{ text: string; uris: { uri: string; name: string }[] }>
    /** Confere o acesso imediatamente antes de cada entrega (portal); `false` = nada é enviado e a mensagem fica pendente. */
    authorize: () => Promise<boolean>
}): OpencodeSteering {
    const { client, sessionId, opencodeSessionId, turnId, promptOf, authorize } = options
    let waiting: OpexSteerEntry[] = []
    const sent = new Map<string, OpexSteerEntry>()
    let accepting = false
    let opened = false
    let pumping: Promise<void> | null = null

    const send = async (entry: OpexSteerEntry): Promise<boolean> => {
        const prompt = await promptOf(entry.text, entry.files)
        if (!accepting) return false
        const inboxId = newInboxId()
        // Gravado antes do envio: se o processo cair no meio, o turno seguinte sabe o que procurar no OpenCode.
        await setSteerInbox(entry.id, inboxId)
        if (!(await authorize()) || !accepting) {
            await setSteerInbox(entry.id, null)
            return false
        }
        sent.set(inboxId, entry)
        try {
            if (await steerAgentTurn(turnId, prompt.text, prompt.uris, inboxId)) return true
            sent.delete(inboxId)
            await setSteerInbox(entry.id, null)
            return false
        } catch (error) {
            // Sem resposta não se sabe se ela chegou: fica em `sent` e o fim da execução confere.
            log.warn({ sessionId, messageId: entry.id, err: error instanceof Error ? error.message : error }, "[maddox] falha ao entregar a mensagem ao turno em andamento")
            accepting = false
            return true
        }
    }

    // Uma por vez, na ordem do envio.
    const pump = async () => {
        while (accepting && waiting.length) {
            const [entry] = waiting
            if (!(await send(entry!))) {
                accepting = false
                return
            }
            waiting = waiting.filter((item) => item !== entry)
        }
    }
    const start = () => {
        if (pumping || !accepting) return
        pumping = pump()
            .catch((error: unknown) => {
                accepting = false
                log.warn({ sessionId, err: error instanceof Error ? error.message : error }, "[maddox] falha ao preparar a mensagem para o turno em andamento")
            })
            .finally(() => {
                pumping = null
                if (waiting.length) start()
            })
    }

    const confirm = async (inboxId: string) => {
        const entry = sent.get(inboxId)
        if (!entry) return
        sent.delete(inboxId)
        await markSteerDelivered(sessionId, entry.id)
    }

    return {
        sink: (entry) => {
            waiting.push(entry)
            start()
        },
        open: () => {
            accepting = true
            opened = true
            start()
        },
        delivered: confirm,
        close: async () => {
            accepting = false
            if (!opened) return
            opened = false
            await pumping
            const back: OpexSteerEntry[] = []
            for (const [inboxId, entry] of [...sent]) {
                const state = await reclaimInboxItem(client, opencodeSessionId, inboxId)
                if (state === "delivered") {
                    // Entrou na sessão depois do fim da execução: ninguém acompanha essa resposta. Para lá e deixa a mensagem
                    // pendente, com o item gravado; o turno seguinte pede a resposta sem repetir o texto.
                    if (await sessionIsActive(client, opencodeSessionId)) await client.session.interrupt({ sessionID: opencodeSessionId }).catch(() => undefined)
                    else await confirm(inboxId)
                }
                if (state !== "reclaimed") continue
                sent.delete(inboxId)
                await setSteerInbox(entry.id, null)
                back.push(entry)
            }
            waiting = [...back, ...waiting]
        },
    }
}
