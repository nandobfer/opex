import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryModel } from '../../helpers/memory-model'

/** Coleta no servidor do Opex: configuração, recepção dos lotes, gravação dos resumos, diagnóstico e cobertura. */

const mocks = vi.hoisted(() => ({
  models: {} as Record<string, unknown>,
  values: null as Record<string, unknown> | null,
  session: null as unknown,
  publish: vi.fn(async () => undefined),
  prometheus: { targets: vi.fn(), collectionEnabled: vi.fn(), operations: vi.fn() },
  umami: { websites: vi.fn(), pageviews: vi.fn(), events: vi.fn() },
  environments: [] as unknown[],
}))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(async () => undefined) }))
vi.mock('@/lib/db/models/Telemetry', async () => {
  const { memoryModel: create } = await import('../../helpers/memory-model')
  Object.assign(mocks.models, { TelemetryRollup: create(), TelemetryRelease: create(), TelemetryCatalog: create(), TelemetryProject: create(), TelemetrySource: create() })
  return mocks.models
})
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: async () => ({ prometheusUrl: 'http://prometheus:9090' }) }))
vi.mock('@nandobfer/integracoes/server', () => ({ persistence: async () => ({ configs: { list: async () => (mocks.values ? [{ integrationId: 'telemetria', publicValues: mocks.values }] : []) } }) }))
vi.mock('@nandobfer/integracoes/telemetria/integration/server', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  prometheusReader: () => mocks.prometheus,
  umamiReader: () => mocks.umami,
}))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: mocks.publish }))
vi.mock('@/features/environments/server/models', () => ({ Environment: { find: () => ({ select: () => ({ lean: async () => mocks.environments }) }) } }))
vi.mock('@/features/auth/server/context', () => ({
  sessionFromRequest: async () => mocks.session,
  requireAdminSession: async () => {
    const { DomainError } = await import('@/lib/api/route')
    if ((mocks.session as { kind?: string } | null)?.kind !== 'admin') throw new DomainError(401, 'Sem acesso')
  },
}))
vi.mock('@/lib/logger', () => ({ logApiError: vi.fn(), logger: { error: vi.fn(), warn: vi.fn() }, loggerFor: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) }))

import { TelemetrySourceError } from '@nandobfer/integracoes/telemetria/integration/server'
import { POST } from '@/app/api/telemetry/route'
import { GET as GET_CONFIG } from '@/app/api/telemetry/config/route'
import { GET as GET_DIAGNOSTICS } from '@/app/api/telemetry/diagnostics/route'
import * as models from '@/lib/db/models/Telemetry'
import { telemetry } from '@/lib/telemetry/server'
import { getTelemetryCoverage } from '@/features/telemetry/server/coverage'
import { getTelemetryDiagnostics } from '@/features/telemetry/server/diagnostics'
import { discoverTelemetry } from '@/features/telemetry/server/discovery'
import { syncTelemetrySettings } from '@/features/telemetry/server/settings'
import { flushTelemetry, registerTelemetryRelease } from '@/features/telemetry/server/store'
import { runTelemetryCycle } from '@/features/telemetry/server/boot'

type Memory = ReturnType<typeof memoryModel>
const memory = (name: keyof typeof models) => models[name] as unknown as Memory
const admin = { kind: 'admin', iat: 1 }

let seq = 0
const signal = (change: object = {}) => ({ operation: 'tasks.list.filter', outcome: 'ok', durationMs: 120, sampleRate: 1, ...change })
const batch = (signals: object[] = [signal()], change: object = {}) => ({
  v: 1,
  id: `lote-de-teste-${++seq}`,
  release: { version: null, buildId: null },
  loss: { dropped: 0, failed: 0, sends: 0, sendMs: 0 },
  signals,
  ...change,
})
const send = (body: unknown, headers: Record<string, string> = {}) =>
  POST(new NextRequest('http://opex.local/api/telemetry', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { host: 'opex.local', origin: 'http://opex.local', 'content-type': 'application/json', ...headers } }))

const production = () => {
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('OPEX_PRODUCTION_TELEMETRY', '1')
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const name of Object.keys(models) as (keyof typeof models)[]) memory(name).docs.length = 0
  telemetry.drain()
  telemetry.configure({ enabled: true, sampleRate: 1 })
  mocks.values = { developmentEnabled: true }
  // Uma sessão por teste: o limite de envios é por sessão.
  mocks.session = { ...admin, iat: ++seq }
  mocks.environments = []
  mocks.prometheus.targets.mockResolvedValue([])
  mocks.umami.websites.mockResolvedValue([])
})
afterEach(() => vi.unstubAllEnvs())

describe('configuração por ambiente', () => {
  it('só a produção começa ligada; a prévia tem interruptor próprio', async () => {
    mocks.values = null
    expect(await syncTelemetrySettings()).toEqual({ environment: 'development', enabled: false, sampleRate: 1 })
    production()
    expect(await syncTelemetrySettings()).toMatchObject({ environment: 'production', enabled: true })
    vi.stubEnv('OPEX_PREVIEW', '1')
    expect(await syncTelemetrySettings()).toMatchObject({ environment: 'preview', enabled: false })
  })

  it('ligar e desligar vale sem reiniciar e avisa as telas só quando muda', async () => {
    await syncTelemetrySettings()
    expect(mocks.publish).not.toHaveBeenCalled()
    mocks.values = { developmentEnabled: false, samplePercent: 50 }
    expect(await syncTelemetrySettings()).toMatchObject({ enabled: false, sampleRate: 0.5 })
    expect(telemetry.settings()).toEqual({ enabled: false, sampleRate: 0.5 })
    expect(mocks.publish).toHaveBeenCalledExactlyOnceWith('telemetry-config-updated', { environment: 'development' })
  })

  it('a leitura exige a sessão do dono', async () => {
    mocks.session = { kind: 'client' }
    expect((await GET_CONFIG(new NextRequest('http://opex.local/api/telemetry/config'), { params: Promise.resolve({}) })).status).toBe(401)
  })
})

describe('POST /api/telemetry', () => {
  it('aceita o lote do dono e devolve a configuração em vigor', async () => {
    const response = await send(batch())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ enabled: true, sampleRate: 1, accepted: 1 })
  })

  it.each([
    ['usuário do portal', 401, () => (mocks.session = { kind: 'client', iat: 1 }), {}, undefined],
    ['visitante', 401, () => (mocks.session = null), {}, undefined],
    ['outra origem', 403, () => undefined, { origin: 'https://outro.example' }, undefined],
    ['operação fora do catálogo', 400, () => undefined, {}, [signal({ operation: 'tasks.privado' })]],
    ['campo a mais (valor pesquisado)', 400, () => undefined, {}, [signal({ search: 'privado' })]],
  ])('recusa %s', async (_name, status, prepare, headers, signals) => {
    prepare()
    expect((await send(batch(signals), headers as Record<string, string>)).status).toBe(status)
    expect(telemetry.drain().rollups).toEqual([])
  })

  it('versão desconhecida entra sem identificação; a que já rodou no ambiente é mantida', async () => {
    const now = new Date()
    await models.TelemetryRelease.updateOne({ _id: 'development|antigo' }, { $set: { version: '1.0.0', buildId: 'antigo', startedAt: now } }, { upsert: true })
    await send(batch([signal()], { release: { version: '1.0.0', buildId: 'antigo' } }))
    await send(batch([signal()], { release: { version: '9.9.9', buildId: 'inventado' } }))
    expect(telemetry.drain().rollups.map(({ release }) => release.buildId).sort()).toEqual(['antigo', null])
  })
})

describe('resumos por hora', () => {
  it('soma as gravações da mesma hora e aparece no diagnóstico, sem nada além de nomes fixos', async () => {
    await send(batch([signal(), signal({ outcome: 'error', errorType: 'network', durationMs: 3000 })]))
    await flushTelemetry()
    await send(batch([signal({ durationMs: 80 }), signal({ outcome: 'cancelled' })], { loss: { dropped: 2, failed: 1, sends: 2, sendMs: 90 } }))
    await flushTelemetry()
    const docs = memory('TelemetryRollup').docs
    expect(docs.find((doc) => doc.outcome === 'ok')).toMatchObject({ kind: 'operation', environment: 'development', operation: 'tasks.list.filter', count: 2, totalMs: 200 })
    expect(mocks.publish).toHaveBeenLastCalledWith('telemetry-updated', { environment: 'development' })

    const diagnostics = await getTelemetryDiagnostics()
    expect(diagnostics.sources.map(({ id, state }) => [id, state])).toEqual([['app', 'receiving'], ['prometheus', 'not_applicable'], ['umami', 'not_applicable']])
    expect(diagnostics.operations.find(({ name }) => name === 'tasks.list.filter')).toMatchObject({ count: 4, ok: 2, error: 1, cancelled: 1, errors: [{ type: 'network', count: 1 }], averageMs: 830, p95Ms: 5000, prometheus: null })
    expect(diagnostics.transport).toMatchObject({ batches: 2, dropped: 2, failed: 1, averageSendMs: 45 })
  })

  it('falha do banco devolve os contadores para a próxima gravação', async () => {
    await send(batch())
    const write = vi.spyOn(models.TelemetryRollup, 'bulkWrite').mockRejectedValueOnce(new Error('sem banco'))
    await expect(flushTelemetry()).rejects.toThrow('sem banco')
    write.mockRestore()
    await flushTelemetry()
    expect(memory('TelemetryRollup').docs.find((doc) => doc.kind === 'operation')).toMatchObject({ count: 1 })
  })

  it('falha parcial repete só o que não entrou', async () => {
    await send(batch([signal(), signal({ outcome: 'cancelled' })]))
    vi.spyOn(models.TelemetryRollup, 'bulkWrite').mockRejectedValueOnce(Object.assign(new Error('parcial'), { writeErrors: [{ index: 1 }] }))
    await expect(flushTelemetry()).rejects.toThrow('parcial')
    const { rollups, transport } = telemetry.drain()
    expect(rollups).toHaveLength(1)
    expect(transport).toEqual([])
  })

  it('o ciclo do servidor não lança quando o banco falha e roda sem requisição', async () => {
    telemetry.start('tasks.list.read').ok()
    vi.spyOn(models.TelemetryRollup, 'bulkWrite').mockRejectedValueOnce(new Error('sem banco'))
    await expect(runTelemetryCycle()).resolves.toBeUndefined()
    await runTelemetryCycle()
    expect(memory('TelemetryRollup').docs).toEqual([expect.objectContaining({ operation: 'tasks.list.read', count: 1 })])
  })

  it('registra a versão com o commit da imagem e as operações do catálogo; prévia expira antes', async () => {
    vi.stubEnv('APP_VERSION', '1.2.3')
    vi.stubEnv('APP_BUILD_ID', '1.2.3-abc')
    vi.stubEnv('OPEX_IMAGE', `opex:${'a'.repeat(40)}`)
    const now = new Date('2026-12-24T12:00:00Z')
    await registerTelemetryRelease(now)
    expect(memory('TelemetryRelease').docs[0]).toMatchObject({ _id: 'development|1.2.3-abc', version: '1.2.3', commit: 'a'.repeat(40), startedAt: now, expiresAt: new Date('2027-01-23T12:00:00Z') })
    expect(memory('TelemetryCatalog').docs.map(({ operation }) => operation)).toEqual(['tasks.list.open', 'tasks.list.read', 'tasks.list.filter'])
  })
})

describe('GET /api/telemetry/diagnostics', () => {
  const get = (query = '') => GET_DIAGNOSTICS(new NextRequest(`http://opex.local/api/telemetry/diagnostics${query}`), { params: Promise.resolve({}) })

  it('recusa ambiente desconhecido e quem não é o dono', async () => {
    expect((await get('?environment=outro')).status).toBe(400)
    mocks.session = null
    expect((await get()).status).toBe(401)
  })
})

describe('descoberta e cobertura', () => {
  const target = (project: string, up: boolean) => ({ project, environment: 'production', up, lastScrapeAt: '2026-12-24T12:00:00.000Z' })

  beforeEach(() => {
    production()
    mocks.prometheus.targets.mockResolvedValue([target('opex', true), target('zaturno', false)])
    mocks.prometheus.collectionEnabled.mockImplementation(async (project: string) => (project === 'opex' ? true : null))
    mocks.prometheus.operations.mockResolvedValue([{ operation: 'tasks.list.filter', outcome: 'ok', count: 3.4 }])
    mocks.umami.websites.mockResolvedValue([{ id: 's1', name: 'Opex', domain: 'opex.nandoburgos.dev' }, { id: 's2', name: 'Zaturno', domain: 'zaturno.com.br' }])
    mocks.umami.pageviews.mockImplementation(async (id: string) => (id === 's1' ? 7 : 0))
    mocks.umami.events.mockImplementation(async (id: string) => (id === 's1' ? [{ name: 'task_filter_apply', count: 2 }] : []))
  })

  it('separa cadastro, instrumentação, coleta e versão de cada projeto', async () => {
    mocks.environments = [{ slug: 'zaturno', deployedVersion: '4.5.6', deployedCommit: 'b'.repeat(40) }]
    await discoverTelemetry()
    const { projects, sources } = await getTelemetryCoverage()
    expect(sources.map(({ state }) => state)).toEqual(['receiving', 'receiving'])
    expect(projects).toHaveLength(8)
    expect(projects.find(({ id }) => id === 'opex')).toMatchObject({ prometheus: { up: true, sdk: true, enabled: true }, umami: { pageviews: 7, events: 2 } })
    expect(projects.find(({ id }) => id === 'zaturno')).toMatchObject({ prometheus: { up: false, sdk: false }, umami: { pageviews: 0, events: 0 }, version: '4.5.6' })
    expect(projects.find(({ id }) => id === 'fomia')).toMatchObject({ prometheus: null, umami: null })

    const { operations, sources: states } = await getTelemetryDiagnostics()
    expect(states.map(({ state }) => state)).toEqual(['unused', 'receiving', 'receiving'])
    expect(operations.find(({ name }) => name === 'tasks.list.filter')).toMatchObject({ prometheus: 3, umami: { event: 'task_filter_apply', count: 2 } })
  })

  it('acesso negado guarda o motivo e mantém a última leitura', async () => {
    await discoverTelemetry()
    mocks.umami.websites.mockRejectedValue(new TelemetrySourceError('denied', 'O Umami recusou a chave de API'))
    mocks.prometheus.targets.mockRejectedValue(new TelemetrySourceError('transport', 'O Prometheus não respondeu'))
    await discoverTelemetry()
    const { projects, sources } = await getTelemetryCoverage()
    expect(sources).toEqual([
      expect.objectContaining({ id: 'prometheus', state: 'transport', message: 'O Prometheus não respondeu' }),
      expect.objectContaining({ id: 'umami', state: 'denied', message: 'O Umami recusou a chave de API' }),
    ])
    expect(projects.find(({ id }) => id === 'opex')).toMatchObject({ prometheus: { up: true }, umami: { pageviews: 7 } })
    expect((await getTelemetryDiagnostics()).sources.map(({ state }) => state)).toEqual(['unused', 'transport', 'denied'])
  })

  it('coleta desligada em produção não vira falha das fontes', async () => {
    mocks.values = { productionEnabled: false }
    await discoverTelemetry()
    expect((await getTelemetryDiagnostics()).sources.map(({ state }) => state)).toEqual(['off', 'off', 'off'])
  })
})
