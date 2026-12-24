import type { IncomingMessage, ServerResponse } from 'node:http'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DomainError, withRoute } from '@/lib/api/route'
import { flushEvidence } from '@/lib/telemetry/evidence'
import { serveMetrics } from '@/lib/telemetry/metrics-server'
import { telemetry } from '@/lib/telemetry/server'

const mocks = vi.hoisted(() => ({ logApiError: vi.fn(), logApiOccurrence: vi.fn(), insertMany: vi.fn(async (_items: Record<string, unknown>[]) => []) }))
vi.mock('@/lib/logger', () => ({ logApiError: mocks.logApiError, logApiOccurrence: mocks.logApiOccurrence, logger: { error: vi.fn() }, loggerFor: () => ({ warn: vi.fn() }) }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(async () => undefined) }))
vi.mock('@/lib/db/models/Observability', () => ({ ObservabilityEvidence: { insertMany: mocks.insertMany, countDocuments: async () => 0 } }))

function scrape(remoteAddress?: string, url = '/metrics', method = 'GET') {
  const req = { socket: { remoteAddress }, url, method, headers: { 'x-forwarded-for': '192.168.176.10', 'x-real-ip': '192.168.176.10' } }
  const res = { writeHead: vi.fn().mockReturnThis(), end: vi.fn() }
  serveMetrics(req as unknown as IncomingMessage, res as unknown as ServerResponse)
  return { status: res.writeHead.mock.calls[0][0], headers: res.writeHead.mock.calls[0][1], body: res.end.mock.calls[0][0] }
}

describe('Prometheus privado', () => {
  beforeEach(() => telemetry.configure({ enabled: true, sampleRate: 1 }))
  afterEach(() => vi.restoreAllMocks())

  it.each(['127.0.0.1', '192.168.176.11', '::ffff:192.168.176.100', undefined])('recusa socket %s mesmo com headers do coletor', (ip) => {
    expect(scrape(ip)).toMatchObject({ status: 403, body: undefined })
  })

  it('limita caminho e método e aceita IPv4 mapeado', () => {
    const ip = '::ffff:192.168.176.10'
    expect(scrape(ip, '/metrics?token=privado').status).toBe(404)
    expect(scrape(ip, '/metrics', 'POST').status).toBe(405)
    const { status, body, headers } = scrape(ip)
    expect(status).toBe(200)
    expect(headers['Content-Type']).toContain('text/plain; version=0.0.4')
    expect(body).toMatch(/process_resident_memory_bytes [1-9]\d+/)
    expect(body).toMatch(/process_cpu_seconds_total \d+/)
    expect(body.endsWith('\n')).toBe(true)
  })

  it('conta respostas reais de withRoute, erros de domínio e exceções com duração cumulativa e rótulos fechados', async () => {
    const route = withRoute(async ({ req }) => {
      if (req.method === 'DELETE') throw new Error('privado')
      if (req.method === 'PATCH') throw new DomainError(409, 'privado')
      return new Response(null, { status: 201 })
    })
    const run = (method: string, path: string) => route(new NextRequest(`https://example.org/api/${path}?token=privado`, { method }), { params: Promise.resolve({}) })
    vi.spyOn(performance, 'now').mockReturnValueOnce(100).mockReturnValueOnce(300)
    expect((await run('POST', 'tasks/privado/move')).status).toBe(201)
    expect((await run('PATCH', 'tasks/privado')).status).toBe(409)
    expect((await run('DELETE', 'privado')).status).toBe(500)
    await run('POST', 'agentic/workbenches/privado/actions/implement')
    await run('POST', 'agentic/workbenches/privado/actions/privado')
    const { body } = scrape('192.168.176.10')
    expect(body).toContain('opex_api_requests_total{operation="task_move",result="ok"} 1')
    expect(body).toContain('opex_api_requests_total{operation="tasks",result="client_error"} 1')
    expect(body).toContain('opex_api_requests_total{operation="other",result="server_error"} 1')
    expect(body).toContain('opex_api_request_duration_seconds_bucket{operation="task_move",le="0.1"} 0')
    expect(body).toContain('opex_api_request_duration_seconds_bucket{operation="task_move",le="0.25"} 1')
    expect(body).toContain('opex_api_request_duration_seconds_sum{operation="task_move"} 0.2')
    expect(body).toContain('opex_api_request_duration_seconds_count{operation="workbench_implement"} 1')
    expect(body).toContain('opex_api_request_duration_seconds_bucket{operation="workbenches",le="+Inf"} 1')
    expect(body).not.toContain('privado')
  })

  it('falha e lentidão viram ocorrências com a referência do log, sem dados do pedido; o painel não se mede', async () => {
    await flushEvidence()
    for (const mock of Object.values(mocks)) mock.mockClear()
    const route = withRoute(async ({ req }) => {
      if (req.method === 'DELETE') throw new Error('privado')
      if (req.method === 'PATCH') throw new DomainError(409, 'privado')
      return new Response(null, { status: 200 })
    })
    const run = (method: string, path: string, durationMs: number) => {
      vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValueOnce(durationMs)
      return route(new NextRequest(`https://example.org/api/${path}?token=privado`, { method }), { params: Promise.resolve({}) })
    }
    await run('GET', 'tasks/privado', 2_499)
    await run('GET', 'tasks/privado', 2_500)
    await run('PATCH', 'tasks/privado', 10)
    await run('DELETE', 'tasks/privado', 10)
    vi.restoreAllMocks()
    const requests = () => scrape('192.168.176.10').body.split('\n').filter((line: string) => line.startsWith('opex_api_'))
    const before = requests()
    await route(new NextRequest('https://example.org/api/observability/read', { method: 'DELETE' }), { params: Promise.resolve({}) })
    await flushEvidence()
    const items = mocks.insertMany.mock.calls.flatMap(([saved]) => saved)
    // As falhas vêm antes dos pedidos recusados.
    expect(items.map(({ kind, errorType, status, operation }) => [kind, errorType, status, operation])).toEqual([['slow', null, 200, 'api.tasks'], ['error', 'server', 500, 'api.tasks'], ['error', 'client', 409, 'api.tasks']])
    expect(JSON.stringify(items)).not.toContain('privado')
    expect(mocks.logApiOccurrence).toHaveBeenCalledWith(expect.objectContaining({ ref: items[0]!.ref, status: 200, durationMs: 2_500 }))
    expect(mocks.logApiError).toHaveBeenCalledWith(expect.objectContaining({ ref: items[1]!.ref }))
    expect(items[2]!.ref).toBeNull()
    // Nem com nome próprio, nem dentro de `other`.
    expect(requests()).toEqual(before)
  })

  it('com a coleta desligada, informa só que está desligada e não conta as chamadas', async () => {
    telemetry.configure({ enabled: false })
    const route = withRoute(async () => new Response(null, { status: 200 }))
    await route(new NextRequest('https://example.org/api/agentic/workbenches/refine', { method: 'POST' }), { params: Promise.resolve({}) })
    const { status, body } = scrape('192.168.176.10')
    expect(status).toBe(200)
    expect(body.split('\n').filter((line: string) => line && !line.startsWith('#'))).toEqual(['telemetry_collection_enabled 0'])
    telemetry.configure({ enabled: true })
    expect(scrape('192.168.176.10').body).not.toContain('workbench_refine')
  })
})
