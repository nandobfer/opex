import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostResult } from '@/features/local-docker/server/shell'

/**
 * OPE-264: tempo real do portal pela cadeia real — adotar, editar e apagar um ambiente adotado chegam aos canais dos
 * clientes do repositório (`publishEnvironment` → `publishPortalEnvironment` → `publishToChannels`), com o mock só na
 * fronteira do Pusher.
 */

const mocks = vi.hoisted(() => ({ publishToChannels: vi.fn(async () => {}), publishAppEvent: vi.fn(async () => {}) }))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR', CRIAR: 'CRIAR', EXCLUIR: 'EXCLUIR' } }))
vi.mock('@/lib/crypto/secretBox', () => ({ encryptSecret: (plain: string) => ({ c: plain }), decryptSecret: (box: { c: string }) => box.c }))
vi.mock('@/features/environments/server/models', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { Environment: memoryModel(), EnvironmentDeploy: memoryModel(), EnvironmentComposeVersion: memoryModel(), EnvironmentServer: memoryModel(), EnvironmentsState: memoryModel(), environmentsDb: async () => {} }
})
vi.mock('@/features/environments/server/settings', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/features/environments/server/settings')>()
  const { DEFAULT_ENVIRONMENTS_SETTINGS } = await import('@/features/environments/schemas')
  const targets = { server: { machine: 'server', context: '', builder: '' }, pc: { machine: 'pc', context: 'ctx', builder: 'bld' } }
  return {
    ...real,
    runEnvHost: vi.fn(),
    loadEnvironmentsSettings: async () => DEFAULT_ENVIRONMENTS_SETTINGS,
    deployRunner: async (run: unknown) => ({ run, destination: null }),
    machineAccess: async () => ({ targets, pcAvailable: false, pcReason: 'Túnel fechado', serverAvailable: true, serverReason: null, serverId: null }),
  }
})
// A fronteira do Pusher: tudo o que vem antes (serviço, settings e portal) é o código real.
vi.mock('@/lib/pusher/channels', () => ({ publishToChannels: mocks.publishToChannels, publishAppEvent: mocks.publishAppEvent }))
vi.mock('@/features/environments/server/resume', () => ({ scheduleDeployResume: async () => {} }))
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: async () => ({ token: 'x' }) }))
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { AgenticCentral: memoryModel(), AgenticWorkbench: { find: () => ({ select: () => ({ lean: async () => [] }) }) } }
})
vi.mock('@/lib/db/models/Orcamento', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { OrcamentoClient: memoryModel() }
})
vi.mock('@/lib/db/models/Project', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { Project: memoryModel() }
})
vi.mock('@/features/local-docker/server/models', () => ({ LocalDockerPreview: { find: () => ({ select: () => ({ lean: async () => [] }) }) } }))
vi.mock('@/features/agentic/server/centrals', () => ({ loadCentral: async () => ({ config: null }) }))
vi.mock('@/features/agentic/server/build-queue', () => ({ runExclusiveBuild: async <T,>(run: () => Promise<T>) => run() }))
vi.mock('@/features/opex-agent/server/runner', () => ({ queueFollowUp: vi.fn(async () => {}) }))
vi.mock('@/features/opex-agent/server/watch-events', () => ({ watchDeployFinished: vi.fn(async () => {}) }))

import { Environment } from '@/features/environments/server/models'
import { OrcamentoClient } from '@/lib/db/models/Orcamento'
import { Project } from '@/lib/db/models/Project'
import { adoptProject, updateEnvironment } from '@/features/environments/server/service'
import { deleteEnvironment } from '@/features/environments/server/deploy'
import { publishEnvironment } from '@/features/environments/server/settings'
import type { EnvironmentInput } from '@/features/environments/schemas'

type Store = { docs: Record<string, unknown>[]; create: (doc: Record<string, unknown>) => Promise<{ _id: string }> }
const envs = Environment as unknown as Store
const clients = OrcamentoClient as unknown as Store
const projects = Project as unknown as Store

const MKT = '1'.repeat(24)
const API = '2'.repeat(24)
const DIR = '/home/casaludica/casaludica.mkt'

/** Docker com o projeto adotável (o git remote traz credencial: o `sed` do comando a tira no host de verdade). */
const docker = () =>
  vi.fn(async (command: string): Promise<HostResult> => {
    if (command.includes('remote get-url origin')) return { exitCode: 0, output: `yes\t${DIR}\thttps://github.com/nandobfer/casaludica.mkt.git\n` }
    if (command.includes('git')) return { exitCode: 0, output: '' }
    return { exitCode: 0, output: ['casaludicamkt', 'app', 'casaludicamkt-app-1', 'running', 'Up', '', DIR, `${DIR}/docker-compose.yml`].join('\t') }
  })

let boz: string
let other: string
let run: ReturnType<typeof docker>
const runners = () => ({ forServer: () => run })
const channelsOf = (call: number) => (mocks.publishToChannels.mock.calls[call] as unknown as [string[], string, unknown])

beforeEach(async () => {
  vi.clearAllMocks()
  for (const store of [envs, clients, projects]) store.docs.length = 0
  await projects.create({ _id: MKT, repo: 'nandobfer/casaludica.mkt' })
  await projects.create({ _id: API, repo: 'nandobfer/casaludica.mkt.api' })
  // Cada cliente com um repositório só: numa troca MKT → API, a Boz só é avisada se o vínculo de antes for repassado.
  boz = String((await clients.create({ active: true, projectIds: [MKT] }))._id)
  other = String((await clients.create({ active: true, projectIds: [API] }))._id)
  run = docker()
})

describe('tempo real do portal pela cadeia real (adotado)', () => {
  it('adotar com o repositório avisa o cliente dele; trocar o repositório avisa o antigo e o novo; apagar avisa pelo registro apagado', async () => {
    const env = await adoptProject({ machine: 'server', serverId: null, projectName: 'casaludicamkt', name: 'Marketplace Casa Lúdica', slug: 'casaludica-mkt', projectId: MKT }, 'local', runners())
    const id = String(env._id)
    expect(envs.docs[0]!.projectId).toBe(MKT)
    expect(mocks.publishToChannels).toHaveBeenCalledTimes(1)
    expect(channelsOf(0)).toEqual([[`private-client-${boz}`], 'cliente-environments-updated', { id, change: 'created' }])

    mocks.publishToChannels.mockClear()
    const edit = { name: 'Marketplace Casa Lúdica', slug: 'casaludica-mkt', source: envs.docs[0]!.source, env: [], ports: [], healthUrl: '', buildOn: 'server', runOn: 'server', limits: null, composeOverrides: null, projectId: API } as unknown as EnvironmentInput
    await updateEnvironment(id, edit, 'local')
    const [channels, event, payload] = channelsOf(0)
    expect([...channels].sort()).toEqual([`private-client-${boz}`, `private-client-${other}`].sort())
    expect([event, payload]).toEqual(['cliente-environments-updated', { id, change: 'updated' }])

    mocks.publishToChannels.mockClear()
    await deleteEnvironment(id, { volumes: false }, 'local', runners())
    expect(envs.docs).toHaveLength(0)
    const [deleted, , deletedPayload] = channelsOf(0)
    // Apagado já no repositório API: só o cliente dele (pelo vínculo do registro apagado).
    expect(deleted).toEqual([`private-client-${other}`])
    expect(deletedPayload).toEqual({ id, change: 'deleted' })
  })

  it('adotar sem repositório não avisa nenhum cliente (só o dono, pelo private-app)', async () => {
    await adoptProject({ machine: 'server', serverId: null, projectName: 'casaludicamkt', name: 'Marketplace Casa Lúdica', slug: 'casaludica-mkt' }, 'local', runners())
    expect(mocks.publishAppEvent).toHaveBeenCalled()
    expect(mocks.publishToChannels).not.toHaveBeenCalled()
  })

  it('a consulta do git remote roda em silêncio (a saída não vai ao debug do SSH)', async () => {
    await adoptProject({ machine: 'server', serverId: null, projectName: 'casaludicamkt', name: 'Marketplace Casa Lúdica', slug: 'casaludica-mkt' }, 'local', runners())
    const call = run.mock.calls.find(([command]) => String(command).includes('remote get-url origin')) as unknown as [string, number, { quiet?: boolean }]
    expect(call[2]).toMatchObject({ quiet: true })
  })
})

describe('OPE-265: a leitura do disco avisa o portal (o uso aparece no card do cliente)', () => {
  it('publishEnvironment(null, "usage") chega aos canais dos clientes com ambiente vinculado, com payload mínimo', async () => {
    await envs.create({ name: 'Marketplace Casa Lúdica', slug: 'casaludica-mkt', source: { kind: 'adopted', machine: 'server', workingDir: DIR, configFiles: [], projectName: 'casaludicamkt', git: true, pullOnRedeploy: false }, projectId: MKT })
    await publishEnvironment(null, 'usage')
    expect(mocks.publishAppEvent).toHaveBeenCalledWith('environments', { id: null, change: 'usage' })
    expect(channelsOf(0)).toEqual([[`private-client-${boz}`], 'cliente-environments-updated', { id: null, change: 'usage' }])
  })

  it('outras mudanças sem id (configurações do servidor) não vão ao portal; sem ambiente vinculado, nada', async () => {
    await envs.create({ name: 'Marketplace Casa Lúdica', slug: 'casaludica-mkt', source: { kind: 'adopted', machine: 'server', workingDir: DIR, configFiles: [], projectName: 'casaludicamkt', git: true, pullOnRedeploy: false }, projectId: MKT })
    await publishEnvironment(null, 'settings')
    expect(mocks.publishToChannels).not.toHaveBeenCalled()
    envs.docs.length = 0
    await publishEnvironment(null, 'usage')
    expect(mocks.publishToChannels).not.toHaveBeenCalled()
  })
})
