/** @vitest-environment happy-dom */

import { cleanup, render as renderView } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTelemetryClient, type TelemetryClient } from '@nandobfer/integracoes/telemetria/browser'
import { TelemetryProvider } from '@nandobfer/integracoes/telemetria/react'
import AppLayout from '@/app/(app)/layout'
import { AdminAnalytics } from '@/features/layout/components/AdminAnalytics'
import { TELEMETRY_CATALOG } from '@/features/telemetry/catalog'
import { api } from '@/lib/api'

const { session, config } = vi.hoisted(() => {
  // Lido na carga do módulo: no bundle, é a constante do build.
  process.env.APP_BUILD_ID = '1.2.3-abc'
  return { session: vi.fn(), config: { environment: 'production', enabled: true, sampleRate: 1 } }
})
vi.mock('@/features/auth/server/context', () => ({ sessionFromCookies: session }))
vi.mock('@/features/layout/components/AppLayoutShell', () => ({ AppLayoutShell: () => null }))
vi.mock('@/lib/telemetry/production', () => ({ productionTelemetryEnabled: () => true, telemetryEnvironment: () => 'production' }))
vi.mock('@/features/telemetry/hooks/useTelemetryData', () => ({ useTelemetryConfig: () => ({ data: config, dataUpdatedAt: 0 }), useTelemetryRealtime: () => undefined }))
vi.mock('next/navigation', () => ({ usePathname: () => window.location.pathname }))

const origin = 'https://opex.nandoburgos.dev'
const expiresAt = Date.now() + 60_000
const track = vi.fn(async () => undefined)
const page = { website: '010e7d53-b0ec-4af7-b3f9-ade19b997385', hostname: 'opex.nandoburgos.dev', url: `${origin}/tarefas/detalhe`, tag: '1.2.3-abc' }
let client: TelemetryClient
const Provider = ({ children }: { children: ReactNode }) => <TelemetryProvider client={client}>{children}</TelemetryProvider>
const render = (ui: ReactNode) => renderView(ui, { wrapper: Provider })
const navigate = (url: string) => window.happyDOM.setURL(url)

// Adapter em memória: exercita o interceptor do axios sem acesso à rede.
function post(path: string, success = true) {
  return api.post(path, { title: 'privado' }, {
    adapter: async (config) => ({ config, data: { success, data: { id: 'privado' } }, headers: {}, status: 200, statusText: 'OK' }),
  })
}

describe('Umami do dono', () => {
  beforeEach(() => {
    Object.assign(config, { enabled: true, sampleRate: 1 })
    client = createTelemetryClient({ catalog: TELEMETRY_CATALOG, endpoint: '/api/telemetry', enabled: true })
    navigate(`${origin}/tarefas/privado?token=privado#privado`)
    document.title = 'privado'
    vi.spyOn(document.head, 'appendChild').mockImplementation((node) => node)
  })
  afterEach(() => {
    cleanup()
    delete window.umami
    delete window.opexBeforeSend
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it.each([null, { kind: 'client', exp: expiresAt / 1000 }])('não carrega script sem sessão admin: %j', async (value) => {
    session.mockResolvedValue(value)
    render(await AppLayout({ children: null }))
    expect(document.head.appendChild).not.toHaveBeenCalled()
  })

  it.each([
    ['a coleta desligada', { enabled: false }],
    ['a interação fora da amostra', { sampleRate: 0 }],
  ])('com %s, nada vai ao Umami', async (_name, change) => {
    Object.assign(config, change)
    session.mockResolvedValue({ kind: 'admin', exp: expiresAt / 1000 })
    window.umami = { track }
    renderView(await AppLayout({ children: null }))
    await post('/tasks')
    expect(track).not.toHaveBeenCalled()
  })

  it('evento do catálogo vai só com o nome, depois de concluído', () => {
    window.umami = { track }
    render(<AdminAnalytics expiresAt={expiresAt} buildId="1.2.3-abc" />)
    track.mockClear()
    client.record('tasks.list.filter', { outcome: 'error', errorType: 'network', durationMs: 5 })
    client.record('tasks.list.filter', { outcome: 'ok', durationMs: 5 })
    expect(track.mock.calls).toEqual([[{ ...page, name: 'task_filter_apply' }]])
  })

  it('guarda a visita e o filtro até o script carregar e envia cada um uma vez, com a página em que aconteceu', () => {
    const view = render(<AdminAnalytics expiresAt={expiresAt} buildId="1.2.3-abc" />)
    const script = vi.mocked(document.head.appendChild).mock.calls[0][0] as HTMLScriptElement
    client.record('tasks.list.filter', { outcome: 'ok', durationMs: 5 })
    navigate(`${origin}/dashboard`)
    view.rerender(<AdminAnalytics expiresAt={expiresAt} buildId="1.2.3-abc" />)
    window.umami = { track }
    script.dispatchEvent(new Event('load'))
    script.dispatchEvent(new Event('load'))
    const sent = [page, { ...page, name: 'task_filter_apply' }, { ...page, url: `${origin}/dashboard` }]
    expect(track.mock.calls).toEqual(sent.map((event) => [event]))
    expect(sent.map((event) => window.opexBeforeSend?.('event', event))).toEqual(sent)
    expect(window.opexBeforeSend?.('event', { ...page, url: `${origin}/tarefas/privado?token=privado` })).toEqual({ ...page, url: `${origin}/dashboard` })
  })

  it('o que esperava o script não é enviado depois de a sessão expirar', () => {
    render(<AdminAnalytics expiresAt={expiresAt} buildId="1.2.3-abc" />)
    const script = vi.mocked(document.head.appendChild).mock.calls[0][0] as HTMLScriptElement
    window.umami = { track }
    vi.spyOn(Date, 'now').mockReturnValue(expiresAt)
    script.dispatchEvent(new Event('load'))
    expect(track).not.toHaveBeenCalled()
  })

  it.each(['https://outro.example/tarefas', `${origin}/cliente?t=privado`, `${origin}/login`, `${origin}/privado`, `${origin}/observabilidade`, `${origin}/observabilidade/opex?detalhe=privado`])('ignora %s', (url) => {
    navigate(url)
    render(<AdminAnalytics expiresAt={expiresAt} buildId="1.2.3-abc" />)
    expect(document.head.appendChild).not.toHaveBeenCalled()
  })

  it('carrega só o script manual e refaz o payload antes do envio, inclusive após navegação', async () => {
    session.mockResolvedValue({ kind: 'admin', exp: expiresAt / 1000 })
    const view = render(await AppLayout({ children: null }))
    const script = vi.mocked(document.head.appendChild).mock.calls[0][0] as HTMLScriptElement
    expect(script.src).toBe('https://analytics.nandoburgos.dev/script.js')
    expect(script.dataset).toMatchObject({ websiteId: page.website, domains: page.hostname, autoTrack: 'false', beforeSend: 'opexBeforeSend' })
    expect(script.referrerPolicy).toBe('no-referrer')
    window.umami = { track }
    script.dispatchEvent(new Event('load'))
    expect(track).toHaveBeenCalledWith(page)
    const raw = { name: 'task_create', url: window.location.href, title: document.title, id: 'privado', data: { token: 'privado' }, referrer: 'privado' }
    expect(window.opexBeforeSend?.('event', raw)).toEqual({ ...page, name: 'task_create' })
    expect(window.opexBeforeSend?.('event', { name: 'privado' })).toBeNull()
    expect(window.opexBeforeSend?.('identify', raw)).toBeNull()
    navigate(`${origin}/desenvolvimento/privado?token=privado`)
    view.rerender(await AppLayout({ children: null }))
    expect(track).toHaveBeenLastCalledWith({ ...page, url: `${origin}/desenvolvimento/mesa` })
    navigate(`${origin}/cliente?t=privado`)
    expect(window.opexBeforeSend?.('event', raw)).toBeNull()
  })

  it('só registra ações aceitas, sem corpo, IDs ou ação livre, e desliga na saída', async () => {
    window.umami = { track }
    const view = render(<AdminAnalytics expiresAt={expiresAt} buildId="1.2.3-abc" />)
    track.mockClear()
    await post('/tasks')
    await post('/tasks/privado/move')
    await post('/agentic/workbenches')
    await post('/agentic/workbenches/refine')
    await post('/agentic/workbenches/privado/actions/implement')
    await post('/agentic/workbenches/privado/actions/approve')
    await post('/agentic/workbenches/privado/actions/privado')
    await post('/tasks', false)
    view.unmount()
    await post('/tasks')
    expect(track.mock.calls).toEqual(['task_create', 'task_move', 'workbench_start', 'workbench_refine', 'workbench_implement', 'workbench_approve'].map((name) => [{ ...page, name }]))
    expect(window.opexBeforeSend?.('event', {})).toBeNull()
  })

  it('ignora falha do coletor e interrompe o envio na expiração', async () => {
    window.umami = { track }
    render(<AdminAnalytics expiresAt={expiresAt} buildId="1.2.3-abc" />)
    track.mockImplementationOnce(() => { throw new Error('bloqueado') })
    await expect(post('/tasks')).resolves.toMatchObject({ status: 200 })
    vi.spyOn(Date, 'now').mockReturnValue(expiresAt)
    await post('/tasks')
    expect(track).toHaveBeenCalledTimes(2)
    expect(window.opexBeforeSend?.('event', {})).toBeNull()
  })
})
