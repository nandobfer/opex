import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * OPE-265: deploys e logs do ambiente no portal do cliente. O vínculo é conferido em toda leitura (deploy de ambiente de
 * outro cliente, inexistente, apagado ou com id inválido: o mesmo 404) e as rotas de `/api/cliente/ambientes` exigem a
 * sessão do cliente e delegam às mesmas funções do dono.
 */

const OWN = 'a'.repeat(24)
const FOREIGN = 'b'.repeat(24)
const DEPLOY_OWN = 'c'.repeat(24)
const DEPLOY_FOREIGN = 'd'.repeat(24)

const mocks = vi.hoisted(() => ({
  actor: { userId: 'u1', client: { _id: 'cli1', projectIds: ['p1'] }, isAdmin: false } as unknown,
  unauthorized: false,
  deploys: new Map<string, { environmentId: string }>(),
  listDeploys: vi.fn(),
  loadDeployPage: vi.fn(),
  snapshot: vi.fn(async () => [{ type: 'log', text: 'build ok' }]),
  stream: vi.fn(async () => new Response('{"type":"log","text":"x"}\n')),
  logs: vi.fn(async () => ({ output: 'linhas' })),
  /** O cliente como está no banco agora (relido pelo log ao vivo). */
  fresh: { _id: 'cli1', projectIds: ['p1'] } as { _id: string; projectIds: string[] } | null,
  /** O usuário como está no banco agora: ativo e no cliente (a regra real está em client-actor-valid.test.ts). */
  userValid: true,
}))

vi.mock('@/features/auth/server/context', async () => {
  const { DomainError } = await import('@/lib/api/route')
  return {
    requireClientActor: vi.fn(async () => {
      if (mocks.unauthorized) throw new DomainError(401, 'Não autenticado', 'UNAUTHORIZED')
      return mocks.actor
    }),
    clientActorStillValid: vi.fn(async () => mocks.userValid),
  }
})
vi.mock('@/features/environments/server/models', () => ({
  environmentsDb: async () => undefined,
  EnvironmentDeploy: { findById: (id: string) => ({ select: () => ({ lean: async () => mocks.deploys.get(id) ?? null }) }) },
}))
vi.mock('@/features/environments/server/portal', async () => {
  const { DomainError } = await import('@/lib/api/route')
  return {
    // O vínculo do cliente: só o ambiente OWN é dele.
    loadPortalEnvironment: vi.fn(async (current: { projectIds?: string[] }, id: string) => {
      if (id !== OWN || !(current.projectIds ?? []).includes('p1')) throw new DomainError(404, 'Ambiente não encontrado', 'ENVIRONMENT_NOT_FOUND')
      return { _id: id }
    }),
    // A conferência restrita ao ambiente (a regra real está em portal.test.ts): o cliente de agora ainda tem o repositório.
    portalClientReaches: vi.fn(async (_clientId: string, id: string) => id === OWN && (mocks.fresh?.projectIds ?? []).includes('p1')),
    toPortalDeploySummary: (deploy: Record<string, unknown>) => {
      const { serverId: _a, fromServerId: _b, originCleanup: _c, unclaimedVolumes: _d, ...rest } = deploy
      return rest
    },
    readPortalEnvironmentLogs: mocks.logs,
  }
})
vi.mock('@/features/environments/server/service', () => ({ listDeploys: mocks.listDeploys }))
vi.mock('@/features/environments/server/deploy-page', () => ({ loadDeployPage: mocks.loadDeployPage }))
vi.mock('@/features/environments/server/stream', () => ({ deploySnapshot: mocks.snapshot, openDeployStream: mocks.stream }))
vi.mock('@/features/environments/server/settings', () => ({ envLog: { info: vi.fn(), warn: vi.fn() } }))

import { NextRequest } from 'next/server'
import { assertPortalDeploy, listPortalDeploys, loadPortalDeploy, openPortalDeployStream, portalDeploySnapshot } from '@/features/environments/server/portal-deploys'
import { GET as deploysRoute } from '@/app/api/cliente/ambientes/[id]/deploys/route'
import { GET as deployRoute } from '@/app/api/cliente/ambientes/deploys/[deployId]/route'
import { POST as eventsRoute } from '@/app/api/cliente/ambientes/deploys/[deployId]/events/route'
import { POST as logsRoute } from '@/app/api/cliente/ambientes/[id]/logs/route'

const client = { _id: 'cli1', projectIds: ['p1'] } as never
const streamActor = { client, userId: 'u1', preview: false } as never
const summary = { id: DEPLOY_OWN, kind: 'deploy', status: 'failed', ref: 'main', commit: 'abc12345', buildOn: 'server', runOn: 'server', error: 'falhou', startedAt: '2026-12-09T10:00:00.000Z', finishedAt: null, durationMs: null, version: null, skipBuild: false, resumed: false, composeVersion: null, serverId: 'x'.repeat(24), fromServerId: null, originCleanup: null, unclaimedVolumes: { id: 'u', serverId: null, serverName: 'S', volumes: ['v'] } }
const params = <T,>(value: T) => ({ params: Promise.resolve(value) })
const request = (url: string, method = 'GET') => new NextRequest(`http://opex${url}`, { method })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.unauthorized = false
  mocks.fresh = { _id: 'cli1', projectIds: ['p1'] }
  mocks.userValid = true
  mocks.deploys = new Map([
    [DEPLOY_OWN, { environmentId: OWN }],
    [DEPLOY_FOREIGN, { environmentId: FOREIGN }],
  ])
  mocks.listDeploys.mockResolvedValue([summary])
  mocks.loadDeployPage.mockResolvedValue({ deploy: summary, environmentId: OWN, environmentName: 'Loja' })
})

describe('deploys no portal (vínculo)', () => {
  it('deploy de ambiente do cliente passa; de outro cliente, inexistente ou id inválido: o mesmo 404', async () => {
    await expect(assertPortalDeploy(client, DEPLOY_OWN)).resolves.toBe(OWN)
    for (const id of [DEPLOY_FOREIGN, 'e'.repeat(24), 'nao-e-id']) await expect(assertPortalDeploy(client, id)).rejects.toMatchObject({ status: 404, code: 'DEPLOY_NOT_FOUND' })
  })

  it('histórico: o do ambiente do cliente, sem os ids internos nem os volumes sem dono; de outro cliente, 404', async () => {
    const list = await listPortalDeploys(client, OWN)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: DEPLOY_OWN, commit: 'abc12345', error: 'falhou' })
    expect(JSON.stringify(list)).not.toMatch(/serverId|fromServerId|originCleanup|unclaimedVolumes/)
    await expect(listPortalDeploys(client, FOREIGN)).rejects.toMatchObject({ status: 404 })
    expect(mocks.listDeploys).toHaveBeenCalledTimes(1)
  })

  it('modal, retrato e stream só depois do vínculo; de outro cliente nada é lido', async () => {
    expect((await loadPortalDeploy(client, DEPLOY_OWN)).deploy).not.toHaveProperty('serverId')
    expect(await portalDeploySnapshot(client, DEPLOY_OWN)).toEqual([{ type: 'log', text: 'build ok' }])
    await openPortalDeployStream(streamActor, DEPLOY_OWN, new AbortController().signal)
    expect(mocks.stream).toHaveBeenCalledWith(DEPLOY_OWN, expect.anything())
    vi.clearAllMocks()
    await expect(loadPortalDeploy(client, DEPLOY_FOREIGN)).rejects.toMatchObject({ status: 404 })
    await expect(portalDeploySnapshot(client, DEPLOY_FOREIGN)).rejects.toMatchObject({ status: 404 })
    await expect(openPortalDeployStream(streamActor, DEPLOY_FOREIGN, new AbortController().signal)).rejects.toMatchObject({ status: 404 })
    expect(mocks.loadDeployPage).not.toHaveBeenCalled()
    expect(mocks.snapshot).not.toHaveBeenCalled()
    expect(mocks.stream).not.toHaveBeenCalled()
  })
})

describe('regressão F3: log ao vivo com o vínculo conferido durante a conexão', () => {
  const decoder = new TextDecoder()
  const live = () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const source = new ReadableStream<Uint8Array>({ start: (value) => void (controller = value) })
    return { source, push: (line: string) => controller.enqueue(new TextEncoder().encode(line)) }
  }

  it('o dono tira o repositório do cliente com a conexão aberta: a linha seguinte, logo depois, não é entregue e a conexão fecha', async () => {
    const { source, push } = live()
    mocks.stream.mockResolvedValueOnce(new Response(source))
    const reader = (await openPortalDeployStream(streamActor, DEPLOY_OWN, new AbortController().signal)).body!.getReader()
    push('linha 1\n')
    expect(decoder.decode((await reader.read()).value)).toBe('linha 1\n')
    // Revogação logo depois de uma conferência (sem esperar nenhum intervalo): a próxima linha já não chega.
    mocks.fresh = { _id: 'cli1', projectIds: [] }
    push('linha depois da revogação\n')
    expect(await reader.read()).toEqual({ done: true, value: undefined })
  })

  it('cada trecho é conferido de novo (sem reaproveitar a conferência anterior); cliente removido também encerra', async () => {
    const kept = live()
    mocks.stream.mockResolvedValueOnce(new Response(kept.source))
    const reader = (await openPortalDeployStream(streamActor, DEPLOY_OWN, new AbortController().signal)).body!.getReader()
    kept.push('linha 2\n')
    kept.push('linha 3\n')
    expect(decoder.decode((await reader.read()).value)).toBe('linha 2\n')
    expect(decoder.decode((await reader.read()).value)).toBe('linha 3\n')
    const removed = live()
    mocks.stream.mockResolvedValueOnce(new Response(removed.source))
    const second = (await openPortalDeployStream(streamActor, DEPLOY_OWN, new AbortController().signal)).body!.getReader()
    mocks.fresh = null
    removed.push('linha 4\n')
    expect((await second.read()).done).toBe(true)
  })

  it('regressão (revisão v2, F1): o usuário sai do cliente com a conexão aberta, cliente e repositório ativos: nada mais chega', async () => {
    const { source, push } = live()
    mocks.stream.mockResolvedValueOnce(new Response(source))
    const reader = (await openPortalDeployStream(streamActor, DEPLOY_OWN, new AbortController().signal)).body!.getReader()
    push('linha 1\n')
    expect(decoder.decode((await reader.read()).value)).toBe('linha 1\n')
    mocks.userValid = false
    push('linha depois de sair do cliente\n')
    expect(await reader.read()).toEqual({ done: true, value: undefined })
    expect(mocks.fresh).toEqual({ _id: 'cli1', projectIds: ['p1'] })
  })

  it('a rota passa o ator inteiro (o usuário, não só o cliente) ao log ao vivo', async () => {
    const { source, push } = live()
    mocks.stream.mockResolvedValueOnce(new Response(source))
    const { clientActorStillValid } = await import('@/features/auth/server/context')
    const response = await eventsRoute(request(`/api/cliente/ambientes/deploys/${DEPLOY_OWN}/events`, 'POST'), params({ deployId: DEPLOY_OWN }))
    const reader = response.body!.getReader()
    push('linha\n')
    await reader.read()
    expect(clientActorStillValid).toHaveBeenCalledWith(mocks.actor)
  })
})

describe('rotas de /api/cliente/ambientes (OPE-265)', () => {
  it('logs, histórico, deploy e retrato delegam com o cliente da sessão', async () => {
    const logs = await logsRoute(request(`/api/cliente/ambientes/${OWN}/logs`, 'POST'), params({ id: OWN }))
    expect((await logs.json()).data).toEqual({ output: 'linhas' })
    expect(mocks.logs).toHaveBeenCalledWith(mocks.actor, OWN)
    expect((await (await deploysRoute(request(`/api/cliente/ambientes/${OWN}/deploys`), params({ id: OWN }))).json()).data).toHaveLength(1)
    expect((await (await deployRoute(request(`/api/cliente/ambientes/deploys/${DEPLOY_OWN}`), params({ deployId: DEPLOY_OWN }))).json()).data.environmentName).toBe('Loja')
    const snapshot = await eventsRoute(request(`/api/cliente/ambientes/deploys/${DEPLOY_OWN}/events?snapshot=1`, 'POST'), params({ deployId: DEPLOY_OWN }))
    expect((await snapshot.json()).data).toEqual({ lines: [{ type: 'log', text: 'build ok' }] })
  })

  it('deploy de outro cliente: 404 nas rotas', async () => {
    expect((await deployRoute(request(`/api/cliente/ambientes/deploys/${DEPLOY_FOREIGN}`), params({ deployId: DEPLOY_FOREIGN }))).status).toBe(404)
    expect((await eventsRoute(request(`/api/cliente/ambientes/deploys/${DEPLOY_FOREIGN}/events`, 'POST'), params({ deployId: DEPLOY_FOREIGN }))).status).toBe(404)
    expect((await deploysRoute(request(`/api/cliente/ambientes/${FOREIGN}/deploys`), params({ id: FOREIGN }))).status).toBe(404)
  })

  it('sem sessão do cliente: 401 e nada é lido', async () => {
    mocks.unauthorized = true
    expect((await logsRoute(request(`/api/cliente/ambientes/${OWN}/logs`, 'POST'), params({ id: OWN }))).status).toBe(401)
    expect((await deployRoute(request(`/api/cliente/ambientes/deploys/${DEPLOY_OWN}`), params({ deployId: DEPLOY_OWN }))).status).toBe(401)
    expect(mocks.logs).not.toHaveBeenCalled()
    expect(mocks.loadDeployPage).not.toHaveBeenCalled()
  })
})
