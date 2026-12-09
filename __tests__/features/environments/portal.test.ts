import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Ambientes no portal do cliente: vínculo pelo repositório, visão reduzida, ações do admin e tempo real. */

const mocks = vi.hoisted(() => ({
  runAction: vi.fn(async () => ({ deployId: 'd1', output: null })),
  publish: vi.fn(async () => {}),
  items: vi.fn(),
  serverAvailable: true,
}))

vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { AgenticCentral: memoryModel() }
})
vi.mock('@/lib/db/models/Orcamento', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { OrcamentoClient: memoryModel() }
})
vi.mock('@/lib/db/models/Project', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { Project: memoryModel() }
})
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn() }))
vi.mock('@/features/environments/server/models', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { Environment: memoryModel(), environmentsDb: async () => {} }
})
vi.mock('@/features/environments/server/deploy', () => ({ runEnvironmentAction: mocks.runAction }))
vi.mock('@/features/environments/server/service', () => ({ environmentItems: mocks.items }))
vi.mock('@/features/environments/server/settings', () => ({ envLog: { info: vi.fn(), warn: vi.fn() }, runEnvHost: 'host', loadEnvironmentsSettings: async () => ({ baseDir: 'opex-envs', registryPort: 5050, keepTags: 5, portLinkHost: '189.24.7.73' }) }))
vi.mock('@/lib/pusher/channels', () => ({ publishToChannels: mocks.publish }))

import { AgenticCentral } from '@/lib/db/models/Agentic'
import { Project } from '@/lib/db/models/Project'
import { OrcamentoClient } from '@/lib/db/models/Orcamento'
import { Environment } from '@/features/environments/server/models'
import { listPortalEnvironments, publishPortalEnvironment, resolvePortalEnvironment, runPortalEnvironmentAction, toPortalEnvironment } from '@/features/environments/server/portal'
import type { EnvironmentDto } from '@/features/environments/types'
import { PORTAL_ACTION_FAILED, PORTAL_SERVER_UNAVAILABLE } from '@/features/environments/constants'
import { DomainError } from '@/lib/api/route'
import type { ClientActor } from '@/features/auth/server/context'

type Store = { docs: Record<string, unknown>[]; create: (doc: Record<string, unknown>) => Promise<{ _id: string }> }
const centrals = AgenticCentral as unknown as Store
const clients = OrcamentoClient as unknown as Store
const envs = Environment as unknown as Store
const projects = Project as unknown as Store
/** Repositórios do Opex (ids de verdade: o portal confere que ainda existem). */
const P1 = '1'.repeat(24)
const P2 = '2'.repeat(24)

const dto = (env: Record<string, unknown>, overrides: Partial<EnvironmentDto> = {}): EnvironmentDto => ({
  id: String(env._id),
  name: String(env.name),
  slug: String(env.slug),
  source: env.source as EnvironmentDto['source'],
  envKeys: ['TOKEN'],
  ports: [8080],
  healthUrl: 'http://localhost:8080/health',
  buildOn: 'pc',
  runOn: 'server',
  deployedOn: { buildOn: 'pc', runOn: 'server' },
  deployedVersion: '1.2.0',
  lastDeploy: { id: 'd0', kind: 'deploy', status: 'success', ref: 'main', commit: 'abc', buildOn: 'pc', runOn: 'server', error: '/home/u/segredo falhou', startedAt: '2026-10-01T10:00:00.000Z', finishedAt: '2026-10-01T10:02:00.000Z', durationMs: 120000, version: '1.2.0', skipBuild: false, resumed: false },
  services: [{ service: 'app', container: 'loja-app-1', state: 'running', status: 'Up 2 hours', ports: '0.0.0.0:8080->3000/tcp', listen: [{ container: 3000, protocol: 'tcp', published: 8080, hostIp: null, reach: 'link' }], cpu: '1%', memory: '100MiB / 1GiB', version: '1.2.0', limits: { memoryGb: 1, swapGb: null, cpus: 1 }, usage: { cpuPercent: 1, memoryBytes: 104857600, swapBytes: 4096, diskBytes: 2048, volumes: [{ name: 'loja_dados', bytes: 1024 }], diskCheckedAt: '2026-10-01T10:00:00.000Z' } }],
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  ...overrides,
})

let loja: Record<string, unknown>
let client: { _id: string; projectIds: string[] }
const actor = (isAdmin: boolean) => ({ userId: 'u1', client, isAdmin }) as unknown as ClientActor

beforeEach(async () => {
  for (const store of [centrals, clients, envs, projects]) store.docs.length = 0
  vi.clearAllMocks()
  await projects.create({ _id: P1, repo: 'nandobfer/casaludica.mkt' })
  await projects.create({ _id: P2, repo: 'outro/repo' })
  const central = await centrals.create({ projectId: P1 })
  const other = await centrals.create({ projectId: P2 })
  client = (await clients.create({ active: true, projectIds: [P1] })) as unknown as typeof client
  await clients.create({ active: true, projectIds: [P2] })
  loja = await envs.create({ name: 'Loja', slug: 'loja', source: { kind: 'central', centralId: String(central._id), ref: 'main', composeFile: 'docker-compose.yml', services: [], projectName: 'loja' } })
  await envs.create({ name: 'Outro', slug: 'outro', source: { kind: 'central', centralId: String(other._id), ref: 'main', composeFile: 'docker-compose.yml', services: [], projectName: 'outro' } })
  // Adotado e gerenciado sem vínculo (OPE-264: só aparecem com o `projectId` de um repositório do cliente).
  await envs.create({ name: 'CRM', slug: 'crm', source: { kind: 'adopted', machine: 'server', workingDir: '/srv/crm', configFiles: [], projectName: 'crm', git: true, pullOnRedeploy: false }, projectId: null })
  await envs.create({ name: 'MinIO', slug: 'minio', source: { kind: 'managed', projectName: 'minio', services: [], composeVersion: 2 } })
  mocks.serverAvailable = true
  mocks.items.mockImplementation(async (list: Record<string, unknown>[]) => ({ items: list.map((env) => dto(env)), access: { serverAvailable: mocks.serverAvailable } }))
})

describe('ambientes no portal do cliente', () => {
  it('lista só os de central do repositório vinculado (nem de outro cliente nem adotados), sem dados internos', async () => {
    const list = await listPortalEnvironments(client)
    expect(list.map((env) => env.slug)).toEqual(['loja'])
    expect(list[0]).toEqual({
      id: String(loja._id),
      name: 'Loja',
      slug: 'loja',
      ref: 'main',
      health: 'running',
      deployedVersion: '1.2.0',
      services: [{ service: 'app', state: 'running', status: 'Up 2 hours', version: '1.2.0', listen: [{ container: 3000, protocol: 'tcp', published: 8080, hostIp: null, reach: 'link' }] }],
      portLinkHost: '189.24.7.73',
      portLinks: true,
      lastDeploy: { status: 'success', startedAt: '2026-10-01T10:00:00.000Z', finishedAt: '2026-10-01T10:02:00.000Z', durationMs: 120000, version: '1.2.0' },
      deploying: false,
      blockedReason: null,
    })
    // Variáveis, máquinas, caminhos, nome do container, CPU/RAM/limites, portas liberadas do ambiente e erro com
    // caminho nunca saem para o portal; as portas de cada serviço, sim (OPE-211, decisão do dono).
    expect(JSON.stringify(list)).not.toMatch(/TOKEN|server|"pc"|loja-app-1|segredo|docker-compose|MiB|memoryGb|cpu|localhost/)
    expect(list[0]).not.toHaveProperty('ports')
    // O uso em números (OPE-211: swap, disco e volumes) também fica só no dono.
    expect(list[0]!.services[0]).not.toHaveProperty('usage')
    expect(JSON.stringify(list)).not.toMatch(/swapBytes|diskBytes|loja_dados/)
  })

  it('OPE-241: Servidor do Opex sem prontidão para as ações com um motivo neutro (sem o motivo do dono)', async () => {
    mocks.serverAvailable = false
    const [env] = await listPortalEnvironments(client)
    expect(env!.blockedReason).toBe(PORTAL_SERVER_UNAVAILABLE)
    expect(env!.blockedReason).not.toMatch(/chave|SSH|SHA256/)
    mocks.runAction.mockRejectedValueOnce(new DomainError(409, 'Envie a chave SSH para gerenciar ambientes neste servidor', 'ENV_SERVER_NOT_READY'))
    await expect(runPortalEnvironmentAction(actor(true), String(loja._id), 'up', 'host' as never)).rejects.toMatchObject({ status: 409, message: PORTAL_SERVER_UNAVAILABLE })
  })

  it('cliente sem repositórios vinculados não vê nada (nem consulta o Docker)', async () => {
    expect(await listPortalEnvironments({ _id: 'c9', projectIds: [] } as never)).toEqual([])
    expect(mocks.items).not.toHaveBeenCalled()
  })

  it('deploy em andamento marca "deploying"', () => {
    const env = dto(loja, { lastDeploy: { ...dto(loja).lastDeploy!, status: 'running', finishedAt: null, durationMs: null } })
    expect(toPortalEnvironment(env).deploying).toBe(true)
  })

  it('OPE-211: os ajustes dos serviços do compose nunca vão ao portal', () => {
    const overrides = { services: [{ service: 'app', image: 'nginx:1.27', command: null, entrypoint: null, environment: [{ key: 'API_KEY', value: 'segredo-env' }], labels: null, ports: null, volumes: null, restart: null, healthcheck: null, dependsOn: null }], yaml: '' }
    const portal = toPortalEnvironment(dto(loja, { composeOverrides: overrides, deployedComposeOverrides: overrides }))
    expect(portal).not.toHaveProperty('composeOverrides')
    expect(JSON.stringify(portal)).not.toMatch(/API_KEY|segredo-env|nginx/)
  })

  it('o admin implanta (ref salva), levanta e reinicia pelos serviços do dono, com a auditoria do usuário', async () => {
    expect(await runPortalEnvironmentAction(actor(true), String(loja._id), 'deploy', 'host' as never)).toEqual({ started: true })
    expect(mocks.runAction).toHaveBeenCalledWith(String(loja._id), { action: 'deploy' }, 'u1', 'host')
    await runPortalEnvironmentAction(actor(true), String(loja._id), 'restart', 'host' as never)
    expect(mocks.runAction).toHaveBeenLastCalledWith(String(loja._id), { action: 'restart' }, 'u1', 'host')
  })

  it('usuário comum não age; ambiente de outro cliente ou adotado sem vínculo responde 404', async () => {
    await expect(runPortalEnvironmentAction(actor(false), String(loja._id), 'up')).rejects.toMatchObject({ status: 403 })
    const outro = envs.docs.find((env) => env.slug === 'outro')!
    const crm = envs.docs.find((env) => env.slug === 'crm')!
    await expect(runPortalEnvironmentAction(actor(true), String(outro._id), 'deploy')).rejects.toMatchObject({ status: 404 })
    await expect(runPortalEnvironmentAction(actor(true), String(crm._id), 'up')).rejects.toMatchObject({ status: 404 })
    await expect(resolvePortalEnvironment(client, 'outro')).rejects.toMatchObject({ status: 404 })
    expect((await resolvePortalEnvironment(client, 'loja')).slug).toBe('loja')
    expect(mocks.runAction).not.toHaveBeenCalled()
  })

  it('compose gerenciado sem vínculo não aparece no portal nem aceita ações; o de central segue aparecendo', async () => {
    expect((await listPortalEnvironments(client)).map((env) => env.slug)).toEqual(['loja'])
    const minio = envs.docs.find((env) => env.slug === 'minio')!
    await expect(runPortalEnvironmentAction(actor(true), String(minio._id), 'deploy')).rejects.toMatchObject({ status: 404 })
    await expect(resolvePortalEnvironment(client, 'minio')).rejects.toMatchObject({ status: 404 })
    expect(mocks.runAction).not.toHaveBeenCalled()
  })

  it('tempo real: avisa só os clientes do repositório (payload mínimo); adotado sem vínculo não avisa ninguém', async () => {
    await publishPortalEnvironment(String(loja._id), 'deploy')
    expect(mocks.publish).toHaveBeenCalledWith([`private-client-${client._id}`], 'cliente-environments-updated', { id: String(loja._id), change: 'deploy' })
    mocks.publish.mockClear()
    const crm = envs.docs.find((env) => env.slug === 'crm')!
    await publishPortalEnvironment(String(crm._id), 'status')
    expect(mocks.publish).not.toHaveBeenCalled()
  })

  it('ambiente já apagado avisa pela central informada', async () => {
    const centralId = (loja.source as { centralId: string }).centralId
    await publishPortalEnvironment('apagado', 'deleted', { centralId })
    expect(mocks.publish).toHaveBeenCalledWith([`private-client-${client._id}`], 'cliente-environments-updated', { id: 'apagado', change: 'deleted' })
  })
})

describe('OPE-264: adotado e compose gerenciado pelo repositório do ambiente', () => {
  const link = async (slug: string, projectId: string | null) => {
    const env = envs.docs.find((item) => item.slug === slug)!
    env.projectId = projectId
    return env
  }

  it('adotado e gerenciado com o repositório do cliente aparecem (o de central segue), sem ref nem dados internos', async () => {
    await link('crm', P1)
    await link('minio', P1)
    const list = await listPortalEnvironments(client)
    expect(list.map((env) => env.slug)).toEqual(['crm', 'loja', 'minio'])
    const crm = list.find((env) => env.slug === 'crm')!
    expect(crm.ref).toBeNull()
    expect(list.find((env) => env.slug === 'loja')!.ref).toBe('main')
    // As mesmas chaves dos demais: nada da origem (pasta, git, projeto do compose) vai ao portal.
    expect(Object.keys(crm).sort()).toEqual(Object.keys(list.find((env) => env.slug === 'loja')!).sort())
    expect(JSON.stringify(crm)).not.toMatch(/\/srv\/crm|adopted|pullOnRedeploy|projectId|"git"/)
  })

  it('adotado de outro cliente: não aparece e responde 404 nas ações, mesmo com o id em mãos', async () => {
    const crm = await link('crm', P2)
    expect((await listPortalEnvironments(client)).map((env) => env.slug)).toEqual(['loja'])
    await expect(runPortalEnvironmentAction(actor(true), String(crm._id), 'deploy')).rejects.toMatchObject({ status: 404 })
    await expect(resolvePortalEnvironment(client, 'crm')).rejects.toMatchObject({ status: 404 })
    expect(mocks.runAction).not.toHaveBeenCalled()
  })

  it('vínculo só vale para adotado e gerenciado: central com `projectId` de outro repositório segue pela central', async () => {
    await link('outro', P1)
    expect((await listPortalEnvironments(client)).map((env) => env.slug)).toEqual(['loja'])
  })

  it('o admin implanta o adotado sem ref (refaz a pasta pelo serviço do dono); usuário comum recebe 403', async () => {
    const crm = await link('crm', P1)
    expect(await runPortalEnvironmentAction(actor(true), String(crm._id), 'deploy', 'host' as never)).toEqual({ started: true })
    expect(mocks.runAction).toHaveBeenCalledWith(String(crm._id), { action: 'deploy' }, 'u1', 'host')
    await expect(runPortalEnvironmentAction(actor(false), String(crm._id), 'up')).rejects.toMatchObject({ status: 403 })
  })

  it('tempo real: adotado vinculado avisa só os clientes do repositório', async () => {
    const crm = await link('crm', P1)
    await publishPortalEnvironment(String(crm._id), 'created')
    expect(mocks.publish).toHaveBeenCalledWith([`private-client-${client._id}`], 'cliente-environments-updated', { id: String(crm._id), change: 'created' })
  })

  it('tempo real: trocar o repositório avisa o cliente antigo e o novo; o apagado avisa pelo repositório informado', async () => {
    const crm = await link('crm', P2)
    await publishPortalEnvironment(String(crm._id), 'updated', { projectIds: [P1] })
    const [channels] = mocks.publish.mock.calls[0] as unknown as [string[]]
    expect(channels).toHaveLength(2)
    expect(channels).toContain(`private-client-${client._id}`)
    mocks.publish.mockClear()
    await publishPortalEnvironment('apagado', 'deleted', { projectIds: [P1] })
    expect(mocks.publish).toHaveBeenCalledWith([`private-client-${client._id}`], 'cliente-environments-updated', { id: 'apagado', change: 'deleted' })
  })

  it('repositório removido do Opex: o vínculo órfão não dá acesso (some da lista, 404 nas ações); a central segue', async () => {
    const crm = await link('crm', P1)
    expect((await listPortalEnvironments(client)).map((env) => env.slug)).toEqual(['crm', 'loja'])
    projects.docs.splice(projects.docs.findIndex((item) => item._id === P1), 1)
    expect((await listPortalEnvironments(client)).map((env) => env.slug)).toEqual(['loja'])
    await expect(runPortalEnvironmentAction(actor(true), String(crm._id), 'restart')).rejects.toMatchObject({ status: 404 })
    expect(mocks.runAction).not.toHaveBeenCalled()
  })

  it('falha do comando no servidor (Levantar/Reiniciar): mensagem neutra, sem caminho nem arquivo do compose', async () => {
    const crm = await link('crm', P1)
    mocks.runAction.mockRejectedValueOnce(new DomainError(502, 'Não foi possível executar: bash: cd: /home/casaludica/casaludica.mkt: No such file or directory', 'ENVIRONMENT_ACTION_FAILED'))
    const error = await runPortalEnvironmentAction(actor(true), String(crm._id), 'restart', 'host' as never).then(() => null, (reason: DomainError) => reason)
    expect(error).toMatchObject({ status: 502, code: 'ENVIRONMENT_ACTION_FAILED', message: PORTAL_ACTION_FAILED })
    expect(JSON.stringify({ message: error!.message, details: error!.details })).not.toMatch(/casaludica|\/home|No such file/)
  })

  it('repositório removido do Opex: o vínculo órfão não publica para ninguém (atual nem anterior); a troca entre existentes avisa os dois', async () => {
    const crm = await link('crm', P1)
    projects.docs.splice(projects.docs.findIndex((item) => item._id === P1), 1)
    await publishPortalEnvironment(String(crm._id), 'status')
    await publishPortalEnvironment(String(crm._id), 'updated', { projectIds: [P1] })
    expect(mocks.publish).not.toHaveBeenCalled()
    await projects.create({ _id: P1, repo: 'nandobfer/casaludica.mkt' })
    await link('crm', P2)
    await publishPortalEnvironment(String(crm._id), 'updated', { projectIds: [P1] })
    expect(((mocks.publish.mock.calls[0] as unknown as [string[]])[0])).toHaveLength(2)
  })

  it('cliente inativo não recebe o aviso', async () => {
    const crm = await link('crm', P1)
    clients.docs.find((item) => String(item._id) === String(client._id))!.active = false
    await publishPortalEnvironment(String(crm._id), 'status')
    expect(mocks.publish).not.toHaveBeenCalled()
  })
})

describe('menu do portal', () => {
  it('Ambientes aparece para todos; Financeiro e Usuários só para o admin', async () => {
    const { clienteNav } = await import('@/features/orcamentos/portal/navigation')
    const labels = (isAdmin: boolean) => clienteNav(isAdmin)[0]!.items.map((item) => item.label)
    expect(labels(false)).toEqual(['Dashboard', 'Tarefas', 'Ambientes'])
    expect(labels(true)).toEqual(['Dashboard', 'Tarefas', 'Ambientes', 'Financeiro', 'Usuários', 'Plugins'])
  })
})

describe('OPE-242: servidor no portal', () => {
  /** A visão do servidor como a lista monta (serverDocStatus/settingsOfDoc reais) a partir de um cadastro realista. */
  const serverDoc = (portLinkHost: string) => ({ _id: 'a'.repeat(24), kind: 'custom', name: 'Produção', host: '10.20.30.40', port: 2222, username: 'deploy', authKind: 'key', privateKey: { v: 1, c: 'k' }, hostFingerprint: 'SHA256:segredo-da-identidade', hostKeyMismatch: null, settings: { baseDir: 'opex-envs', registryPort: 5050, keepTags: 5, portLinkHost } })
  const remoteView = async (available: boolean, portLinkHost = '') => {
    const { serverDocStatus, settingsOfDoc } = await import('@/features/environments/server/access')
    const doc = serverDoc(portLinkHost) as unknown as Parameters<typeof serverDocStatus>[0]
    return { status: { ...serverDocStatus(doc), available }, server: { settings: settingsOfDoc(doc) } }
  }

  it('F7: remoto sem endereço dos links: sem link e o host SSH nunca vai ao portal; só o nome do servidor', async () => {
    const view = await remoteView(true)
    mocks.items.mockImplementation(async (list: Record<string, unknown>[]) => ({ items: list.map((env) => dto(env, { serverName: 'Produção', serverId: 'a'.repeat(24) })), access: { serverAvailable: true }, serverOf: () => view }))
    const [item] = await listPortalEnvironments(client)
    expect(item).toMatchObject({ serverName: 'Produção', portLinkHost: null, portLinks: false, blockedReason: null })
    const json = JSON.stringify(item)
    for (const leak of ['10.20.30.40', 'serverId', 'username', 'deploy@', 'SHA256', '2222', '"port"']) expect(json).not.toContain(leak)
  })

  it('F7: remoto com endereço dos links configurado: o link usa só ele', async () => {
    const view = await remoteView(true, 'loja.example.com')
    mocks.items.mockImplementation(async (list: Record<string, unknown>[]) => ({ items: list.map((env) => dto(env, { serverName: 'Produção' })), access: { serverAvailable: true }, serverOf: () => view }))
    const [item] = await listPortalEnvironments(client)
    expect(item).toMatchObject({ portLinkHost: 'loja.example.com', portLinks: true })
    expect(JSON.stringify(item)).not.toContain('10.20.30.40')
  })

  it('servidor do ambiente fora do ar ou troca de servidor pendente: motivo neutro', async () => {
    const offline = await remoteView(false)
    const online = await remoteView(true)
    mocks.items.mockImplementation(async (list: Record<string, unknown>[]) => ({ items: list.map((env) => dto(env, { serverName: 'Produção' })), access: { serverAvailable: true }, serverOf: () => offline }))
    expect((await listPortalEnvironments(client))[0]!.blockedReason).toBe(PORTAL_SERVER_UNAVAILABLE)
    mocks.items.mockImplementation(async (list: Record<string, unknown>[]) => ({ items: list.map((env) => dto(env, { serverName: 'Produção', serverChangePending: true })), access: { serverAvailable: true }, serverOf: () => online }))
    expect((await listPortalEnvironments(client))[0]!.blockedReason).toMatch(/mudança de servidor pendente/)
  })

  it('implantar com a troca de servidor pendente: 409 neutro (só o dono decide sobre a origem)', async () => {
    mocks.runAction.mockRejectedValueOnce(new DomainError(422, 'escolha', 'ENVIRONMENT_ORIGIN_CHOICE_REQUIRED'))
    await expect(runPortalEnvironmentAction(actor(true), String(loja._id), 'deploy')).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_SERVER_CHANGE_PENDING' })
  })
})
