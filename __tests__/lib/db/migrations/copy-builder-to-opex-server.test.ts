import { beforeEach, describe, expect, it, vi } from 'vitest'

/** OPE-242: a migração copia o builder de `environments_state` para o Servidor do Opex, uma vez, sem apagar a origem. */

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }))
vi.mock('@/features/environments/server/models', async () => {
  const { memoryModel } = await import('../../../helpers/memory-model')
  return { EnvironmentServer: memoryModel(), EnvironmentsState: memoryModel() }
})

import { EnvironmentServer, EnvironmentsState } from '@/features/environments/server/models'
import { copyBuilderToOpexServer } from '@/lib/db/migrations/copy-builder-to-opex-server'

const servers = EnvironmentServer as unknown as { docs: Record<string, unknown>[] }
const state = EnvironmentsState as unknown as { docs: Record<string, unknown>[] }
const BUILDER = { name: 'limited-builder', memoryGb: 24, cpus: 6, swapGb: 16, useAsDefault: true, allowNetworkHost: true }

beforeEach(() => {
  servers.docs.length = 0
  state.docs.length = 0
})

describe('copy-builder-to-opex-server', () => {
  it('copia a configuração, a pendência e a última ação; não apaga nada de environments_state', async () => {
    servers.docs.push({ _id: 's1', kind: 'opex', builder: null })
    state.docs.push({ _id: 'st', key: 'default', builder: BUILDER, builderPending: null, builderLastAction: { action: 'configure', ok: true, message: 'ok', at: new Date() } })
    expect(await copyBuilderToOpexServer()).toBe('copied')
    expect(servers.docs[0]).toMatchObject({ builder: BUILDER, builderLastAction: { action: 'configure' } })
    expect(state.docs[0]!.builder).toEqual(BUILDER)
  })

  it('idempotente: com o builder já no servidor, não sobrescreve', async () => {
    servers.docs.push({ _id: 's1', kind: 'opex', builder: { ...BUILDER, memoryGb: 8 } })
    state.docs.push({ _id: 'st', key: 'default', builder: BUILDER })
    expect(await copyBuilderToOpexServer()).toBe('skipped')
    expect(servers.docs[0]!.builder).toMatchObject({ memoryGb: 8 })
  })

  it('sem builder antigo ou sem o Servidor do Opex: nada a fazer', async () => {
    expect(await copyBuilderToOpexServer()).toBe('skipped')
    servers.docs.push({ _id: 's1', kind: 'opex' })
    expect(await copyBuilderToOpexServer()).toBe('skipped')
  })
})
