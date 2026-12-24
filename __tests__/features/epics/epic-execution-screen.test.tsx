/** @vitest-environment happy-dom */

import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Execução na página do grafo (OPE-274): barra, escolha, confirmações, próximas entregas, ondas e métricas. */

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), search: '', toastError: vi.fn(), estimate: vi.fn() }))

vi.mock('framer-motion', async () => ({
  ...(await import('../../helpers/framer-motion')).framerMotionMock(),
  animate: () => Object.assign(Promise.resolve(), { stop: () => undefined }),
}))
vi.mock('@/features/tasks/hooks/useGenerateTaskEstimate', () => ({ useGenerateTaskEstimate: (id: string) => ({ running: false, notice: null, error: null, estimate: null, generate: () => mocks.estimate(id) }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mocks.toastError, info: vi.fn() } }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/tarefas/epicos/ope-1', useSearchParams: () => new URLSearchParams(mocks.search) }))
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), api: { get: mocks.get, post: mocks.post, patch: vi.fn() } }))
vi.mock('@/lib/pusher/client', () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock('@xyflow/react', async () => {
  const base = (await import('../../helpers/xyflow-interactive')).xyflowMock()
  const flow = { fitView: vi.fn(), setCenter: vi.fn(), fitBounds: vi.fn(), getZoom: () => 1, setViewport: vi.fn(), getViewport: () => ({ x: 0, y: 0, zoom: 1 }) }
  return { ...base, ConnectionMode: { Strict: 'strict' }, BaseEdge: () => null, ViewportPortal: ({ children }: { children: React.ReactNode }) => <>{children}</>, useReactFlow: () => flow, useStore: () => 1 }
})

import { EpicGraphScreen } from '@/features/epics/components/graph/EpicGraphScreen'
import { projectEdges } from '@/features/epics/graph/project'
import { sampleGraph, sampleLink, sampleNode, sampleWorkbench } from '@/features/epics/graph/sample'
import type { EpicGraphDto } from '@/features/epics/graph/types'
import type { EpicExecutionDto, EpicMetricsDto } from '@/features/epics/execution/types'

const [A, B, C] = ['task:a', 'task:b', 'task:c'] as const

/** A → B, C solta e D com o plano esperando o dono. */
function graph(): EpicGraphDto {
  const base = sampleGraph(1)
  const root = base.nodes[0]!
  const nodes = [
    root,
    sampleNode('a', { title: 'Preparar base' }),
    sampleNode('b', { title: 'Montar tela', blockers: [{ key: A, label: 'A', message: 'Nenhum PR mergeado encontrado' }] }),
    sampleNode('c', { title: 'Escrever guia' }),
    sampleNode('d', { title: 'Revisar textos', workbench: sampleWorkbench('plan_review') }),
  ]
  return { ...base, nodes, edges: projectEdges(root.key, nodes, [sampleLink(A, B)]) }
}
const execution = (change: Partial<EpicExecutionDto> = {}): EpicExecutionDto => ({
  epicId: 'amostra-epico',
  mode: 'automatic',
  maxParallel: 3,
  flow: null,
  state: 'idle',
  active: true,
  by: null,
  at: null,
  reason: null,
  running: 0,
  queued: 0,
  eligible: ['a', 'c'],
  tasks: [
    { taskId: 'a', ineligible: null, dispatch: null },
    { taskId: 'b', ineligible: 'blocked', dispatch: null },
    { taskId: 'c', ineligible: null, dispatch: null },
    { taskId: 'd', ineligible: 'workbench', dispatch: null },
  ],
  centrals: [{ projectId: 'amostra', limit: 2, free: 1 }],
  cycles: [{ number: 1, startedAt: '2026-01-01T12:00:00.000Z', endedAt: null, reason: null }],
  fetchedAt: '2026-01-01T12:00:00.000Z',
  ...change,
})
const metric = (value: number | null, covered = 0, total = 4) => ({ value, covered, total })
const metrics = (): EpicMetricsDto => ({
  epicId: 'amostra-epico',
  fetchedAt: '2026-01-01T12:00:00.000Z',
  total: 4,
  concluded: 1,
  progressPercent: 25,
  estimatedHours: metric(12, 3),
  hoursPercent: metric(null),
  workedMinutes: metric(90, 1),
  agenticMinutes: metric(null),
  averageDeliveryMinutes: metric(null),
  tokens: metric(null),
  costUsd: metric(null),
  reviews: metric(null),
  mergedPrs: 1,
  waves: [{ number: 1, total: 3, delivered: 1 }],
  evolution: [],
})
const respond = (data: unknown) => ({ data: { success: true, data } })
const pending = () => new Promise(() => undefined)

async function mount(state: Partial<EpicExecutionDto> = {}, shown = graph()) {
  mocks.get.mockImplementation((url: string) => (url.endsWith('/execution') ? Promise.resolve(respond(execution(state))) : url.endsWith('/metrics') ? Promise.resolve(respond(metrics())) : pending()))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <EpicGraphScreen graph={shown} />
    </QueryClientProvider>,
  )
  return { shown, bar: await screen.findByRole('region', { name: 'Execução do épico' }) }
}
const card = (key: string) => document.querySelector<HTMLElement>(`[data-graph-node="${key}"]`)!
const click = (scope: HTMLElement, name: string | RegExp) => fireEvent.click(within(scope).getByRole('button', { name }))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.search = ''
  window.localStorage.clear()
  window.history.replaceState(null, '', '/tarefas/epicos/ope-1')
})
afterEach(() => vi.unstubAllGlobals())

describe('barra de execução', () => {
  it('mostra modo, estado, limite e o motivo da espera; iniciar só vai ao servidor depois da confirmação', async () => {
    const { shown, bar } = await mount()
    expect(bar.textContent).toContain('Automático · Não iniciada')
    expect(bar.textContent).toContain('0 de 3 em execução')
    expect(bar.textContent).toContain('Nada abre sozinho até você clicar em Iniciar épico.')
    click(bar, 'Iniciar épico')
    const dialog = screen.getByRole('alertdialog')
    expect(dialog.textContent).toContain('1 mesa abre agora; 1 entrega espera vaga.')
    expect(dialog.textContent).toContain('Até 3 em paralelo neste épico')
    expect(mocks.post).not.toHaveBeenCalled()
    const started = respond(execution({ state: 'running', running: 1 }))
    mocks.post.mockImplementation(async () => {
      mocks.get.mockImplementation((url: string) => (url.endsWith('/execution') ? Promise.resolve(started) : pending()))
      return started
    })
    click(dialog, 'Iniciar épico')
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(`/epics/${shown.epic.id}/execution/start`, {}))
    await waitFor(() => expect(bar.textContent).toContain('Automático · Em execução'))
  })

  it('pausar aparece na hora e volta atrás com aviso se o servidor recusar', async () => {
    const { bar } = await mount({ state: 'running', running: 1 })
    let refuse: (error: Error) => void = () => undefined
    mocks.post.mockReturnValue(new Promise((_, reject) => (refuse = reject)))
    click(bar, 'Pausar')
    click(screen.getByRole('alertdialog'), 'Pausar')
    await waitFor(() => expect(bar.textContent).toContain('Automático · Pausada'))
    await act(async () => refuse(new Error('sem rede')))
    await waitFor(() => expect(bar.textContent).toContain('Automático · Em execução'))
    expect(mocks.toastError).toHaveBeenCalled()
  })

  it('o limite do épico só aparece no Automático, e o Manual não oferece iniciar', async () => {
    const { bar } = await mount({ mode: 'manual' })
    expect(bar.textContent).toContain('0 em execução')
    expect(within(bar).queryByRole('button', { name: /Iniciar/ })).toBeNull()
  })

  it('"Precisa de mim" leva à entrega que espera o dono', async () => {
    const { bar } = await mount()
    click(bar, 'Próximo item que precisa de mim')
    expect((await screen.findByRole('complementary')).textContent).toContain('Revisar textos')
    expect(within(bar).getByText('1/1')).toBeTruthy()
  })

  it('"Precisa de mim" abre a aba em que a pendência se resolve, mesmo com outra aba em uso', async () => {
    const { bar } = await mount()
    fireEvent.click(card(A))
    fireEvent.click(await screen.findByRole('tab', { name: 'Dependências' }))
    click(bar, 'Próximo item que precisa de mim')
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Desenvolvimento' }).getAttribute('aria-selected')).toBe('true'))
    expect(screen.getByRole('complementary').textContent).toContain('Revisar textos')
  })
})

describe('iniciar disponíveis', () => {
  it('escolhe pelo grafo só o que está disponível e envia as escolhidas', async () => {
    const { shown, bar } = await mount({ mode: 'assisted' })
    click(bar, 'Iniciar disponíveis (2)')
    const pick = screen.getByRole('region', { name: 'Escolha das entregas' })
    fireEvent.click(card(B))
    expect(within(pick).getByRole('status').textContent).toContain('Escolha as entregas')
    fireEvent.click(card(A))
    expect(within(pick).getByRole('status').textContent).toContain('1 entrega escolhida')
    click(pick, 'Escolher todas')
    click(pick, 'Iniciar escolhidas')
    const dialog = screen.getByRole('alertdialog')
    expect(dialog.textContent).toContain('Iniciar 2 entregas?')
    expect(dialog.textContent).toContain('1 abre agora, 1 espera vaga (1 de 2 vagas livres)')
    expect(dialog.textContent).toContain('B espera A')
    mocks.post.mockResolvedValue(respond(execution({ mode: 'assisted', eligible: [] })))
    click(dialog, 'Iniciar')
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(`/epics/${shown.epic.id}/execution/selection`, { taskIds: ['a', 'c'] }))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Escolha das entregas' })).toBeNull())
  })

  it('no celular a escolha vale na lista', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: /max-width/.test(query), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }))
    const { bar } = await mount({ mode: 'assisted' })
    fireEvent.click(screen.getByRole('radio', { name: 'Lista' }))
    click(bar, 'Iniciar disponíveis (2)')
    fireEvent.click(screen.getByRole('button', { name: /Escrever guia/ }))
    expect(within(screen.getByRole('region', { name: 'Escolha das entregas' })).getByRole('status').textContent).toContain('1 entrega escolhida')
  })
})

describe('planejamento', () => {
  it('próximas entregas: ordem recomendada, o que vem depois e o caminho crítico', async () => {
    const { bar } = await mount()
    click(bar, 'Próximas entregas')
    const panel = screen.getByRole('complementary', { name: 'Próximas entregas' })
    const ready = within(panel).getByRole('region', { name: 'Podem começar agora' })
    expect(within(ready).getAllByRole('button').map((item) => item.textContent)).toEqual([expect.stringContaining('Preparar base'), expect.stringContaining('Escrever guia')])
    expect(within(panel).getByRole('region', { name: 'Em seguida' }).textContent).toContain('Espera A')
    const critical = within(panel).getByRole('region', { name: 'Caminho crítico' })
    expect(critical.textContent).toContain('A → B')
    expect(critical.textContent).toContain('Faltam as estimativas de 4 entregas')
    click(critical, 'Estimar A com IA')
    expect(mocks.estimate).toHaveBeenCalledWith('a')
    click(critical, 'Destacar')
    expect(within(critical).getByRole('button', { name: 'Tirar destaque' })).toBeTruthy()
  })

  it('a visão por ondas nomeia as colunas', async () => {
    await mount()
    fireEvent.click(screen.getByRole('radio', { name: 'Ondas' }))
    await waitFor(() => expect(screen.getAllByText(/^Onda 2/).length).toBeGreaterThan(0))
  })
})

describe('painel da entrega e métricas', () => {
  it('a entrega retirada da fila pode voltar à automação', async () => {
    mocks.search = 'task=C'
    const tasks = execution().tasks.map((task) => (task.taskId === 'c' ? { ...task, ineligible: 'withdrawn' as const } : task))
    const { shown } = await mount({ state: 'running', eligible: ['a'], tasks })
    mocks.post.mockResolvedValue(respond(execution({ state: 'running' })))
    fireEvent.click(card(C))
    fireEvent.click(await screen.findByRole('button', { name: 'Devolver C à automação' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(`/epics/${shown.epic.id}/execution/tasks/c`, { action: 'return' }))
  })

  it('a raiz traz os indicadores com a cobertura, e sem dado mostra "—"', async () => {
    const { shown } = await mount()
    fireEvent.click(card(shown.nodes[0]!.key))
    fireEvent.click(await screen.findByRole('tab', { name: 'Métricas' }))
    expect(await screen.findByText('3 de 4 com estimativa')).toBeTruthy()
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
    expect(screen.getByRole('region', { name: 'Progresso por onda' }).textContent).toContain('1 de 3')
  })
})
