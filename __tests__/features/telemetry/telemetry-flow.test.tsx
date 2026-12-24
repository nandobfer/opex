/** @vitest-environment happy-dom */

import { useState, type ReactNode } from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Um filtro de Tarefas do clique ao diagnóstico. Hook, SDK, rota, resumos, texto do Prometheus, rastreador do Umami e
 * leitores são os de produção; só a rede e o banco são simulados, e as duas fontes respondem com o que receberam.
 */

const mocks = vi.hoisted(() => ({ session: { kind: 'admin', iat: 1 } }))
vi.mock('next/navigation', () => ({ usePathname: () => '/tarefas' }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(async () => undefined) }))
vi.mock('@/lib/db/models/Telemetry', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { TelemetryRollup: memoryModel(), TelemetryRelease: memoryModel(), TelemetryCatalog: memoryModel(), TelemetryProject: memoryModel(), TelemetrySource: memoryModel() }
})
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: async () => ({ prometheusUrl: 'http://prometheus:9090', umamiUrl: 'http://umami.local', umamiApiKey: 'chave' }) }))
vi.mock('@nandobfer/integracoes/server', () => ({ persistence: async () => ({ configs: { list: async () => [] } }) }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: vi.fn(async () => undefined) }))
vi.mock('@/features/auth/server/context', () => ({ sessionFromRequest: async () => mocks.session }))
vi.mock('@/lib/logger', () => ({ logApiError: vi.fn(), loggerFor: () => ({ warn: vi.fn() }) }))

import { createTelemetryClient } from '@nandobfer/integracoes/telemetria/browser'
import { TelemetryProvider } from '@nandobfer/integracoes/telemetria/react'
import { POST } from '@/app/api/telemetry/route'
import { AdminAnalytics } from '@/features/layout/components/AdminAnalytics'
import { DEFAULT_TASK_FILTERS } from '@/features/tasks/filters'
import { useTaskListTelemetry } from '@/features/tasks/hooks/useTaskListTelemetry'
import { TELEMETRY_CATALOG } from '@/features/telemetry/catalog'
import { getTelemetryDiagnostics } from '@/features/telemetry/server/diagnostics'
import { discoverTelemetry } from '@/features/telemetry/server/discovery'
import { flushTelemetry, registerTelemetryRelease } from '@/features/telemetry/server/store'
import { telemetry } from '@/lib/telemetry/server'

const origin = 'https://opex.nandoburgos.dev'
const site = '010e7d53-b0ec-4af7-b3f9-ade19b997385'
const tracked: { name?: string }[] = []
const sent: string[] = []

/** Séries que a coleta lê em `/metrics`, com as etiquetas do alvo. O segundo alvo é um teste do mesmo projeto. */
function scrape() {
  const own = [...telemetry.render().matchAll(/^(\w+)(?:\{(.*)\})? (\S+)$/gm)].map(([, name, labels = '', value]) => ({ name: name!, labels: Object.fromEntries([...labels.matchAll(/(\w+)="([^"]*)"/g)].map(([, key, text]) => [key!, text!])), value: Number(value) }))
  return [...own.map((series) => ({ ...series, environment: 'production' })), ...own.map((series) => ({ ...series, value: series.value + 100, environment: 'test' }))]
}

function prometheus(url: URL) {
  if (url.pathname === '/api/v1/targets') return { activeTargets: ['test', 'production'].map((environment) => ({ labels: { project: 'opex', environment, instance: environment }, health: 'up', lastScrape: new Date().toISOString() })) }
  const query = url.searchParams.get('query')!
  const name = /(telemetry_collection_enabled|app_operation_duration_seconds_count)\{/.exec(query)![1]
  const environment = /environment="(\w+)"/.exec(query)?.[1]
  const project = /project="(\w+)"/.exec(query)?.[1]
  const rows = scrape().filter((series) => project === 'opex' && series.name === name && (!environment || series.environment === environment))
  return { resultType: 'vector', result: rows.map(({ labels, value }) => ({ metric: labels, value: [0, String(value)] })) }
}

function umami({ pathname }: URL) {
  if (pathname === '/api/me/websites') return { data: [{ id: site, name: 'Opex', domain: 'opex.nandoburgos.dev' }] }
  if (pathname === '/api/me/teams') return { data: [] }
  if (pathname.endsWith('/stats')) return { pageviews: tracked.filter(({ name }) => !name).length }
  const names = tracked.flatMap(({ name }) => name ?? [])
  return [...new Set(names)].map((name) => ({ x: name, y: names.filter((item) => item === name).length }))
}

/** O POST do navegador chega à rota real. */
const deliver: typeof fetch = async (_url, init) => {
  sent.push(String(init!.body))
  const request = new NextRequest(`${origin}/api/telemetry`, { method: 'POST', body: String(init!.body), headers: { 'content-type': 'application/json' } })
  // O happy-dom descarta `Origin` e `Host` na criação do pedido, como um navegador; aqui quem os define é o teste.
  request.headers.set('origin', origin)
  request.headers.set('host', 'opex.nandoburgos.dev')
  return POST(request)
}

const list = { data: {}, isError: false, error: null }

function openTasks(random: () => number) {
  const release = { version: '1.2.3', buildId: '1.2.3-abc' }
  const client = createTelemetryClient({ catalog: TELEMETRY_CATALOG, endpoint: '/api/telemetry', release, enabled: true, sampleRate: 0.5, random, fetch: deliver })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TelemetryProvider client={client}>
      <AdminAnalytics expiresAt={Date.now() + 60_000} />
      {children}
    </TelemetryProvider>
  )
  const { result } = renderHook(() => {
    const [filters, setFilters] = useState(DEFAULT_TASK_FILTERS)
    return useTaskListTelemetry({ ready: true, gallery: true, list, filters, setFilters })
  }, { wrapper })
  return { client, apply: result }
}

beforeEach(async () => {
  for (const [name, value] of Object.entries({ NODE_ENV: 'production', OPEX_PRODUCTION_TELEMETRY: '1', APP_VERSION: '1.2.3', APP_BUILD_ID: '1.2.3-abc' })) vi.stubEnv(name, value)
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input)
    return Response.json(url.hostname === 'prometheus' ? { status: 'success', data: prometheus(url) } : umami(url))
  })
  window.happyDOM.setURL(`${origin}/tarefas`)
  window.umami = { track: async (event) => void tracked.push(event) }
  telemetry.configure({ enabled: true, sampleRate: 1 })
  await registerTelemetryRelease(new Date(Date.now() - 60_000))
})
afterEach(() => {
  cleanup()
  delete window.umami
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('do filtro ao diagnóstico', () => {
  it('a mesma interação amostrada chega ao Opex, ao Prometheus e ao Umami; a fora da amostra não chega a nenhum', async () => {
    let draw = 0.9
    const { client, apply } = openTasks(() => draw)
    act(() => apply.current((prev) => ({ ...prev, priorities: ['high'] })))
    draw = 0.1
    act(() => apply.current((prev) => ({ ...prev, search: 'privado', priorities: [] })))
    await client.flush()
    await flushTelemetry()
    await discoverTelemetry()

    const { sources, operations, releases } = await getTelemetryDiagnostics()
    expect(sources.map(({ id, state }) => [id, state])).toEqual([['browser', 'receiving'], ['server', 'unused'], ['prometheus', 'receiving'], ['umami', 'receiving']])
    const measured = { name: 'tasks.list.filter', count: 1, estimated: 2, ok: 1, error: 0, prometheus: { count: 1, errors: 0 } }
    expect(operations.find(({ name }) => name === 'tasks.list.filter')).toMatchObject({ ...measured, umami: { event: 'task_filter_apply', count: 1 } })
    expect(releases).toEqual([expect.objectContaining({ version: '1.2.3', buildId: '1.2.3-abc', operations: [expect.objectContaining(measured)] })])
    expect(sent).toHaveLength(1)
    expect(JSON.stringify([sent, tracked])).not.toContain('privado')
  })
})
