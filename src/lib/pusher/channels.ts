/**
 * Publicação de eventos — SOMENTE SERVIDOR (depois de persistir e auditar). Payloads mínimos (ids e
 * o que mudou). Código de cliente deve importar os nomes de `./channel-names`, nunca este módulo
 * (ele puxa Mongoose via configuração das integrações).
 */

import { logger } from "@/lib/logger"
import { appChannel, clientChannel } from "./channel-names"
import { serverChannel } from "./server-namespace"

export { appChannel, integrationChannel, clientChannel } from "./channel-names"

const PUSHER_INTEGRATION_ID = "pusher"

/**
 * Publica no canal do app. Nunca lança: falha de tempo real é logada e não desfaz a mutação já
 * persistida.
 */
export async function publishAppEvent(event: string, payload: Record<string, unknown>): Promise<void> {
    await publishToChannels([appChannel()], event, payload)
}

/** Publica no canal do **portal do cliente** (dados das telas do cliente). */
export async function publishClientEvent(clientId: string, event: string, payload: Record<string, unknown>): Promise<void> {
    await publishToChannels([clientChannel(clientId)], event, payload)
}

export async function publishToChannels(channels: string[], event: string, payload: Record<string, unknown>): Promise<void> {
    try {
        await publishToChannelsStrict(channels, event, payload)
    } catch (error) {
        logger.warn({ err: error, event, channels }, "[pusher] Falha ao publicar evento")
    }
}

/**
 * Como `publishToChannels`, mas **lança** se a publicação falhar (para entregas que só podem ser dadas como feitas com o
 * evento publicado). Sem Pusher configurado não há a quem avisar: retorna sem erro. Mas "não configurado" só vale com a
 * configuração do banco LIDA: a checagem da central troca uma falha de leitura do banco pelo ambiente (que pode não ter
 * credenciais), então aqui a leitura é refeita e, se falhar, o erro sobe em vez de virar "não configurado".
 */
export async function publishToChannelsStrict(channels: string[], event: string, payload: Record<string, unknown>): Promise<void> {
    if (channels.length === 0) return
    const { isPusherServerConfigured, pusher } = await import("./server")
    if (!(await isPusherServerConfigured())) {
        const { loadStoredIntegration } = await import("@nandobfer/integracoes/server")
        await loadStoredIntegration(PUSHER_INTEGRATION_ID)
        // Lida agora com sucesso: ou está configurado (o banco voltou) e publica, ou de fato não há Pusher.
        if (!(await isPusherServerConfigured())) return
    }
    // Nome físico no espaço de nomes da instância (OPE-226). O Pusher aceita até 100 canais por trigger.
    const physical = channels.map(serverChannel)
    for (let i = 0; i < physical.length; i += 100) {
        await pusher.trigger(physical.slice(i, i + 100), event, payload)
    }
}

/** `publishAppEvent` que lança na falha (ver `publishToChannelsStrict`). */
export async function publishAppEventStrict(event: string, payload: Record<string, unknown>): Promise<void> {
    await publishToChannelsStrict([appChannel()], event, payload)
}
