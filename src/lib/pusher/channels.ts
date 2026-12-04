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
    if (channels.length === 0) return
    try {
        const { isPusherServerConfigured, pusher } = await import("./server")
        if (!(await isPusherServerConfigured())) return
        // Nome físico no espaço de nomes da instância (OPE-226). O Pusher aceita até 100 canais por trigger.
        const physical = channels.map(serverChannel)
        for (let i = 0; i < physical.length; i += 100) {
            await pusher.trigger(physical.slice(i, i + 100), event, payload)
        }
    } catch (error) {
        logger.warn({ err: error, event, channels }, "[pusher] Falha ao publicar evento")
    }
}

/**
 * Como `publishToChannels`, mas **lança** se a publicação falhar (para entregas que só podem ser dadas como feitas com o
 * evento publicado). A configuração é resolvida aqui SEM esconder falha de leitura: a central troca uma leitura do
 * banco que falhou pelo ambiente (que pode não ter credenciais, ou apontar para outro Pusher), então o caminho estrito
 * lê o banco diretamente (lança se falhar), resolve os valores com o mesmo cálculo da central (banco, e o ambiente só
 * onde a leitura bem-sucedida o determinar) e publica com ESSA configuração. Sem Pusher na configuração lida, não há a
 * quem avisar: retorna sem erro.
 */
export async function publishToChannelsStrict(channels: string[], event: string, payload: Record<string, unknown>): Promise<void> {
    if (channels.length === 0) return
    // `./server` liga o runtime da central (configuração, segredos) antes das leituras.
    const { buildPusherServerOptions } = await import("./server")
    const central = await import("@nandobfer/integracoes/server")
    const stored = await central.loadStoredIntegration(PUSHER_INTEGRATION_ID)
    const { values } = central.buildResolvedIntegration(await central.requireDefinition(PUSHER_INTEGRATION_ID), stored)
    const options = buildPusherServerOptions(values as Parameters<typeof buildPusherServerOptions>[0])
    if (!options) return
    const { default: Pusher } = await import("pusher")
    const client = new Pusher(options)
    // Como a fachada `pusher` da central: requisição, resposta HTTP ou falha nos Logs da integração Pusher.
    const dbg = central.integrationDebug(PUSHER_INTEGRATION_ID)
    // Nome físico no espaço de nomes da instância (OPE-226). O Pusher aceita até 100 canais por trigger.
    const physical = channels.map(serverChannel)
    for (let i = 0; i < physical.length; i += 100) {
        const channel = physical.slice(i, i + 100)
        dbg.request(`trigger ${event}`, { channel })
        try {
            const response = await client.trigger(channel, event, payload)
            dbg.response(`trigger ${event}: HTTP ${response.status}`, { channel })
        } catch (error) {
            dbg.error(`trigger ${event} falhou`, error, { channel })
            throw error
        }
    }
}

/** `publishAppEvent` que lança na falha (ver `publishToChannelsStrict`). */
export async function publishAppEventStrict(event: string, payload: Record<string, unknown>): Promise<void> {
    await publishToChannelsStrict([appChannel()], event, payload)
}
