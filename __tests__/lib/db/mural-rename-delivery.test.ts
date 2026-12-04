import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryModel } from '../../helpers/memory-model'

/**
 * Entrega padrão da renomeação feita pela migração dos murais (OPE-255), com as dependências reais da auditoria
 * (`recordAuditStrict`) e do Pusher (`publishAppEventStrict`) e só o banco e o cliente Pusher simulados: a pendência só
 * some com a auditoria gravada E o evento publicado; falha em qualquer um a mantém; a auditoria tem id estável (uma
 * entrega repetida não duplica o registro).
 */

const io = vi.hoisted(() => ({
  audits: [] as Record<string, unknown>[],
  auditFails: false,
  triggers: [] as { channels: string[]; event: string; payload: unknown }[],
  pusherFails: false,
  /** Leitura da configuração do Pusher no banco: ok, falhando ou sem Pusher gravado. */
  configRead: 'ok' as 'ok' | 'failing' | 'absent',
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
// Como a central: falha de leitura do banco vira "usa o ambiente" (aqui sem credenciais) e a checagem dá false.
vi.mock('@/lib/pusher/server', () => ({
  isPusherServerConfigured: async () => io.configRead === 'ok',
  pusher: {
    trigger: async (channels: string[], event: string, payload: unknown) => {
      if (io.pusherFails) throw new Error('Pusher indisponível')
      io.triggers.push({ channels, event, payload })
    },
  },
}))
vi.mock('@nandobfer/integracoes/server', () => ({
  loadStoredIntegration: async (id: string) => {
    if (io.configRead === 'failing') throw new Error('MongoNetworkError: configurações indisponíveis')
    return io.configRead === 'ok' ? { integrationId: id } : null
  },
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
    io.pusherFails = false
    expect((await deliverPendingRenames(deps)).delivered).toBe(1)
    expect(io.audits).toHaveLength(1)
    expect(io.audits[0]).toMatchObject({ _id: renameAuditId({ id: ID, revision: 4 }), entidade: 'MuralAgenteRotineiro', entidadeId: ID, dadosAnteriores: { nome: 'quadro' }, dadosNovos: { nome: 'quadro (2)', ator: 'opex:migracao' } })
    expect(io.triggers).toEqual([{ channels: ['private-app'], event: 'routine-mural-updated', payload: { id: ID, revision: 4, part: 'meta' } }])
    expect(murals.docs[0]).not.toHaveProperty('pendingRename')
  })

  it('leitura da configuração do Pusher falhando: não conta como "sem Pusher"; a pendência fica e a próxima tentativa publica', async () => {
    const { murals, deps } = setup()
    io.configRead = 'failing'
    expect((await deliverPendingRenames(deps)).delivered).toBe(0)
    expect(io.triggers).toEqual([])
    expect(murals.docs[0]!.pendingRename).toMatchObject({ claimedAt: null })
    io.configRead = 'ok'
    expect((await deliverPendingRenames(deps)).delivered).toBe(1)
    expect(io.triggers).toHaveLength(1)
    expect(io.audits).toHaveLength(1)
    expect(murals.docs[0]).not.toHaveProperty('pendingRename')
  })

  it('sem Pusher gravado de fato (leitura ok): não há a quem avisar e a pendência é concluída com a auditoria', async () => {
    const { murals, deps } = setup()
    io.configRead = 'absent'
    expect((await deliverPendingRenames(deps)).delivered).toBe(1)
    expect(io.triggers).toEqual([])
    expect(io.audits).toHaveLength(1)
    expect(murals.docs[0]).not.toHaveProperty('pendingRename')
  })
})
