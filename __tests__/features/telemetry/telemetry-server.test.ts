import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryModel } from '../../helpers/memory-model'

/** Coleta no servidor do Opex: configuração, recepção dos lotes, gravação dos resumos, diagnóstico e cobertura. */

const mocks = vi.hoisted(() => ({
  models: {} as Record<string, unknown>,
  values: null as Record<string, unknown> | null,
  session: null as unknown,
  expired: null as unknown,
  publish: vi.fn(async () => undefined),
  prometheus: { targets: vi.fn(), collectionEnabled: vi.fn(), operations: vi.fn(), operationsByReleaseAge: vi.fn() },
  umami: { websites: vi.fn(), pageviews: vi.fn(), events: vi.fn(), eventsByTag: vi.fn() },
  environments: [] as unknown[],
}))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(async () => undefined) }))
vi.mock('@/lib/db/models/Telemetry', async () => {
  const { memoryModel: create } = await import('../../helpers/memory-model')
  Object.assign(mocks.models, { TelemetryRollup: create(), TelemetryFlush: create(), TelemetryLoss: create(), TelemetryRelease: create(), TelemetryCatalog: create(), TelemetryProject: create(), TelemetrySource: create() })
  return mocks.models
})
vi.mock('@/lib/db/models/Observability', async () => {
  const { memoryModel: create } = await import('../../helpers/memory-model')
  const { seededProjects } = await import('../../helpers/observability')
  const ObservabilityProject = create()
  ObservabilityProject.docs.push(...seededProjects())
  return { ObservabilityProject }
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
  expiredSessionFromRequest: async () => mocks.expired,
  requireAdminSession: async () => {
    const { DomainError } = await import('@/lib/api/route')
    if ((mocks.session as { kind?: string } | null)?.kind !== 'admin') throw new DomainError(401, 'Sem acesso')
  },
}))
vi.mock('@/lib/logger', () => ({ logApiError: vi.fn(), logger: { error: vi.fn(), warn: vi.fn() }, loggerFor: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) }))

import { TelemetrySourceError } from '@nandobfer/integracoes/telemetria/integration/server'
import { POST } from '@/app/api/telemetry/route'
import { GET as GET_CONFIG } from '@/app/api/telemetry/config/route'
import { GET as GET_COVERAGE } from '@/app/api/telemetry/coverage/route'
import { GET as GET_DIAGNOSTICS } from '@/app/api/telemetry/diagnostics/route'
import * as observability from '@/lib/db/models/Observability'
import * as models from '@/lib/db/models/Telemetry'
import { telemetry } from '@/lib/telemetry/server'
import { getTelemetryCoverage } from '@/features/telemetry/server/coverage'
import { getTelemetryDiagnostics } from '@/features/telemetry/server/diagnostics'
import { discoverTelemetry } from '@/features/telemetry/server/discovery'
import { releaseRanges } from '@/features/telemetry/server/release-ranges'
import { syncTelemetrySettings } from '@/features/telemetry/server/settings'
import { forgetFlushes } from '@/features/telemetry/server/flushes'
import { flushTelemetry, registerTelemetryRelease, releaseAge } from '@/features/telemetry/server/store'
import { runTelemetryCycle } from '@/features/telemetry/server/boot'

type Memory = ReturnType<typeof memoryModel>
const memory = (name: keyof typeof models) => models[name] as unknown as Memory
const ObservabilityProject = observability.ObservabilityProject as unknown as Memory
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
  forgetFlushes()
  for (const name of Object.keys(models) as (keyof typeof models)[]) memory(name).docs.length = 0
  telemetry.drain()
  telemetry.configure({ enabled: true, sampleRate: 1 })
  mocks.values = { developmentEnabled: true }
  // Uma sessão por teste: o limite de envios é por sessão.
  mocks.session = { ...admin, iat: ++seq }
  mocks.expired = null
  mocks.environments = []
  mocks.prometheus.operationsByReleaseAge.mockResolvedValue([])
  mocks.umami.eventsByTag.mockResolvedValue([])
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
    expect(diagnostics.sources.map(({ id, state }) => [id, state])).toEqual([['browser', 'partial'], ['server', 'unused'], ['prometheus', 'not_applicable'], ['umami', 'not_applicable']])
    expect(diagnostics.operations.find(({ name }) => name === 'tasks.list.filter')).toMatchObject({ count: 4, ok: 2, error: 1, cancelled: 1, errors: [{ type: 'network', count: 1 }], averageMs: 830, p95Ms: 5000, prometheus: null })
    expect(diagnostics.transport).toMatchObject({ batches: 2, dropped: 2, failed: 1, averageSendMs: 45 })
  })

  it('separa por versão as operações, os erros e os tempos quando há deploy no meio do período', async () => {
    const at = (hour: number) => new Date(Date.now() - hour * 3_600_000)
    for (const [buildId, version, hour] of [['antigo', '1.0.0', 5], ['novo', '2.0.0', 1]] as const) await models.TelemetryRelease.updateOne({ _id: `development|${buildId}` }, { $set: { version, buildId, commit: null, startedAt: at(hour) } }, { upsert: true })
    await send(batch([signal({ durationMs: 100 }), signal({ durationMs: 100 })], { release: { version: '1.0.0', buildId: 'antigo' } }))
    await send(batch([signal({ outcome: 'error', errorType: 'server', durationMs: 900 })], { release: { version: '2.0.0', buildId: 'novo' } }))
    await flushTelemetry()
    const { releases, operations } = await getTelemetryDiagnostics()
    expect(operations.find(({ name }) => name === 'tasks.list.filter')).toMatchObject({ count: 3, error: 1 })
    expect(releases.map(({ version, count }) => [version, count])).toEqual([['2.0.0', 1], ['1.0.0', 2]])
    expect(releases[0]!.operations).toEqual([expect.objectContaining({ name: 'tasks.list.filter', ok: 0, error: 1, errors: [{ type: 'server', count: 1 }], averageMs: 900 })])
    expect(releases[1]!.operations).toEqual([expect.objectContaining({ name: 'tasks.list.filter', ok: 2, error: 0, errors: [], averageMs: 100 })])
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

  it('o corte confirmado só avança quando todos os contadores entraram', async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 14, minute))
    const saved = () => memory('TelemetryFlush').docs.map(({ _id, savedUntil }) => [_id, savedUntil])
    // Sem nada na memória, não há medição por gravar.
    await flushTelemetry(at(15))
    expect(saved()).toEqual([['development', at(15)]])
    expect(mocks.publish).not.toHaveBeenCalled()
    await send(batch([signal(), signal({ outcome: 'cancelled' })]))
    const write = vi.spyOn(models.TelemetryRollup, 'bulkWrite')
    write.mockRejectedValueOnce(new Error('sem banco'))
    await expect(flushTelemetry(at(18))).rejects.toThrow('sem banco')
    write.mockRejectedValueOnce(Object.assign(new Error('parcial'), { writeErrors: [{ index: 1 }] }))
    await expect(flushTelemetry(at(19))).rejects.toThrow('parcial')
    expect(saved()).toEqual([['development', at(15)]])
    write.mockRestore()
    await flushTelemetry(at(20))
    expect(saved()).toEqual([['development', at(20)]])
  })

  it('um processo novo registra como perda o trecho desde o último corte, antes de avançar', async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 14, minute))
    const losses = () => memory('TelemetryLoss').docs.map(({ _id, from, to }) => [_id, from, to])
    // Sem gravação anterior, não há trecho a proteger.
    await flushTelemetry(at(10), at(9))
    await flushTelemetry(at(15), at(9))
    expect(losses()).toEqual([])
    forgetFlushes()
    const mark = vi.spyOn(models.TelemetryLoss, 'updateOne').mockRejectedValueOnce(new Error('sem banco'))
    await expect(flushTelemetry(at(20), at(19))).rejects.toThrow('sem banco')
    // Sem o registro da perda, o corte não avança.
    expect(memory('TelemetryFlush').docs[0]).toMatchObject({ savedUntil: at(15) })
    mark.mockRestore()
    await flushTelemetry(at(21), at(19))
    await flushTelemetry(at(22), at(19))
    expect(losses()).toEqual([[`development|${at(15).toISOString()}`, at(15), at(19)]])
    expect(memory('TelemetryFlush').docs[0]).toMatchObject({ savedUntil: at(22) })
  })

  it('se só o corte falhar, os contadores já gravados não voltam para a memória', async () => {
    await send(batch())
    vi.spyOn(models.TelemetryFlush, 'updateOne').mockRejectedValueOnce(new Error('sem banco'))
    await expect(flushTelemetry()).rejects.toThrow('sem banco')
    expect(telemetry.drain().rollups).toEqual([])
    expect(memory('TelemetryRollup').docs.find((doc) => doc.kind === 'operation')).toMatchObject({ count: 1 })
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
    expect(memory('TelemetryRelease').docs[0]).toMatchObject({ _id: 'development|1.2.3-abc', version: '1.2.3', commit: 'a'.repeat(40), startedAt: now, starts: [now], expiresAt: new Date('2027-01-23T12:00:00Z') })
    expect(memory('TelemetryCatalog').docs.map(({ operation }) => operation)).toEqual(['tasks.list.open', 'tasks.list.read', 'tasks.list.filter', ...['projects', 'overview', 'series', 'operations', 'compare', 'evidence', 'associations'].map((query) => `observability.${query}.read`), 'observability.project.save', 'observability.project.check', 'observability.detail.open', 'epics.health.open', 'epics.health.read', 'prognostic.findings.open', 'prognostic.proposal.convert', 'prognostic.monitor.check', 'prognostic.cycle.compare'])
  })
})

describe('situação do navegador e do servidor', () => {
  const states = async () => Object.fromEntries((await getTelemetryDiagnostics()).sources.map((source) => [source.id, source]))

  it('medição do servidor não faz o navegador parecer funcionando', async () => {
    telemetry.start('tasks.list.read').ok()
    await flushTelemetry()
    expect(await states()).toMatchObject({ server: { state: 'receiving' }, browser: { state: 'unused', lastAt: null } })
  })

  it('lotes que chegam não escondem as perdas nem o motivo das recusas', async () => {
    await send(batch([signal()], { loss: { dropped: 0, failed: 4, refused: 3, sends: 1, sendMs: 10 } }))
    await send(batch([signal({ operation: 'tasks.privado' })]))
    await send(batch(), { origin: 'https://outro.example' })
    await flushTelemetry()
    const { browser } = await states()
    expect(browser).toMatchObject({ state: 'partial', message: 'Medições perdidas por falha de envio: 4; medições recusadas: 3; lotes recusados: 2 (Outra origem: 1, Fora do contrato: 1).' })
    expect((await getTelemetryDiagnostics()).transport).toMatchObject({ failed: 4, refused: 3, rejected: 2, rejectedBy: [{ reason: 'origin', count: 1 }, { reason: 'schema', count: 1 }] })
  })

  it.each([
    ['sessão do dono expirada', 'denied', () => ((mocks.session = null), (mocks.expired = { ...admin, iat: ++seq }), send(batch()))],
    ['só outra origem', 'denied', () => send(batch(), { origin: 'https://outro.example' })],
    ['lote fora do contrato', 'transport', () => send('{')],
  ])('sem medição recebida, %s vira %s', async (_name, state, refuse) => {
    await refuse()
    await flushTelemetry()
    expect((await states()).browser).toMatchObject({ state })
  })
})

describe('pedido sem sessão', () => {
  it.each([
    ['anônimo, com a origem do app', null, {}],
    ['sessão do portal vencida', { kind: 'client', iat: 1 }, {}],
    ['sessão do dono vencida, de outra origem', admin, { origin: 'https://robo.example' }],
  ])('%s: recebe 401 e não altera o diagnóstico', async (_name, expired, headers) => {
    mocks.session = null
    mocks.expired = expired
    expect((await send(batch(), headers as Record<string, string>)).status).toBe(401)
    expect(telemetry.drain()).toEqual({ rollups: [], transport: [] })
  })
})

describe('intervalos das versões', () => {
  const release = (buildId: string, ...starts: number[]) => ({ buildId, startedAt: new Date(starts[0]!), starts: starts.map((at) => new Date(at)) })

  it('o início seguinte encerra o intervalo; reinício continua e voltar à versão anterior abre outro', () => {
    expect(releaseRanges([release('a', 10, 50, 90), release('b', 70)], 30, 100)).toEqual([
      { buildId: 'a', startAt: 30, endAt: 70, builds: ['a'] },
      { buildId: 'b', startAt: 70, endAt: 90, builds: ['b', 'a'] },
      { buildId: 'a', startAt: 90, endAt: 100, builds: ['a', 'b'] },
    ])
  })

  it('a idade da aba segue o histórico do processo no ar, até o limite da label', async () => {
    vi.stubEnv('APP_BUILD_ID', 'v8')
    const starts = (at: number) => ({ startedAt: new Date(at), starts: [new Date(at)] })
    expect(await releaseAge({ version: null, buildId: 'v7' })).toBeNull()
    for (let index = 1; index <= 9; index++) await models.TelemetryRelease.updateOne({ _id: `development|v${index}` }, { $set: { environment: 'development', buildId: `v${index}`, ...starts(index * 1000) } }, { upsert: true })
    const age = (buildId: string | null) => releaseAge({ version: null, buildId })
    expect(await Promise.all(['v8', 'v7', 'v3', 'v2', 'v9', 'outro', null].map(age))).toEqual([0, 1, 5, null, null, null, null])
  })
})

describe('GET /api/telemetry/coverage', () => {
  it('responde ao dono com os projetos e recusa os demais', async () => {
    const get = () => GET_COVERAGE(new NextRequest('http://opex.local/api/telemetry/coverage'), { params: Promise.resolve({}) })
    const response = await get()
    expect(response.status).toBe(200)
    expect((await response.json()).data.projects).toHaveLength(8)
    mocks.session = null
    expect((await get()).status).toBe(401)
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
    mocks.prometheus.collectionEnabled.mockImplementation(async ({ project }: { project: string }) => (project === 'opex' ? true : null))
    mocks.prometheus.operations.mockResolvedValue([{ operation: 'tasks.list.filter', outcome: 'ok', count: 3.4 }])
    mocks.umami.websites.mockResolvedValue([{ id: 's1', name: 'Opex', domain: 'opex.nandoburgos.dev' }, { id: 's2', name: 'Zaturno', domain: 'zaturno.com.br' }])
    mocks.umami.pageviews.mockImplementation(async (id: string) => (id === 's1' ? 7 : 0))
    mocks.umami.events.mockImplementation(async (id: string) => (id === 's1' ? [{ name: 'task_filter_apply', count: 2 }] : []))
  })

  it('separa cadastro, instrumentação, coleta e versão de cada projeto', async () => {
    ObservabilityProject.docs.find(({ _id }) => _id === 'zaturno')!.environmentId = 'env1'
    mocks.environments = [{ _id: 'env1', deployedVersion: '4.5.6', deployedCommit: 'b'.repeat(40) }]
    await discoverTelemetry()
    const { projects, sources } = await getTelemetryCoverage()
    expect(sources.map(({ state }) => state)).toEqual(['receiving', 'receiving'])
    expect(projects).toHaveLength(8)
    expect(projects.find(({ id }) => id === 'opex')).toMatchObject({ prometheus: { up: true, sdk: true, enabled: true }, umami: { pageviews: 7, events: 2 } })
    expect(projects.find(({ id }) => id === 'zaturno')).toMatchObject({ prometheus: { up: false, sdk: false }, umami: { pageviews: 0, events: 0 }, version: '4.5.6' })
    expect(projects.find(({ id }) => id === 'fomia')).toMatchObject({ prometheus: null, umami: null })

    const { operations, sources: states } = await getTelemetryDiagnostics()
    expect(states.map(({ state }) => state)).toEqual(['unused', 'unused', 'receiving', 'receiving'])
    expect(operations.find(({ name }) => name === 'tasks.list.filter')).toMatchObject({ prometheus: { count: 3, errors: 0 }, umami: { event: 'task_filter_apply', count: 2 } })
  })

  it('consulta só a produção e divide o período pelos deploys', async () => {
    const now = new Date('2026-12-24T12:00:00Z')
    const deploy = new Date('2026-12-24T09:00:00Z')
    for (const [buildId, at] of [['antigo', new Date('2026-12-20T00:00:00Z')], ['novo', deploy]] as const) await models.TelemetryRelease.updateOne({ _id: `production|${buildId}` }, { $set: { environment: 'production', version: buildId, buildId, commit: null, startedAt: at, starts: [at] } }, { upsert: true })
    mocks.prometheus.targets.mockResolvedValue([{ ...target('opex', false), environment: 'test' }, target('opex', true)])
    mocks.prometheus.operations.mockImplementation(async (_scope: object, { startAt }: { startAt: number }) => (startAt === deploy.getTime() ? [{ operation: 'tasks.list.read', outcome: 'error', count: 2 }] : [{ operation: 'tasks.list.read', outcome: 'ok', count: 5 }]))
    await discoverTelemetry(now)
    const scope = { project: 'opex', environment: 'production' }
    const from = now.getTime() - 24 * 3_600_000
    expect(mocks.prometheus.collectionEnabled.mock.calls).toEqual([[scope]])
    expect(mocks.prometheus.operations.mock.calls).toEqual([
      [scope, { startAt: from, endAt: now.getTime() }],
      [scope, { startAt: from, endAt: deploy.getTime() }],
      [scope, { startAt: deploy.getTime(), endAt: now.getTime() }],
    ])
    const { releases } = await getTelemetryDiagnostics('production', now)
    expect(releases.map(({ version, operations }) => [version, operations.map(({ prometheus }) => prometheus)])).toEqual([['novo', [{ count: 2, errors: 2 }]], ['antigo', [{ count: 5, errors: 0 }]]])
  })

  it('aba da versão anterior: a idade e a tag levam a contagem externa à versão dela; o que não se comprova não vira zero', async () => {
    const now = new Date()
    const at = (hour: number) => new Date(now.getTime() - hour * 3_600_000)
    for (const [buildId, hour] of [['antigo', 5], ['novo', 1]] as const) await models.TelemetryRelease.updateOne({ _id: `production|${buildId}` }, { $set: { environment: 'production', version: buildId, buildId, commit: null, startedAt: at(hour), starts: [at(hour)] } }, { upsert: true })
    await send(batch([signal()], { release: { version: 'antigo', buildId: 'antigo' } }))
    await send(batch([signal()], { release: { version: 'fora', buildId: 'fora' } }))
    await flushTelemetry()
    const row = (age: number | null, count: number) => ({ operation: 'tasks.list.filter', outcome: 'ok', age, count })
    mocks.prometheus.operationsByReleaseAge.mockImplementation(async (_scope: object, { startAt }: { startAt: number }) => (startAt === at(5).getTime() ? [row(0, 4)] : [row(0, 2), row(1, 3), row(null, 1)]))
    mocks.umami.eventsByTag.mockImplementation(async (_site: string, tag: string) => (tag === 'antigo' ? [{ name: 'task_filter_apply', count: 6 }] : []))
    await discoverTelemetry(now)
    expect(mocks.umami.eventsByTag.mock.calls).toEqual(['novo', 'antigo'].map((tag) => ['s1', tag, now.getTime() - 24 * 3_600_000, now.getTime()]))
    const { releases, operations } = await getTelemetryDiagnostics('production', now)
    const umami = (count: number | null) => ({ event: 'task_filter_apply', count })
    expect(releases.map(({ buildId, operations: [own] }) => [buildId, own!.count, own!.prometheus?.count ?? null, own!.umami])).toEqual([['novo', 0, 2, umami(0)], ['antigo', 1, 7, umami(6)], [null, 1, 1, umami(null)]])
    expect(operations.find(({ name }) => name === 'tasks.list.filter')).toMatchObject({ count: 2, prometheus: { count: 3 }, umami: { count: 2 } })
  })

  it.each([
    ['série em zero nos dois intervalos', [0, 0], { count: 0, errors: 0 }],
    ['zero antes do deploy e sem série depois', [0, null], null],
    ['sem série em nenhum', [null, null], null],
    ['aumento medido antes do deploy e sem série depois', [4, null], { count: 4, errors: 0 }],
  ])('versão anterior no Prometheus: %s', async (_name, counts, expected) => {
    const now = new Date()
    const at = (hour: number) => new Date(now.getTime() - hour * 3_600_000)
    for (const [buildId, hour] of [['antigo', 5], ['novo', 1]] as const) await models.TelemetryRelease.updateOne({ _id: `production|${buildId}` }, { $set: { environment: 'production', version: buildId, buildId, commit: null, startedAt: at(hour), starts: [at(hour)] } }, { upsert: true })
    await send(batch([signal()], { release: { version: 'antigo', buildId: 'antigo' } }))
    await flushTelemetry()
    mocks.prometheus.operationsByReleaseAge.mockImplementation(async (_scope: object, { startAt }: { startAt: number }) => {
      const age = startAt === at(5).getTime() ? 0 : 1
      const count = counts[age]
      return count === null ? [] : [{ operation: 'tasks.list.filter', outcome: 'ok', age, count }]
    })
    await discoverTelemetry(now)
    const { releases } = await getTelemetryDiagnostics('production', now)
    expect(releases.find(({ buildId }) => buildId === 'antigo')!.operations[0]).toMatchObject({ count: 1, prometheus: expected })
  })

  describe('versões consultadas no Umami', () => {
    const now = new Date()
    const rollup = (buildId: string | null, secondsAgo: number, change: object = {}) => ({ kind: 'operation', environment: 'production', side: 'browser', operation: 'tasks.list.filter', outcome: 'ok', buildId, hour: now, lastAt: new Date(now.getTime() - secondsAgo * 1000), count: 1, estimated: 1, totalMs: 120, buckets: {}, ...change })
    const publish = async (buildId: string, hoursAgo: number) => {
      const at = new Date(now.getTime() - hoursAgo * 3_600_000)
      await models.TelemetryRelease.updateOne({ _id: `production|${buildId}` }, { $set: { environment: 'production', version: buildId, buildId, commit: null, startedAt: at, starts: [at] } }, { upsert: true })
    }
    const list = (length: number, name: string) => Array.from({ length }, (_, index) => `${name}${index}`)
    const consulted = async () => {
      await discoverTelemetry(now)
      return mocks.umami.eventsByTag.mock.calls.map(([, tag]) => tag)
    }

    it('abas antigas não tiram a vaga do build no ar nem dos publicados no período com evento a conferir', async () => {
      await publish('anterior', 5)
      await publish('sem-evento', 3)
      await publish('no-ar', 1)
      memory('TelemetryRollup').docs.push(rollup('anterior', 7200), rollup('no-ar', 3600), ...list(25, 'aba').map((buildId, index) => rollup(buildId, index)).reverse())
      expect(await consulted()).toEqual(['no-ar', 'anterior', ...list(18, 'aba')])
    })

    it('só ocupa vaga a aba antiga com evento a conferir', async () => {
      await publish('no-ar', 1)
      memory('TelemetryRollup').docs.push(
        ...list(20, 'abertura').map((buildId) => rollup(buildId, 0, { operation: 'tasks.list.open' })),
        rollup('interrompido', 0, { outcome: 'cancelled' }),
        rollup('falhou', 0, { outcome: 'error' }),
        rollup(null, 0),
        rollup('previa', 0, { environment: 'preview' }),
        rollup('vencido', 0, { hour: new Date(now.getTime() - 25 * 3_600_000) }),
        rollup('filtrou', 60),
      )
      expect(await consulted()).toEqual(['no-ar', 'filtrou'])
    })

    it('publicados sem evento não tiram a vaga da aba antiga com evento: a contagem aparece na versão dela', async () => {
      await publish('aba-antiga', 48)
      // d0 é o build no ar; os 20 estiveram no ar no período.
      for (const [index, buildId] of list(20, 'd').entries()) await publish(buildId, index + 1)
      memory('TelemetryRollup').docs.push(rollup('d0', 0), rollup('aba-antiga', 60))
      mocks.umami.eventsByTag.mockImplementation(async (_site: string, tag: string) => (tag === 'aba-antiga' ? [{ name: 'task_filter_apply', count: 1 }] : []))
      expect(await consulted()).toEqual(['d0', 'aba-antiga', ...list(19, 'd').slice(1)])
      const { releases } = await getTelemetryDiagnostics('production', now)
      expect(releases.find(({ buildId }) => buildId === 'aba-antiga')!.operations.find(({ name }) => name === 'tasks.list.filter')).toMatchObject({ count: 1, umami: { count: 1 } })
    })

    it('com mais publicações do que vagas, ficam o build no ar e os que têm evento a conferir', async () => {
      // d0 é o build no ar; d24, o mais antigo.
      for (const [index, buildId] of list(25, 'd').entries()) await publish(buildId, (index + 1) / 2)
      memory('TelemetryRollup').docs.push(rollup('d24', 60))
      expect(await consulted()).toEqual(['d0', 'd24', ...list(19, 'd').slice(1)])
    })
  })

  it('séries em zero não contam como recepção', async () => {
    mocks.prometheus.operations.mockResolvedValue([{ operation: 'tasks.list.filter', outcome: 'ok', count: 0 }])
    await discoverTelemetry()
    expect((await getTelemetryDiagnostics()).sources.find(({ id }) => id === 'prometheus')).toMatchObject({ state: 'unused' })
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
    expect((await getTelemetryDiagnostics()).sources.map(({ state }) => state)).toEqual(['unused', 'unused', 'transport', 'denied'])
  })

  it('coleta desligada em produção não vira falha das fontes', async () => {
    mocks.values = { productionEnabled: false }
    await discoverTelemetry()
    expect((await getTelemetryDiagnostics()).sources.map(({ state }) => state)).toEqual(['off', 'off', 'off', 'off'])
  })
})
