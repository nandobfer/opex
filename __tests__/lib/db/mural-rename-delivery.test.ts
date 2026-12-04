import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryModel } from '../../helpers/memory-model'

/**
 * Entrega padrão da renomeação feita pela migração dos murais (OPE-255), com as dependências reais da auditoria
 * (`recordAuditStrict`) e do Pusher (`publishAppEventStrict`, com o `buildPusherServerOptions` real da central) e só o
 * banco, a leitura da configuração e o cliente Pusher simulados: a pendência só some com a auditoria gravada E o evento
 * publicado no Pusher da configuração LIDA; falha em qualquer um a mantém; a auditoria tem id estável.
 */

const SOKETI = { appId: 'soketi-app', key: 'soketi-key', secret: 'soketi-secret', mode: 'host', url: 'ws://soketi:6001' }
const ENV_PUSHER = { appId: 'env-app', key: 'env-key', secret: 'env-secret', mode: 'cluster', cluster: 'sa1' }

const io = vi.hoisted(() => ({
  audits: [] as Record<string, unknown>[],
  auditFails: false,
  triggers: [] as { appId: string; channels: string[]; event: string; payload: unknown }[],
  pusherFails: false,
  /** Leitura da configuração do Pusher no banco: ok (Soketi), falhando ou sem Pusher gravado. */
  configRead: 'ok' as 'ok' | 'failing' | 'absent',
  /** Credenciais do ambiente (fallback da central): um Pusher válido e DIFERENTE do Soketi do banco, ou nada. */
  env: null as Record<string, string> | null,
  /** O que foi para os Logs da integração Pusher (`integrationDebug`). */
  debug: [] as { kind: string; integration: string; message: string }[],
}))

vi.mock('@/lib/db/models/RoutineMural', () => ({ RoutineMural: {}, RoutineMuralError: {}, RoutineMuralSlot: {} }))
vi.mock('@/lib/db/models/AuditLog', () => ({
  AuditLog: {
    create: async (doc: Record<string, unknown>) => {
      if (io.auditFails) throw new Error('MongoServerError: escrita recusada')
      if (doc._id && io.audits.some((audit) => audit._id === doc._id)) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
      io.audits.push(doc)
      return doc
    },
  },
}))
// O cliente Pusher: registra o destino (appId) de cada trigger.
vi.mock('pusher', () => ({
  default: vi.fn(function (this: { appId: string }, options: { appId: string }) {
    return {
      trigger: async (channels: string[], event: string, payload: unknown) => {
        if (io.pusherFails) throw new Error('Pusher indisponível')
        io.triggers.push({ appId: options.appId, channels, event, payload })
        return { status: 200 }
      },
    }
  }),
}))
vi.mock('@/lib/pusher/server', async () => ({
  buildPusherServerOptions: (await vi.importActual<typeof import('@nandobfer/integracoes/pusher/server')>('@nandobfer/integracoes/pusher/server')).buildPusherServerOptions,
}))
// A leitura do banco (lança na falha) e a resolução da central: banco quando gravado, ambiente quando não há registro.
vi.mock('@nandobfer/integracoes/server', () => ({
  loadStoredIntegration: async (id: string) => {
    if (io.configRead === 'failing') throw new Error('MongoNetworkError: configurações indisponíveis')
    return io.configRead === 'ok' ? { integrationId: id, values: SOKETI } : null
  },
  requireDefinition: async (id: string) => ({ id }),
  buildResolvedIntegration: (_def: unknown, stored: { values: Record<string, string> } | null) => ({ values: stored ? stored.values : (io.env ?? {}) }),
  integrationDebug: (integration: string) => ({
    request: (message: string) => void io.debug.push({ kind: 'request', integration, message }),
    response: (message: string) => void io.debug.push({ kind: 'response', integration, message }),
    error: (message: string) => void io.debug.push({ kind: 'error', integration, message }),
  }),
}))
vi.mock('@/lib/pusher/server-namespace', () => ({ serverChannel: (name: string) => name }))

import { deliverPendingRenames, deliverRename, renameAuditId, type MuralIndexDeps } from '@/lib/db/migrations/ensure-routine-mural-indexes'

const ID = '2'.padStart(24, '0')

function setup() {
  const murals = memoryModel()
  murals.docs.push({ _id: ID, name: 'quadro (2)', nameKey: 'quadro (2)', revision: 4, pendingRename: { from: 'quadro', to: 'quadro (2)', revision: 4, claimedAt: null } })
  const deps = { murals: { find: murals.find, updateOne: murals.updateOne }, deliver: deliverRename, schedule: () => undefined } as unknown as MuralIndexDeps
  return { murals, deps }
}

beforeEach(() => {
  io.audits = []
  io.triggers = []
  io.auditFails = false
  io.pusherFails = false
  io.configRead = 'ok'
  io.env = null
  io.debug = []
})

describe('entrega padrão da renomeação', () => {
  it('auditoria recusada pelo banco: não publica e a pendência fica (liberada para nova tentativa)', async () => {
    const { murals, deps } = setup()
    io.auditFails = true
    expect(await deliverPendingRenames(deps)).toMatchObject({ delivered: 0, retryAt: expect.any(Date) })
    expect(io.triggers).toEqual([])
    expect(murals.docs[0]!.pendingRename).toMatchObject({ revision: 4, claimedAt: null })
  })

  it('Pusher falhando: a auditoria fica gravada, mas a pendência também; na nova tentativa não duplica a auditoria e publica', async () => {
    const { murals, deps } = setup()
    io.pusherFails = true
    expect((await deliverPendingRenames(deps)).delivered).toBe(0)
    expect(io.audits).toHaveLength(1)
    expect(murals.docs[0]!.pendingRename).toMatchObject({ claimedAt: null })
    // A falha aparece nos Logs do Pusher.
    expect(io.debug).toEqual([
      { kind: 'request', integration: 'pusher', message: 'trigger routine-mural-updated' },
      { kind: 'error', integration: 'pusher', message: 'trigger routine-mural-updated falhou' },
    ])
    io.debug = []
    io.pusherFails = false
    expect((await deliverPendingRenames(deps)).delivered).toBe(1)
    expect(io.audits).toHaveLength(1)
    expect(io.audits[0]).toMatchObject({ _id: renameAuditId({ id: ID, revision: 4 }), entidade: 'MuralAgenteRotineiro', entidadeId: ID, dadosAnteriores: { nome: 'quadro' }, dadosNovos: { nome: 'quadro (2)', ator: 'opex:migracao' } })
    expect(io.triggers).toEqual([{ appId: 'soketi-app', channels: ['private-app'], event: 'routine-mural-updated', payload: { id: ID, revision: 4, part: 'meta' } }])
    // A requisição e a resposta HTTP aparecem nos Logs do Pusher.
    expect(io.debug).toEqual([
      { kind: 'request', integration: 'pusher', message: 'trigger routine-mural-updated' },
      { kind: 'response', integration: 'pusher', message: 'trigger routine-mural-updated: HTTP 200' },
    ])
    expect(murals.docs[0]).not.toHaveProperty('pendingRename')
  })

  it('leitura da configuração falhando com um Pusher VÁLIDO e diferente no ambiente: não publica no ambiente; a pendência fica e a próxima tentativa publica no Soketi do banco', async () => {
    const { murals, deps } = setup()
    io.env = ENV_PUSHER
    io.configRead = 'failing'
    expect((await deliverPendingRenames(deps)).delivered).toBe(0)
    expect(io.triggers).toEqual([])
    expect(murals.docs[0]!.pendingRename).toMatchObject({ claimedAt: null })
    io.configRead = 'ok'
    expect((await deliverPendingRenames(deps)).delivered).toBe(1)
    expect(io.triggers.map((trigger) => trigger.appId)).toEqual(['soketi-app'])
    expect(io.audits).toHaveLength(1)
    expect(murals.docs[0]).not.toHaveProperty('pendingRename')
  })

  it('leitura ok sem Pusher gravado: vale o ambiente, como a central determina (publica no Pusher do ambiente)', async () => {
    const { murals, deps } = setup()
    io.env = ENV_PUSHER
    io.configRead = 'absent'
    expect((await deliverPendingRenames(deps)).delivered).toBe(1)
    expect(io.triggers.map((trigger) => trigger.appId)).toEqual(['env-app'])
    expect(murals.docs[0]).not.toHaveProperty('pendingRename')
  })

  it('sem Pusher em lugar nenhum (leitura ok): não há a quem avisar e a pendência é concluída com a auditoria', async () => {
    const { murals, deps } = setup()
    io.configRead = 'absent'
    expect((await deliverPendingRenames(deps)).delivered).toBe(1)
    expect(io.triggers).toEqual([])
    expect(io.audits).toHaveLength(1)
    expect(murals.docs[0]).not.toHaveProperty('pendingRename')
  })
})
