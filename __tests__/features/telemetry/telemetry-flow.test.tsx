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
  return { TelemetryRollup: memoryModel(), TelemetryFlush: memoryModel(), TelemetryLoss: memoryModel(), TelemetryRelease: memoryModel(), TelemetryCatalog: memoryModel(), TelemetryProject: memoryModel(), TelemetrySource: memoryModel() }
})
vi.mock('@/lib/db/models/Observability', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  const { seededProjects } = await import('../../helpers/observability')
  const ObservabilityProject = memoryModel()
  ObservabilityProject.docs.push(...seededProjects())
  return { ObservabilityProject }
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
const tracked: { name?: string; tag?: string }[] = []
const sent: string[] = []
const secret = 'segredo-de-teste'
let cookie = ''
let startedAt = 0
/** Coletas do processo atual: com menos de duas, o Prometheus não calcula o aumento. */
let scrapes = 2
const DAY = 86_400
const signIn = async (session: SessionInput, ageInDays = 0) => void (cookie = await createSessionToken(secret, session, Date.now() - ageInDays * DAY * 1000, DAY))

const PROCESS_AGE = 60_000
let baseline = new Map<string, number>()
const seriesOf = (name: string, labels: object) => name + JSON.stringify(labels)

/** Séries que a coleta lê em `/metrics`, com as etiquetas do alvo. O segundo alvo é um teste do mesmo projeto. */
function scrape() {
  const own = [...telemetry.render().matchAll(/^(\w+)(?:\{(.*)\})? (\S+)$/gm)].map(([, name, labels = '', value]) => ({ name: name!, labels: Object.fromEntries([...labels.matchAll(/(\w+)="([^"]*)"/g)].map(([, key, text]) => [key!, text!])), value: Number(value) }))
    .map((series) => ({ ...series, value: series.value - (baseline.get(seriesOf(series.name, series.labels)) ?? 0) }))
  return [...own.map((series) => ({ ...series, environment: 'production' })), ...own.map((series) => ({ ...series, value: series.value + 100, environment: 'test' }))]
}

function prometheus(url: URL) {
  if (url.pathname === '/api/v1/targets') return { activeTargets: ['test', 'production'].map((environment) => ({ labels: { project: 'opex', environment, instance: environment }, health: 'up', lastScrape: new Date().toISOString() })) }
  const query = url.searchParams.get('query')!
  const name = /(telemetry_collection_enabled|app_operation_duration_seconds_count|app_operation_release_total)\{/.exec(query)![1]
  const environment = /environment="(\w+)"/.exec(query)?.[1]
  const project = /project="(\w+)"/.exec(query)?.[1]
  // Um intervalo encerrado antes do início deste processo não viu nada do que ele mediu.
  const ended = Number(url.searchParams.get('time') ?? Infinity) * 1000 <= startedAt + 1000
  const rows = ended || (query.includes('increase(') && scrapes < 2) ? [] : scrape().filter((series) => project === 'opex' && series.name === name && (!environment || series.environment === environment))
  return { resultType: 'vector', result: rows.map(({ labels, value }) => ({ metric: labels, value: [0, String(value)] })) }
}

function umami({ pathname, searchParams }: URL) {
  if (pathname === '/api/me/websites') return { data: [{ id: site, name: 'Opex', domain: 'opex.nandoburgos.dev' }] }
  if (pathname === '/api/me/teams') return { data: [] }
  if (pathname.endsWith('/stats')) return { pageviews: tracked.filter(({ name }) => !name).length }
  const tag = searchParams.get('tag')
  const names = tracked.filter((event) => !tag || tag === `eq.${event.tag}`).flatMap(({ name }) => name ?? [])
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
        <AdminAnalytics expiresAt={Date.now() + 60_000} buildId={release.buildId} />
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
  scrapes = 2
  await signIn({ kind: 'admin' })
  for (const model of Object.values(models)) (model as unknown as { docs: unknown[] }).docs.length = 0
  telemetry.configure({ enabled: true, sampleRate: 1 })
  baseline.clear()
  baseline = new Map([...scrape()].filter(({ environment, name }) => environment === 'production' && name !== 'telemetry_collection_enabled').map(({ name, labels, value }) => [seriesOf(name, labels), value]))
  startedAt = Date.now() - PROCESS_AGE
  await registerTelemetryRelease(new Date(startedAt))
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
    expect(releases).toEqual([expect.objectContaining({ ...RELEASE, operations: [expect.objectContaining({ ...measured, prometheus: { count: 1, errors: 0 }, umami: { event: 'task_filter_apply', count: 1 } })] })])
    expect(sent).toHaveLength(1)
    expect(JSON.stringify([sent, tracked])).not.toContain('privado')
  })

  it('com o servidor novo no ar, cada fonte atribui o filtro à versão da aba que o fez', async () => {
    const [previous, current] = [{ version: '1.2.2', buildId: '1.2.2-old' }, { version: '1.2.4', buildId: '1.2.4-new' }]
    vi.stubEnv('APP_VERSION', current.version)
    vi.stubEnv('APP_BUILD_ID', current.buildId)
    ;(models.TelemetryRelease as unknown as { docs: unknown[] }).docs.length = 0
    const before = new Date(Date.now() - 7_200_000)
    await models.TelemetryRelease.updateOne({ _id: `production|${previous.buildId}` }, { $set: { ...previous, environment: 'production', commit: null, startedAt: before, starts: [before] } }, { upsert: true })
    await registerTelemetryRelease(new Date(startedAt))
    for (const [release, priorities] of [[previous, ['Alta']], [current, ['Alta', 'Média']]] as const) {
      const client = openTasks({ release })
      for (const priority of priorities) {
        choosePriority(priority)
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
      }
      await client.flush()
      cleanup()
    }

    const { releases, operations } = await diagnose()
    const seen = (count: number) => ({ count, prometheus: { count, errors: 0 }, umami: { event: 'task_filter_apply', count } })
    const filterOf = (buildId: string) => releases.find((release) => release.buildId === buildId)?.operations.find(({ name }) => name === FILTER)
    expect(filterOf(previous.buildId)).toMatchObject(seen(1))
    expect(filterOf(current.buildId)).toMatchObject(seen(2))
    expect(operations.find(({ name }) => name === FILTER)).toMatchObject(seen(3))
    for (const { buildId } of [previous, current]) expect(telemetry.render()).not.toContain(buildId)
  })

  it('sem duas coletas do processo novo, o Prometheus não comprova a contagem; depois delas, mostra o filtro', async () => {
    scrapes = 1
    const client = openTasks()
    choosePriority('Alta')
    await client.flush()
    const filters = async () => {
      const { operations, releases, sources } = await diagnose()
      return { rows: [operations, releases[0]!.operations].map((list) => list.find(({ name }) => name === FILTER)!), source: sources.find(({ id }) => id === 'prometheus')! }
    }
    const before = await filters()
    expect(before.rows.map(({ count, prometheus: found }) => [count, found])).toEqual([[1, null], [1, null]])
    expect(before.source.message).toContain('amostras suficientes')
    scrapes = 2
    expect((await filters()).rows.map(({ prometheus: found }) => found)).toEqual([{ count: 1, errors: 0 }, { count: 1, errors: 0 }])
  })

  it('aba seis versões atrás: passa do limite do Prometheus, mas o Umami ainda a identifica pela tag', async () => {
    ;(models.TelemetryRelease as unknown as { docs: unknown[] }).docs.length = 0
    const builds = Array.from({ length: 7 }, (_, index) => ({ version: `2.0.${index}`, buildId: `2.0.${index}-aba` }))
    for (const [index, release] of builds.entries()) {
      vi.stubEnv('APP_VERSION', release.version)
      vi.stubEnv('APP_BUILD_ID', release.buildId)
      await registerTelemetryRelease(new Date(Date.now() - (10 - index) * DAY * 1000))
    }
    const client = openTasks({ release: builds[0]! })
    choosePriority('Alta')
    await client.flush()
    const { releases } = await diagnose()
    const filterOf = (buildId: string | null) => releases.find((release) => release.buildId === buildId)?.operations.find(({ name }) => name === FILTER)
    expect(filterOf(builds[0]!.buildId)).toMatchObject({ count: 1, prometheus: null, umami: { event: 'task_filter_apply', count: 1 } })
    expect(filterOf(null)).toMatchObject({ count: 0, prometheus: { count: 1, errors: 0 }, umami: { count: null } })
  })

  async function refusedFilter() {
    const client = openTasks()
    choosePriority('Alta')
    await client.flush()
    expect(sent).toHaveLength(1)
    const diagnostics = await diagnose()
    expect(diagnostics.operations.find(({ name }) => name === FILTER)!.count).toBe(0)
    return diagnostics
  }

  it('sessão do dono expirada: a guarda recusa o envio e o diagnóstico mostra o motivo, sem depender de outro lote', async () => {
    await signIn({ kind: 'admin' }, 2)
    const { sources, transport } = await refusedFilter()
    expect(transport).toMatchObject({ batches: 0, rejected: 1, rejectedBy: [{ reason: 'unauthorized', count: 1 }] })
    expect(sources[0]).toMatchObject({ id: 'browser', state: 'denied', message: 'Lotes recusados: 1 (Sem acesso: 1).' })
  })

  it.each([
    ['anônimo', async () => void (cookie = '')],
    ['com cookie vencido que o Opex não assinou', async () => void (cookie = await createSessionToken('outro-segredo', { kind: 'admin' }, Date.now() - 2 * DAY * 1000, DAY))],
    ['com sessão do portal', () => signIn({ kind: 'client', userId: 'u1' })],
    ['com sessão do portal vencida', () => signIn({ kind: 'client', userId: 'u1' }, 2)],
  ])('pedido %s recebe 401 e não altera o diagnóstico, mesmo com a origem do app', async (_name, prepare) => {
    await prepare()
    const { sources, transport } = await refusedFilter()
    expect(transport).toMatchObject({ batches: 0, rejected: 0, rejectedBy: [] })
    expect(sources[0]).toMatchObject({ id: 'browser', state: 'unused' })
  })
})
