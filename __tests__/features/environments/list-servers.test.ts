import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostResult } from '@/features/local-docker/server/shell'

/** OPE-242: a lista lê cada servidor com prazo, agrupa os não gerenciados por servidor e adota no servidor certo. */

const PROD = 'a'.repeat(24)
const SLOW = 'b'.repeat(24)

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR', CRIAR: 'CRIAR', EXCLUIR: 'EXCLUIR' } }))
vi.mock('@/lib/crypto/secretBox', () => ({ encryptSecret: (plain: string) => ({ c: plain }), decryptSecret: (box: { c: string }) => box.c }))
vi.mock('@/features/environments/server/models', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { Environment: memoryModel(), EnvironmentDeploy: memoryModel(), EnvironmentComposeVersion: memoryModel(), EnvironmentServer: memoryModel(), environmentsDb: async () => {} }
})
vi.mock('@/features/environments/server/settings', async () => {
  const { DEFAULT_ENVIRONMENTS_SETTINGS } = await import('@/features/environments/schemas')
  const targets = { server: { machine: 'server', context: '', builder: '' }, pc: { machine: 'pc', context: 'ctx', builder: 'bld' } }
  return {
    envLog: { info: vi.fn(), warn: vi.fn() },
    runEnvHost: vi.fn(),
    publishEnvironment: vi.fn(async () => {}),
    loadEnvironmentsSettings: async () => DEFAULT_ENVIRONMENTS_SETTINGS,
    machineAccess: async () => ({ targets, pcAvailable: false, pcReason: 'Túnel fechado', serverAvailable: true, serverReason: null, serverId: null }),
  }
})
vi.mock('@/features/environments/server/resume', () => ({ scheduleDeployResume: async () => {} }))
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: async () => ({ token: 'x' }) }))
vi.mock('@/lib/db/models/Agentic', () => ({ AgenticWorkbench: { find: () => ({ select: () => ({ lean: async () => [{ composeProject: 'mesa-ope-1' }] }) }) } }))
vi.mock('@/features/local-docker/server/models', () => ({ LocalDockerPreview: { find: () => ({ select: () => ({ lean: async () => [] }) }) } }))

import { EnvironmentServer } from '@/features/environments/server/models'
import { adoptProject, listEnvironments } from '@/features/environments/server/service'

const servers = EnvironmentServer as unknown as { docs: Record<string, unknown>[] }

const row = (project: string, dir: string) => [project, 'app', `${project}-app-1`, 'running', 'Up', '', dir, `${dir}/docker-compose.yml`].join('\t')
const docker = (rows: string[]) =>
  vi.fn(async (command: string): Promise<HostResult> => {
    if (command.includes('git')) return { exitCode: 0, output: '' }
    return { exitCode: 0, output: rows.join('\n') }
  })

const doc = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ _id: id, kind: 'custom', name, host: `${name}.example`, port: 22, username: 'deploy', authKind: 'key', privateKey: { c: 'k' }, hostFingerprint: 'SHA256:x', hostKeyMismatch: null, settings: { baseDir: 'opex-envs', registryPort: 5050, keepTags: 5, portLinkHost: '' }, ...extra })

let opexRun: ReturnType<typeof docker>
let prodRun: ReturnType<typeof docker>
const never = vi.fn(() => new Promise<HostResult>(() => {}))
const runners = () => ({ forServer: (id: string | null) => (id === PROD ? prodRun : id === SLOW ? never : opexRun) })

beforeEach(() => {
  vi.clearAllMocks()
  servers.docs.length = 0
  servers.docs.push(doc(PROD, 'Produção'))
  opexRun = docker([row('mesa-ope-1', '/w/ope-1'), row('grafana', '/opt/grafana')])
  prodRun = docker([row('mesa-ope-1', '/srv/mesa'), row('loki', '/opt/loki')])
})

afterEach(() => vi.useRealTimers())

describe('lista com outros servidores', () => {
  it('não gerenciados por servidor; as prévias das mesas só saem no Servidor do Opex; o host SSH vira o dos links', async () => {
    const list = await listEnvironments(runners())
    expect(list.unmanaged.map((item) => [item.serverId, item.projectName])).toEqual([
      [null, 'grafana'],
      [PROD, 'loki'],
      [PROD, 'mesa-ope-1'],
    ])
    const prod = list.servers.find((server) => server.id === PROD)!
    expect(prod).toMatchObject({ name: 'Produção', available: true, linkHost: 'Produção.example', isDefault: false })
    expect(list.servers[0]!.isDefault).toBe(true)
  })

  it('servidor que não responde no prazo vira indisponível com o motivo e não segura a lista', async () => {
    vi.useFakeTimers()
    servers.docs.push(doc(SLOW, 'Lento'))
    const pending = listEnvironments(runners())
    await vi.advanceTimersByTimeAsync(16_000)
    const list = await pending
    const slow = list.servers.find((server) => server.id === SLOW)!
    expect(slow).toMatchObject({ available: false, reason: 'Lento não respondeu em 15 s' })
    expect(list.servers.find((server) => server.id === PROD)!.available).toBe(true)
  })

  it('servidor sem prontidão: nenhum comando nele, motivo na lista', async () => {
    servers.docs[0]!.hostFingerprint = null
    const list = await listEnvironments(runners())
    expect(prodRun).not.toHaveBeenCalled()
    expect(list.servers.find((server) => server.id === PROD)).toMatchObject({ available: false, readiness: 'untrusted' })
  })

  it('F10: SSH ok mas o Docker do remoto não leu: servidor indisponível com o motivo (nunca "sem containers")', async () => {
    prodRun = vi.fn(async (command: string): Promise<HostResult> => (command.includes('git') ? { exitCode: 0, output: '' } : { exitCode: 0, output: '@@opex-docker-ps-failed permission denied on /var/run/docker.sock\n---\n---\n---\n---\n' }))
    const list = await listEnvironments(runners())
    expect(list.servers.find((server) => server.id === PROD)).toMatchObject({ available: false, reason: 'O Docker de Produção não respondeu: permission denied on /var/run/docker.sock' })
  })

  it('F4: um gerenciado só esconde o homônimo no servidor e na máquina onde ele está', async () => {
    const envs = (await import('@/features/environments/server/models')).Environment as unknown as { docs: Record<string, unknown>[] }
    envs.docs.push({ _id: 'e'.repeat(24), name: 'Grafana', slug: 'grafana', source: { kind: 'central', centralId: 'c', ref: 'main', composeFile: 'docker-compose.yml', services: [], projectName: 'grafana' }, env: [], ports: [], buildOn: 'server', runOn: 'server', deployedOn: { buildOn: 'server', runOn: 'server', serverId: null }, createdAt: new Date(), updatedAt: new Date() })
    prodRun = docker([row('grafana', '/srv/grafana')])
    const list = await listEnvironments(runners())
    envs.docs.length = 0
    expect(list.unmanaged.map((item) => [item.serverId, item.projectName])).toEqual([[PROD, 'grafana']])
  })

  it('adotar um projeto de outro servidor: o ambiente fica preso a ele (servidor gravado e implantado lá)', async () => {
    const env = await adoptProject({ machine: 'server', serverId: PROD, projectName: 'loki', name: 'Loki', slug: 'loki' }, 'local', runners())
    expect(env.serverId).toBe(PROD)
    expect(env.deployedOn).toEqual({ buildOn: 'server', runOn: 'server', serverId: PROD })
    await expect(adoptProject({ machine: 'server', serverId: PROD, projectName: 'grafana', name: 'G', slug: 'g' }, 'local', runners())).rejects.toMatchObject({ status: 404 })
  })
})
