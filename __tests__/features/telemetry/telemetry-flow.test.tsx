/** @vitest-environment happy-dom */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Um filtro de Tarefas do clique ao diagnóstico. Página, SDK, guarda de acesso, rota, resumos, texto do Prometheus,
 * rastreador do Umami e leitores são os de produção; só a rede, o banco e as consultas da página são simulados, e as duas
 * fontes respondem com o que receberam.
 */

vi.mock('framer-motion', async () => (await import('../../helpers/framer-motion')).framerMotionMock())
vi.mock('next/navigation', () => {
  const router = { push: vi.fn(), replace: vi.fn() }
  return { usePathname: () => '/tarefas', useRouter: () => router }
})
vi.mock('@/features/plugins/hooks/usePlugins', async () => (await import('../../helpers/plugins')).pluginHooksMock())
vi.mock('@/features/time/components/TimerIndicator', () => ({ TimerIndicator: () => null }))
vi.mock('@/features/repository-recency/hooks', async (original) => ({ ...(await original<object>()), useOwnerRepoRecents: () => ({ recents: [], record: vi.fn() }) }))
vi.mock('@/features/tasks/hooks/useTasks', async (original) => {
  const list = { data: { tasks: [], fetchedAt: '2026-12-24T12:00:00Z' }, isLoading: false, isError: false, isFetching: false, error: null }
  return { ...(await original<object>()), useTaskList: () => list, useTaskOptions: () => ({ data: { projects: [] }, isFetching: false }), useTasksRealtime: vi.fn() }
})
vi.mock('@/features/tasks/hooks/useTaskBoard', async (original) => {
  const { buildBoardColumns } = await import('@/features/tasks/board')
  const data = { columns: [{ key: 'todo', name: 'A Fazer', color: 'zinc', icon: 'inbox', description: null, wipLimit: null }], layout: ['todo'] }
  const columns = buildBoardColumns(data as never)
  return { ...(await original<object>()), useTaskBoard: () => ({ data, columns }) }
})
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(async () => undefined) }))
vi.mock('@/lib/db/models/Telemetry', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { TelemetryRollup: memoryModel(), TelemetryRelease: memoryModel(), TelemetryCatalog: memoryModel(), TelemetryProject: memoryModel(), TelemetrySource: memoryModel() }
})
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: async () => ({ prometheusUrl: 'http://prometheus:9090', umamiUrl: 'http://umami.local', umamiApiKey: 'chave' }) }))
vi.mock('@nandobfer/integracoes/server', () => ({ persistence: async () => ({ configs: { list: async () => [] } }) }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/logger', () => ({ logApiError: vi.fn(), loggerFor: () => ({ warn: vi.fn() }) }))

import { createTelemetryClient } from '@nandobfer/integracoes/telemetria/browser'
import { TelemetryProvider } from '@nandobfer/integracoes/telemetria/react'
import { POST } from '@/app/api/telemetry/route'
import { AdminAnalytics } from '@/features/layout/components/AdminAnalytics'
import { createSessionToken, SESSION_COOKIE_NAME, type SessionInput } from '@/features/auth/session'
import { TasksPage } from '@/features/tasks/components/TasksPage'
import { TELEMETRY_CATALOG } from '@/features/telemetry/catalog'
import { getTelemetryDiagnostics } from '@/features/telemetry/server/diagnostics'
import { discoverTelemetry } from '@/features/telemetry/server/discovery'
import { flushTelemetry, registerTelemetryRelease } from '@/features/telemetry/server/store'
import * as models from '@/lib/db/models/Telemetry'
import { telemetry } from '@/lib/telemetry/server'
import { middleware } from '@/middleware'

const origin = 'https://opex.nandoburgos.dev'
const site = '010e7d53-b0ec-4af7-b3f9-ade19b997385'
const tracked: { name?: string }[] = []
const sent: string[] = []
const secret = 'segredo-de-teste'
let cookie = ''
const DAY = 86_400
const signIn = async (session: SessionInput, ageInDays = 0) => void (cookie = await createSessionToken(secret, session, Date.now() - ageInDays * DAY * 1000, DAY))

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

/** O POST do navegador passa pela guarda real e só então chega à rota. */
const deliver: typeof fetch = async (_url, init) => {
  sent.push(String(init!.body))
  const request = new NextRequest(`${origin}/api/telemetry`, { method: 'POST', body: String(init!.body), headers: { 'content-type': 'application/json' } })
  // O happy-dom descarta `Origin` e `Host` na criação do pedido, como um navegador; aqui quem os define é o teste.
  request.headers.set('origin', origin)
  request.headers.set('host', 'opex.nandoburgos.dev')
  request.cookies.set(SESSION_COOKIE_NAME, cookie)
  const guarded = await middleware(request)
  if (guarded.headers.get('x-middleware-next') !== '1') return guarded
  const response = await POST(request)
  if (response.status === 401) expect(request.bodyUsed).toBe(false)
  return response
}

const RELEASE = { version: '1.2.3', buildId: '1.2.3-abc' }

function openTasks({ random = () => 0, release = RELEASE }: { random?: () => number; release?: typeof RELEASE } = {}) {
  const client = createTelemetryClient({ catalog: TELEMETRY_CATALOG, endpoint: '/api/telemetry', release, enabled: true, sampleRate: 0.5, random, fetch: deliver })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TelemetryProvider client={client}>
        <AdminAnalytics expiresAt={Date.now() + 60_000} />
        <TasksPage />
      </TelemetryProvider>
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Expandir filtros' }))
  return client
}

function choosePriority(label: string) {
  fireEvent.click(within(screen.getByText('Prioridade', { selector: 'label' }).closest('div')!).getByRole('button'))
  fireEvent.click(within(screen.getByRole('dialog')).getByText(label))
}

async function diagnose() {
  await flushTelemetry()
  await discoverTelemetry()
  return getTelemetryDiagnostics()
}

const FILTER = 'tasks.list.filter'

beforeEach(async () => {
  for (const [name, value] of Object.entries({ NODE_ENV: 'production', OPEX_PRODUCTION_TELEMETRY: '1', APP_VERSION: '1.2.3', APP_BUILD_ID: '1.2.3-abc', AUTH_SECRET: secret })) vi.stubEnv(name, value)
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input)
    return Response.json(url.hostname === 'prometheus' ? { status: 'success', data: prometheus(url) } : umami(url))
  })
  window.happyDOM.setURL(`${origin}/tarefas`)
  window.umami = { track: async (event) => void tracked.push(event) }
  window.localStorage.clear()
  tracked.length = 0
  sent.length = 0
  await signIn({ kind: 'admin' })
  for (const model of Object.values(models)) (model as unknown as { docs: unknown[] }).docs.length = 0
  telemetry.configure({ enabled: true, sampleRate: 1 })
  await registerTelemetryRelease(new Date(Date.now() - 60_000))
})
afterEach(() => {
  cleanup()
  delete window.umami
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('do filtro da página Tarefas ao diagnóstico', () => {
  it('a mesma interação amostrada chega ao Opex, ao Prometheus e ao Umami; a fora da amostra não chega a nenhum', async () => {
    let draw = 0.9
    const client = openTasks({ random: () => draw })
    choosePriority('Alta')
    draw = 0.1
    fireEvent.change(screen.getByRole('textbox', { name: 'Busca' }), { target: { value: 'privado' } })
    await waitFor(() => expect(client.stats().queued).toBe(1), { timeout: 4_000 })
    await client.flush()

    const { sources, operations, releases } = await diagnose()
    expect(sources.map(({ id, state }) => [id, state])).toEqual([['browser', 'receiving'], ['server', 'unused'], ['prometheus', 'receiving'], ['umami', 'receiving']])
    const measured = { name: FILTER, count: 1, estimated: 2, ok: 1, error: 0 }
    expect(operations.find(({ name }) => name === FILTER)).toMatchObject({ ...measured, prometheus: { count: 1, errors: 0 }, umami: { event: 'task_filter_apply', count: 1 } })
    expect(releases).toEqual([expect.objectContaining({ ...RELEASE, operations: [expect.objectContaining({ ...measured, prometheus: null })] })])
    expect(sent).toHaveLength(1)
    expect(JSON.stringify([sent, tracked])).not.toContain('privado')
  })

  it('filtro numa aba aberta antes do deploy fica na versão da aba, e não na do servidor novo', async () => {
    const previous = { version: '1.2.2', buildId: '1.2.2-old' }
    await models.TelemetryRelease.updateOne({ _id: `production|${previous.buildId}` }, { $set: { ...previous, environment: 'production', commit: null, startedAt: new Date(Date.now() - 7_200_000), starts: [new Date(Date.now() - 7_200_000)] } }, { upsert: true })
    const client = openTasks({ release: previous })
    choosePriority('Alta')
    await client.flush()

    const { releases, operations } = await diagnose()
    expect(releases.map(({ buildId }) => buildId)).toEqual([previous.buildId])
    expect(releases[0]!.operations.find(({ name }) => name === FILTER)).toMatchObject({ count: 1, prometheus: null, umami: { count: null } })
    expect(operations.find(({ name }) => name === FILTER)!.umami).toEqual({ event: 'task_filter_apply', count: 1 })
  })

  it.each([
    ['sessão expirada', { kind: 'admin' }, 2],
    ['sessão do portal', { kind: 'client', userId: 'u1' }, 0],
  ] as const)('%s: a guarda recusa o envio e o diagnóstico mostra o motivo, sem depender de outro lote', async (_name, session, ageInDays) => {
    await signIn(session, ageInDays)
    const client = openTasks()
    choosePriority('Alta')
    await client.flush()

    const { sources, transport, operations } = await diagnose()
    expect(sent).toHaveLength(1)
    expect(operations.find(({ name }) => name === FILTER)!.count).toBe(0)
    expect(transport).toMatchObject({ batches: 0, rejected: 1, rejectedBy: [{ reason: 'unauthorized', count: 1 }] })
    expect(sources[0]).toMatchObject({ id: 'browser', state: 'denied', message: 'Lotes recusados: 1 (Sem acesso: 1).' })
  })
})
