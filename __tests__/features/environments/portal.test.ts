import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Ambientes no portal do cliente: vínculo pelo repositório, visão reduzida, ações do admin e tempo real. */

const mocks = vi.hoisted(() => ({
  runAction: vi.fn(async (): Promise<{ deployId: string | null; output: string | null }> => ({ deployId: 'd1', output: null })),
  logInfo: vi.fn(),
  publish: vi.fn(async () => {}),
  items: vi.fn(),
  serverAvailable: true,
  /** O ator da sessão nas rotas reais (`requireClientActor`). */
  routeActor: null as unknown,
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
  return { Environment: memoryModel(), EnvironmentDeploy: memoryModel(), environmentsDb: async () => {} }
})
vi.mock('@/features/environments/server/deploy', () => ({ runEnvironmentAction: mocks.runAction }))
vi.mock('@/features/environments/server/service', () => ({
  environmentItems: mocks.items,
  // A barra "Implantando" (OPE-265): o progresso do deploy em andamento, como a lista do dono.
  withDeployProgress: async (items: EnvironmentDto[]) => items.map((item) => ({ ...item, deployProgress: item.lastDeploy?.status === 'running' ? { deployId: item.lastDeploy.id, startedAt: item.lastDeploy.startedAt, estimateMs: 60000, sampleSize: 3, initial: false } : null })),
}))
vi.mock('@/features/environments/server/settings', () => ({ envLog: { info: mocks.logInfo, warn: vi.fn() }, runEnvHost: 'host', loadEnvironmentsSettings: async () => ({ baseDir: 'opex-envs', registryPort: 5050, keepTags: 5, portLinkHost: '189.24.7.73' }) }))
vi.mock('@/lib/pusher/channels', () => ({ publishToChannels: mocks.publish }))
vi.mock('@/features/auth/server/context', async (importOriginal) => {
  const original = (await importOriginal()) as Record<string, unknown>
  return { ...original, requireClientActor: vi.fn(async () => mocks.routeActor) }
})

import { AgenticCentral } from '@/lib/db/models/Agentic'
import { Project } from '@/lib/db/models/Project'
import { OrcamentoClient } from '@/lib/db/models/Orcamento'
import { Environment, EnvironmentDeploy } from '@/features/environments/server/models'
import { listPortalEnvironments, portalClientReaches, publishPortalEnvironment, publishPortalUsage, readPortalEnvironmentLogs, resolvePortalEnvironment, runPortalEnvironmentAction, toPortalEnvironment } from '@/features/environments/server/portal'
import type { EnvironmentDto } from '@/features/environments/types'
import { PORTAL_ACTION_FAILED, PORTAL_SERVER_UNAVAILABLE } from '@/features/environments/constants'
import { portalEnvironmentActionSchema } from '@/features/environments/schemas'
import { DomainError } from '@/lib/api/route'
import type { ClientActor } from '@/features/auth/server/context'
import { NextRequest } from 'next/server'
import { GET as listRoute } from '@/app/api/cliente/ambientes/route'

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
  for (const store of [centrals, clients, envs, projects, EnvironmentDeploy as unknown as Store]) store.docs.length = 0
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
  mocks.items.mockImplementation(async (list: Record<string, unknown>[]) => ({ items: list.map((env) => dto(env)), access: { serverAvailable: mocks.serverAvailable, pcAvailable: true } }))
})

describe('ambientes no portal do cliente', () => {
  it('lista só os de central do repositório vinculado (nem de outro cliente nem adotados), sem dados internos', async () => {
    const list = await listPortalEnvironments(client)
    expect(list.map((env) => env.slug)).toEqual(['loja'])
    const base = dto(loja)
    expect(list[0]).toEqual({
      id: String(loja._id),
      name: 'Loja',
      slug: 'loja',
      ref: 'main',
      // OPE-265: só o tipo da origem (filtro Origem).
      origin: 'central',
      health: 'running',
      deployedVersion: '1.2.0',
      // OPE-265: o container, o uso e os limites aplicados (as barras do card, com a base do dono).
      services: [{ service: 'app', container: 'loja-app-1', state: 'running', status: 'Up 2 hours', version: '1.2.0', listen: base.services[0]!.listen, limits: base.services[0]!.limits, usage: base.services[0]!.usage }],
      usageContext: { machine: 'server', capacity: null },
      portLinkHost: '189.24.7.73',
      portLinks: true,
      // OPE-265 (decisão do dono: "mostre tudo"): o deploy completo, com ref, commit e erro.
      lastDeploy: { id: 'd0', kind: 'deploy', status: 'success', ref: 'main', commit: 'abc', buildOn: 'pc', runOn: 'server', error: '/home/u/segredo falhou', startedAt: '2026-10-01T10:00:00.000Z', finishedAt: '2026-10-01T10:02:00.000Z', durationMs: 120000, version: '1.2.0', skipBuild: false, resumed: false },
      deployProgress: null,
      deploying: false,
      blockedReason: null,
      logsBlockedReason: null,
    })
  })

  it('OPE-265: o payload do portal nunca leva o que continua oculto (variáveis, caminhos, SSH, portas liberadas, limites e ajustes salvos)', async () => {
    const overrides = { services: [{ service: 'app', image: 'nginx:1.27', command: null, entrypoint: null, environment: [{ key: 'API_KEY', value: 'segredo-env' }], labels: null, ports: null, volumes: null, restart: null, healthcheck: null, dependsOn: null }], yaml: '' }
    mocks.items.mockImplementation(async (list: Record<string, unknown>[]) => ({
      items: list.map((env) =>
        dto(env, {
          serverId: 'b'.repeat(24),
          limits: { memoryGb: 7, swapGb: null, cpus: 3, services: [] } as never,
          composeOverrides: overrides,
          lastDeploy: { ...dto(env).lastDeploy!, serverId: 'b'.repeat(24), fromServerId: 'c'.repeat(24), originCleanup: 'keep', unclaimedVolumes: { id: 'u1', serverId: null, serverName: 'Prod', volumes: ['vol-sem-dono'] } },
        }),
      ),
      access: { serverAvailable: true, pcAvailable: true },
    }))
    const list = await listPortalEnvironments(client)
    const json = JSON.stringify(list)
    for (const key of ['envKeys', 'healthUrl', 'composeFile', 'centralId', 'projectName', 'composeOverrides', 'deployedLimits', 'serverId', 'fromServerId', 'originCleanup', 'unclaimedVolumes', 'source', 'ports', 'codeDelivery']) expect(json).not.toContain(`"${key}"`)
    expect(json).not.toMatch(/TOKEN|localhost:8080\/health|docker-compose\.yml|API_KEY|segredo-env|nginx|vol-sem-dono|bbbbbbbb|cccccccc/)
    expect(list[0]).not.toHaveProperty('ports')
    expect(list[0]).not.toHaveProperty('limits')
  })

  it('revisão v2 (F7): o JSON da rota GET /api/cliente/ambientes leva o uso e o container e nada do que é oculto', async () => {
    mocks.items.mockImplementation(async (list: Record<string, unknown>[]) => ({
      items: list.map((env) => dto(env, { serverId: 'b'.repeat(24), limits: { memoryGb: 7, swapGb: null, cpus: 3, services: [] } as never, lastDeploy: { ...dto(env).lastDeploy!, serverId: 'b'.repeat(24), unclaimedVolumes: { id: 'u1', serverId: null, serverName: 'Prod', volumes: ['vol-sem-dono'] } } })),
      access: { serverAvailable: true, pcAvailable: true },
    }))
    mocks.routeActor = actor(false)
    const response = await listRoute(new NextRequest('http://opex/api/cliente/ambientes'), { params: Promise.resolve({}) } as never)
    expect(response.status).toBe(200)
    const text = await response.text()
    const item = (JSON.parse(text) as { data: Record<string, unknown>[] }).data[0]
    // Permitidas: o uso, os limites aplicados, o container, o contexto de uso e o tipo da origem.
    expect(item).toMatchObject({ slug: 'loja', origin: 'central', usageContext: { machine: 'server' }, services: [{ container: 'loja-app-1', usage: { cpuPercent: 1, memoryBytes: 104857600 }, limits: { memoryGb: 1 } }] })
    const hidden = ['envKeys', 'healthUrl', 'composeFile', 'centralId', 'projectName', 'composeOverrides', 'serverId', 'unclaimedVolumes', 'source', 'ports']
    for (const key of hidden) expect(text).not.toContain(JSON.stringify(key) + ':')
    expect(text).not.toMatch(/TOKEN|localhost:8080\/health|vol-sem-dono|bbbbbbbb/)
  })

  it('OPE-265: Logs pela regra do dono com o texto neutro: em andamento, nunca implantado, servidor ou PC fora do ar', async () => {
    const running = { ...dto(loja).lastDeploy!, status: 'running' as const, finishedAt: null, durationMs: null }
    expect(toPortalEnvironment(dto(loja, { lastDeploy: running })).logsBlockedReason).toBe('Há um deploy em andamento')
    expect(toPortalEnvironment(dto(loja, { deployedOn: null })).logsBlockedReason).toBe('O ambiente ainda não foi implantado')
    mocks.serverAvailable = false
    expect((await listPortalEnvironments(client))[0]!.logsBlockedReason).toBe(PORTAL_SERVER_UNAVAILABLE)
    // No PC com o túnel fechado: o motivo do dono (túnel do Builder Machine) não vai ao portal.
    mocks.items.mockImplementation(async (list: Record<string, unknown>[]) => ({ items: list.map((env) => dto(env, { runOn: 'pc', deployedOn: { buildOn: 'pc', runOn: 'pc' } })), access: { serverAvailable: true, pcAvailable: false } }))
    const [pc] = await listPortalEnvironments(client)
    expect(pc!.logsBlockedReason).toBe(PORTAL_SERVER_UNAVAILABLE)
    expect(pc!.usageContext.machine).toBe('pc')
  })

  it('OPE-265: deploy em andamento leva a barra "Implantando" (o progresso da lista do dono)', async () => {
    mocks.items.mockImplementation(async (list: Record<string, unknown>[]) => ({ items: list.map((env) => dto(env, { lastDeploy: { ...dto(env).lastDeploy!, status: 'running', finishedAt: null, durationMs: null } })), access: { serverAvailable: true } }))
    const [env] = await listPortalEnvironments(client)
    expect(env!.deployProgress).toEqual({ deployId: 'd0', startedAt: '2026-10-01T10:00:00.000Z', estimateMs: 60000, sampleSize: 3, initial: false })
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
    // OPE-265: derrubar é o mesmo `down` do dono (remove os containers e mantém os volumes).
    expect(await runPortalEnvironmentAction(actor(true), String(loja._id), 'down', 'host' as never)).toEqual({ started: false })
    expect(mocks.runAction).toHaveBeenLastCalledWith(String(loja._id), { action: 'down' }, 'u1', 'host')
  })

  it('revisão v2 (F3): deploy em andamento gravado no banco (outro processo ou à espera de retomada): derrubar, levantar e reiniciar respondem 409 sem rodar nada', async () => {
    const deploy = await (EnvironmentDeploy as unknown as Store).create({ environmentId: String(loja._id), status: 'running' })
    envs.docs.find((env) => env.slug === 'loja')!.lastDeployId = String(deploy._id)
    for (const action of ['down', 'up', 'restart'] as const) {
      await expect(runPortalEnvironmentAction(actor(true), String(loja._id), action, 'host' as never)).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_BUSY' })
    }
    expect(mocks.runAction).not.toHaveBeenCalled()
    const stored = (EnvironmentDeploy as unknown as Store).docs[0]!
    stored.status = 'success'
    await runPortalEnvironmentAction(actor(true), String(loja._id), 'down', 'host' as never)
    expect(mocks.runAction).toHaveBeenCalledWith(String(loja._id), { action: 'down' }, 'u1', 'host')
  })

  it('OPE-265: derrubar é só do admin e do ambiente vinculado; a rota aceita a ação', async () => {
    await expect(runPortalEnvironmentAction(actor(false), String(loja._id), 'down')).rejects.toMatchObject({ status: 403 })
    const outro = envs.docs.find((env) => env.slug === 'outro')!
    await expect(runPortalEnvironmentAction(actor(true), String(outro._id), 'down')).rejects.toMatchObject({ status: 404 })
    expect(mocks.runAction).not.toHaveBeenCalled()
    expect(portalEnvironmentActionSchema.safeParse({ action: 'down' }).success).toBe(true)
    expect(portalEnvironmentActionSchema.safeParse({ action: 'move' }).success).toBe(false)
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
    // As mesmas chaves dos demais: da origem só o tipo (OPE-265, filtro Origem); pasta, git e projeto do compose não vão.
    expect(Object.keys(crm).sort()).toEqual(Object.keys(list.find((env) => env.slug === 'loja')!).sort())
    expect(list.map((env) => env.origin)).toEqual(['adopted', 'central', 'managed'])
    expect(JSON.stringify(crm)).not.toMatch(/\/srv\/crm|pullOnRedeploy|projectId|"git"|"source"|workingDir/)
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
    return { status: { ...serverDocStatus(doc), available }, server: { settings: settingsOfDoc(doc), access: { pcAvailable: false } }, snap: { server: { containers: [], host: { cpus: 4, memoryGb: 8, swapGb: 0, disk: { totalBytes: 100, usedBytes: 50 } } }, pc: { containers: [], host: null } } }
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
    // OPE-265: a capacidade da máquina do servidor do ambiente (base do % sem limite).
    expect(item!.usageContext).toEqual({ machine: 'server', capacity: { cpus: 4, memoryGb: 8, swapGb: 0, disk: { totalBytes: 100, usedBytes: 50 } } })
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

describe('OPE-265: logs do ambiente no portal', () => {
  const deployed = () => {
    envs.docs.find((env) => env.slug === 'loja')!.deployedOn = { buildOn: 'server', runOn: 'server' }
  }

  it('qualquer usuário do cliente vinculado (admin ou não) lê os logs pelo serviço do dono; o log do servidor não leva a saída', async () => {
    deployed()
    mocks.runAction.mockResolvedValue({ deployId: null, output: 'app-1  | MARCADOR-DE-LOG' })
    expect(await readPortalEnvironmentLogs(actor(false), String(loja._id), 'host' as never)).toEqual({ output: 'app-1  | MARCADOR-DE-LOG' })
    // Revisão v2 (F2): sem a preparação que grava o arquivo de variáveis no host.
    expect(mocks.runAction).toHaveBeenCalledWith(String(loja._id), { action: 'logs' }, 'u1', 'host', { readOnlyLogs: true })
    expect(await readPortalEnvironmentLogs(actor(true), String(loja._id), 'host' as never)).toEqual({ output: 'app-1  | MARCADOR-DE-LOG' })
    expect(JSON.stringify(mocks.logInfo.mock.calls)).not.toContain('MARCADOR')
    mocks.runAction.mockReset()
    mocks.runAction.mockResolvedValue({ deployId: 'd1', output: null })
  })

  it('ambiente de outro cliente, adotado sem vínculo ou inexistente: 404 sem rodar nada', async () => {
    const outro = envs.docs.find((env) => env.slug === 'outro')!
    const crm = envs.docs.find((env) => env.slug === 'crm')!
    for (const id of [String(outro._id), String(crm._id), 'f'.repeat(24)]) await expect(readPortalEnvironmentLogs(actor(true), id)).rejects.toMatchObject({ status: 404 })
    expect(mocks.runAction).not.toHaveBeenCalled()
  })

  it('nunca implantado: 409 sem rodar nada', async () => {
    await expect(readPortalEnvironmentLogs(actor(true), String(loja._id))).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_NOT_DEPLOYED' })
    expect(mocks.runAction).not.toHaveBeenCalled()
  })

  it('servidor ou PC indisponível: 409 neutro; falha do comando: 502 neutro (sem o motivo do dono)', async () => {
    deployed()
    mocks.runAction.mockRejectedValueOnce(new DomainError(409, 'Envie a chave SSH', 'ENV_SERVER_NOT_READY'))
    await expect(readPortalEnvironmentLogs(actor(true), String(loja._id))).rejects.toMatchObject({ status: 409, message: PORTAL_SERVER_UNAVAILABLE })
    mocks.runAction.mockRejectedValueOnce(new DomainError(409, 'Túnel do Builder Machine fechado', 'ENVIRONMENT_PC_UNAVAILABLE'))
    await expect(readPortalEnvironmentLogs(actor(true), String(loja._id))).rejects.toMatchObject({ status: 409, message: PORTAL_SERVER_UNAVAILABLE })
    mocks.runAction.mockRejectedValueOnce(new DomainError(502, 'falhou em /home/u/loja/.env', 'ENVIRONMENT_ACTION_FAILED'))
    await expect(readPortalEnvironmentLogs(actor(true), String(loja._id))).rejects.toMatchObject({ status: 502, message: PORTAL_ACTION_FAILED })
    // Deploy em andamento: a recusa do dono segue (texto sem dados do servidor).
    mocks.runAction.mockRejectedValueOnce(new DomainError(409, 'Há um deploy deste ambiente em andamento', 'ENVIRONMENT_BUSY'))
    await expect(readPortalEnvironmentLogs(actor(true), String(loja._id))).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_BUSY' })
  })

  it('regressão F2: o comando dos logs falhou (código diferente de zero): 502 neutro, sem a saída do shell com o caminho', async () => {
    deployed()
    mocks.runAction.mockResolvedValueOnce({ deployId: null, output: 'bash: cd: /home/casaludica/casaludica.mkt: No such file or directory', exitCode: 1 } as never)
    const error = await readPortalEnvironmentLogs(actor(false), String(loja._id)).then(() => null, (reason: DomainError) => reason)
    expect(error).toMatchObject({ status: 502, code: 'ENVIRONMENT_ACTION_FAILED', message: PORTAL_ACTION_FAILED })
    expect(JSON.stringify({ message: error!.message, details: error!.details })).not.toMatch(/casaludica|\/home|No such file/)
    expect(JSON.stringify(mocks.logInfo.mock.calls)).not.toMatch(/casaludica/)
  })

  it('regressão F5: deploy em andamento gravado no banco (outro processo ou à espera de retomada): 409 sem rodar o comando', async () => {
    deployed()
    const deploy = await (EnvironmentDeploy as unknown as Store).create({ environmentId: String(loja._id), status: 'running' })
    envs.docs.find((env) => env.slug === 'loja')!.lastDeployId = String(deploy._id)
    await expect(readPortalEnvironmentLogs(actor(true), String(loja._id), 'host' as never)).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_BUSY' })
    expect(mocks.runAction).not.toHaveBeenCalled()
    // Concluído: os logs voltam a ser lidos.
    ;(EnvironmentDeploy as unknown as Store).docs[0]!.status = 'success'
    mocks.runAction.mockResolvedValueOnce({ deployId: null, output: 'ok', exitCode: 0 } as never)
    expect(await readPortalEnvironmentLogs(actor(true), String(loja._id), 'host' as never)).toEqual({ output: 'ok' })
  })
})

describe('OPE-265: leitura do disco avisa o portal', () => {
  it('publica { id: null, change: "usage" } só para os clientes ativos com ambiente vinculado', async () => {
    await publishPortalUsage()
    const [channels, event, payload] = mocks.publish.mock.calls[0] as unknown as [string[], string, unknown]
    expect(event).toBe('cliente-environments-updated')
    expect(payload).toEqual({ id: null, change: 'usage' })
    // Os dois clientes têm ambientes de central (Loja e Outro).
    expect(channels).toHaveLength(2)
    expect(channels).toContain(`private-client-${client._id}`)
  })

  it('sem ambiente vinculado a cliente ativo: não publica', async () => {
    for (const item of clients.docs) item.active = false
    await publishPortalUsage()
    expect(mocks.publish).not.toHaveBeenCalled()
  })
})

describe('OPE-265: conferência do vínculo do log ao vivo (só o ambiente pedido)', () => {
  it('central e adotado vinculados alcançam; repositório tirado do cliente, órfão, cliente inativo ou de outro cliente não', async () => {
    const clientId = String(client._id)
    const doc = (slug: string) => envs.docs.find((env) => env.slug === slug)!
    expect(await portalClientReaches(clientId, String(loja._id))).toBe(true)
    expect(await portalClientReaches(clientId, String(doc('outro')._id))).toBe(false)
    doc('crm').projectId = P1
    expect(await portalClientReaches(clientId, String(doc('crm')._id))).toBe(true)
    // Repositório removido do Opex: o vínculo do adotado fica órfão.
    projects.docs.splice(projects.docs.findIndex((item) => item._id === P1), 1)
    expect(await portalClientReaches(clientId, String(doc('crm')._id))).toBe(false)
    // O dono tira o repositório do cliente (relido do banco a cada conferência).
    clients.docs.find((item) => String(item._id) === clientId)!.projectIds = []
    expect(await portalClientReaches(clientId, String(loja._id))).toBe(false)
    clients.docs.find((item) => String(item._id) === clientId)!.projectIds = [P1]
    clients.docs.find((item) => String(item._id) === clientId)!.active = false
    expect(await portalClientReaches(clientId, String(loja._id))).toBe(false)
    expect(await portalClientReaches(clientId, 'nao-e-id')).toBe(false)
  })

  it('não carrega a lista de ambientes do cliente: uma leitura por id, com projeção', async () => {
    const find = vi.spyOn(Environment, 'find')
    const findById = vi.spyOn(Environment, 'findById')
    expect(await portalClientReaches(String(client._id), String(loja._id))).toBe(true)
    expect(find).not.toHaveBeenCalled()
    expect(findById).toHaveBeenCalledTimes(1)
  })
})
