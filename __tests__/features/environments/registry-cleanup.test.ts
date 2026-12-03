import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostResult } from '@/features/local-docker/server/shell'

/** OPE-242: limpeza do registry em todos os servidores — resumo por servidor, tolerante a um servidor fora do ar. */

const PROD = 'a'.repeat(24)
const DEAD = 'b'.repeat(24)

vi.mock('@/features/environments/server/models', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { Environment: memoryModel(), EnvironmentDeploy: memoryModel(), EnvironmentServer: memoryModel(), environmentsDb: async () => {} }
})
vi.mock('@/features/environments/server/settings', async () => {
  const { DEFAULT_ENVIRONMENTS_SETTINGS } = await import('@/features/environments/schemas')
  const targets = { server: { machine: 'server', context: '', builder: '' }, pc: { machine: 'pc', context: '', builder: '' } }
  return {
    envLog: { info: vi.fn(), warn: vi.fn() },
    runEnvHost: vi.fn(),
    loadEnvironmentsSettings: async () => DEFAULT_ENVIRONMENTS_SETTINGS,
    machineAccess: async () => ({ targets, pcAvailable: false, pcReason: null, serverAvailable: true, serverReason: null, serverId: null }),
  }
})

import { EnvironmentServer } from '@/features/environments/server/models'
import { runRegistryCleanup } from '@/features/environments/server/registry'

const servers = EnvironmentServer as unknown as { docs: Record<string, unknown>[] }
const doc = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ _id: id, kind: 'custom', name, host: 'h', port: 22, username: 'u', authKind: 'key', privateKey: { c: 'k' }, hostFingerprint: 'SHA256:x', hostKeyMismatch: null, settings: {}, ...extra })

const registry = (running: boolean) =>
  vi.fn(async (command: string): Promise<HostResult> => {
    if (command.includes('_catalog')) return { exitCode: 0, output: '{"repositories":[]}' }
    if (command.includes('garbage-collect')) return { exitCode: 0, output: '' }
    return { exitCode: 0, output: running ? 'true' : 'false' }
  })

let opex: ReturnType<typeof registry>
let prod: ReturnType<typeof registry>
const runners = () => ({ forServer: (id: string | null) => (id === PROD ? prod : opex) })

beforeEach(() => {
  servers.docs.length = 0
  opex = registry(false)
  prod = registry(true)
})

describe('runRegistryCleanup', () => {
  it('cada servidor no resumo; um servidor sem prontidão falha sozinho e os outros seguem', async () => {
    servers.docs.push(doc(PROD, 'Produção'), doc(DEAD, 'Velho', { hostFingerprint: null }))
    const summary = await runRegistryCleanup(runners())
    expect(summary).toContain('Servidor do Opex: registry não está no ar: nada a limpar')
    expect(summary).toContain('Produção: 0 tag(s) apagada(s); garbage-collect concluído')
    expect(summary).toMatch(/Velho: falhou \(/)
    expect(prod.mock.calls.some(([command]) => command.includes('garbage-collect'))).toBe(true)
  })

  it('falha só quando todos os servidores falham', async () => {
    opex = vi.fn(async () => {
      throw new Error('porta 22 fechada')
    })
    servers.docs.push(doc(DEAD, 'Velho', { hostFingerprint: null }))
    await expect(runRegistryCleanup(runners())).rejects.toThrow(/Servidor do Opex: falhou \(porta 22 fechada\); Velho: falhou/)
  })
})
