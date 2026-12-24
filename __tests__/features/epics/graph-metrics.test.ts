import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Medição do grafo: faixas, amostragem, validação do lote e contadores por hora. */

const mocks = vi.hoisted(() => ({ bulkWrite: vi.fn(), environments: [] as { healthUrl: string | null; deployedVersion?: string }[], preview: false }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn() }))
vi.mock('@/lib/db/models/EpicGraphMetric', () => ({ EpicGraphMetric: { bulkWrite: mocks.bulkWrite } }))
vi.mock('@/features/environments/server/models', () => ({ Environment: { find: () => ({ select: () => ({ lean: async () => mocks.environments }) }) } }))
vi.mock('@/lib/instance', () => ({ isPreviewInstance: () => mocks.preview }))
vi.mock('@/lib/logger', () => ({ logApiError: vi.fn() }))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/epics/graph-metrics/route'
import { durationBucket, edgeBand, GRAPH_METRICS_BATCH, nodeBand, shouldSample, type GraphMetric } from '@/features/epics/graph/metrics'

const metric = (change: Partial<GraphMetric> = {}): GraphMetric => ({ operation: 'epic_graph.load', outcome: 'ok', durationMs: 180.4, nodes: 24, edges: 58, ...change })
const post = (body: unknown) => POST(new NextRequest('http://opex.local/api/epics/graph-metrics', { method: 'POST', body: JSON.stringify(body), headers: { host: 'opex.local' } }), { params: Promise.resolve({}) })

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  mocks.environments = []
  mocks.preview = false
})

describe('faixas e amostragem', () => {
  it('agrupa nós, ligações e duração em faixas fixas', () => {
    expect([0, 25, 26, 50, 100, 101].map(nodeBand)).toEqual(['0-25', '0-25', '26-50', '26-50', '51-100', '101+'])
    expect([58, 201].map(edgeBand)).toEqual(['51-100', '201+'])
    expect([0, 180, 99_999].map(durationBucket)).toEqual(['le_16', 'le_250', 'le_inf'])
  })

  it('amostra a reorganização e nunca descarta falha', () => {
    expect(shouldSample(metric(), 0.99)).toBe(true)
    expect(shouldSample(metric({ operation: 'epic_graph.relayout' }), 0.9)).toBe(false)
    expect(shouldSample(metric({ operation: 'epic_graph.relayout' }), 0.1)).toBe(true)
    expect(shouldSample(metric({ operation: 'epic_graph.relayout', outcome: 'error' }), 0.99)).toBe(true)
  })
})

describe('POST /api/epics/graph-metrics', () => {
  it('soma nos contadores da hora com ambiente e versão do deploy', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    mocks.environments = [{ healthUrl: 'inválido' }, { healthUrl: 'http://opex.local/api/health', deployedVersion: '1.2.3' }]
    expect((await post({ metrics: [metric()] })).status).toBe(200)
    const { filter, update, upsert } = mocks.bulkWrite.mock.calls[0]![0][0].updateOne
    expect(upsert).toBe(true)
    expect(filter._id).toMatch(/:00:00\.000Z\|production\|1\.2\.3\|epic_graph\.load\|ok\|0-25\|51-100$/)
    expect(update.$setOnInsert).toMatchObject({ environment: 'production', version: '1.2.3', nodes: '0-25', edges: '51-100' })
    expect(update.$inc).toEqual({ count: 1, totalMs: 180, 'durations.le_250': 1 })
  })

  it('sem o ambiente cadastrado, a versão fica sem identificação', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    await post({ metrics: [metric()] })
    expect(mocks.bulkWrite.mock.calls[0]![0][0].updateOne.update.$setOnInsert.version).toBeNull()
  })

  it('a prévia é separada da produção', async () => {
    mocks.preview = true
    await post({ metrics: [metric()] })
    expect(mocks.bulkWrite.mock.calls[0]![0][0].updateOne.update.$setOnInsert.environment).toBe('preview')
  })

  it.each([
    ['campo a mais (ex.: id da tarefa)', { metrics: [{ ...metric(), taskId: 't1' }] }],
    ['operação desconhecida', { metrics: [{ ...metric(), operation: 'outra' }] }],
    ['lote vazio', { metrics: [] }],
    ['lote acima do limite', { metrics: Array.from({ length: GRAPH_METRICS_BATCH + 1 }, () => metric()) }],
  ])('recusa %s', async (_name, body) => {
    expect((await post(body)).status).toBe(400)
    expect(mocks.bulkWrite).not.toHaveBeenCalled()
  })
})
