/** @vitest-environment happy-dom */

import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Grafo com a saúde das entregas, as análises e as propostas (OPE-278). */

type FlowProps = { nodes: { id: string; position: { x: number; y: number } }[]; onInit: () => void }
const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), setViewport: vi.fn(), fitView: vi.fn(), search: '', flow: null as unknown, mobile: false }))

vi.mock('framer-motion', async () => ({ ...(await import('../../helpers/framer-motion')).framerMotionMock(), animate: () => Object.assign(Promise.resolve(), { stop: () => undefined }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/tarefas/epicos/ope-1', useSearchParams: () => new URLSearchParams(mocks.search) }))
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), api: { get: mocks.get, post: mocks.post, put: vi.fn() } }))
vi.mock('@/lib/pusher/client', () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock('@/hooks/useMediaQuery', async (original) => ({ ...(await original<typeof import('@/hooks/useMediaQuery')>()), useIsMobile: () => mocks.mobile }))
vi.mock('@xyflow/react', async () => {
  const base = (await import('../../helpers/xyflow-interactive')).xyflowMock()
  const Base = base.ReactFlow as unknown as React.FC<FlowProps>
  const flow = { fitView: mocks.fitView, setCenter: vi.fn(), getZoom: () => 1, setViewport: mocks.setViewport, getViewport: () => ({ x: 0, y: 0, zoom: 1 }) }
  return {
    ...base,
    ConnectionMode: { Strict: 'strict' },
    BaseEdge: () => null,
    useReactFlow: () => flow,
    useStore: () => 1,
    ReactFlow: (props: FlowProps) => {
      mocks.flow = props
      const { onInit } = props
      const ready = React.useRef(false)
      React.useEffect(() => {
        if (!ready.current) onInit()
        ready.current = true
      }, [onInit])
      return <Base {...props} />
    },
  }
})

import { EpicGraphScreen } from '@/features/epics/components/graph/EpicGraphScreen'
import { projectEdges } from '@/features/epics/graph/project'
import { sampleGraph, sampleLink, sampleNode } from '@/features/epics/graph/sample'
import type { EpicGraphDto } from '@/features/epics/graph/types'
import { epicGraphViewKey } from '@/features/epics/graph/view-state'
import { proposalInput } from '../../helpers/prognostic'

const [A, B, ANALYSIS, PROPOSAL] = ['task:a', 'task:b', 'analysis:r1', 'proposal:p1']
const WINDOW = { from: '2026-12-17T03:00:00.000Z', to: '2026-12-24T03:00:00.000Z' }

function graphWith({ status = 'active', evolution = true } = {}): EpicGraphDto {
  const base = sampleGraph(3)
  const nodes = [base.nodes[0]!, sampleNode('a', { title: 'Preparar base' }), sampleNode('b', { title: 'Montar tela' })]
  return {
    ...base,
    epic: { ...base.epic, status: status as EpicGraphDto['epic']['status'] },
    nodes,
    edges: projectEdges(nodes[0]!.key, nodes, [sampleLink(A, B)]),
    evolution: evolution
      ? {
          analyses: [{ key: ANALYSIS, id: 'r1', status: 'completed', stage: 'validating', message: null, engine: 'opex', modelLabel: 'Modelo', window: WINDOW, whole: false, taskIds: ['a'], uncheckedIds: [], findings: 1, proposals: 1, createdAt: WINDOW.to, finishedAt: WINDOW.to }],
          proposals: [{ key: PROPOSAL, id: 'p1', analysisKey: ANALYSIS, status: 'open', title: 'Corrigir a falha', type: 'fix', severity: 'high', code: 'A', operationKey: null, createdTaskId: null, edited: false }],
          origins: [],
          cycles: [],
        }
      : { analyses: [], proposals: [], origins: [], cycles: [] },
  }
}

const health = (taskId: string, state: string, reason: string) => ({ taskId, code: taskId.toUpperCase(), title: taskId, published: true, state, reason, result: null, coverage: null, confidence: null, lastAttempt: null })
const detail = (dependencies: string) => {
  const { findings, ...content } = proposalInput()
  return { ...content, title: 'Corrigir a falha', id: 'p1', runId: 'r1', epicId: sampleGraph(3).epic.id, status: 'open', createdAt: WINDOW.to, seenIn: [], findings, fingerprint: 'f', taskId: 'a', code: 'A', version: 'v1', edited: null, decision: null, operationKey: null, task: null, sourceRunId: 'r1', evidence: [], description: `Descrição final${dependencies ? ` com ${dependencies}` : ''}`, incomplete: false, target: { projectId: 'p', projectName: 'Opex', repo: 'dono/opex' }, suggestedDependencies: [{ id: 'b', code: 'B', title: 'Montar tela' }], dependencyOptions: [{ id: 'b', code: 'B', title: 'Montar tela' }] }
}
const success = (data: unknown) => Promise.resolve({ data: { success: true, data } })
let healthReply: () => Promise<unknown>

const mount = (graph: EpicGraphDto) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <EpicGraphScreen graph={graph} />
    </QueryClientProvider>,
  )
}
const card = (key: string) => document.querySelector<HTMLElement>(`[data-graph-node="${key}"]`)!
const flow = () => mocks.flow as FlowProps
const healthTab = () => screen.getByRole('radio', { name: 'Saúde' })
const asked = (part: string) => mocks.get.mock.calls.filter(([url]) => (url as string).includes(part))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.search = ''
  mocks.mobile = false
  healthReply = () => success([health('a', 'problem', 'Os erros aumentaram.'), health('b', 'waiting', 'O resultado venceu.')])
  mocks.get.mockImplementation((url: string, config?: { params?: { dependencies?: string } }) => {
    if (url.endsWith('/health')) return healthReply()
    if (url.includes('/proposals/p1')) return success(detail(config?.params?.dependencies ?? ''))
    return new Promise(() => undefined)
  })
  mocks.post.mockReturnValue(new Promise(() => undefined))
  window.localStorage.clear()
  window.history.replaceState(null, '', '/tarefas/epicos/ope-1')
})

describe('modo Saúde', () => {
  it('troca só o conteúdo dos cartões: posições, seleção e câmera ficam, e a escolha é lembrada', async () => {
    const graph = graphWith()
    mount(graph)
    expect(asked('/health')).toHaveLength(0)
    fireEvent.click(card(B))
    const [positions, fits, moves] = [flow().nodes.map(({ id, position }) => [id, position]), mocks.fitView.mock.calls.length, mocks.setViewport.mock.calls.length]
    fireEvent.click(healthTab())
    await waitFor(() => expect(card(A).getAttribute('aria-label')).toContain('Com problema'))
    expect(card(B).getAttribute('aria-label')).toContain('Aguardando dados')
    expect(within(screen.getByTestId(`rf-node-${A}`)).getByText('Os erros aumentaram.')).toBeTruthy()
    expect(flow().nodes.map(({ id, position }) => [id, position])).toEqual(positions)
    expect(card(B).getAttribute('aria-pressed')).toBe('true')
    expect([mocks.fitView.mock.calls.length, mocks.setViewport.mock.calls.length]).toEqual([fits, moves])
    expect(JSON.parse(window.localStorage.getItem(epicGraphViewKey(graph.epic.id))!).mode).toBe('health')
  })

  it('sem a saúde em mãos nenhum cartão aparece como estável, e dá para tentar de novo', async () => {
    healthReply = () => Promise.reject(new Error('fora do ar'))
    mount(graphWith())
    fireEvent.click(healthTab())
    const alert = await screen.findByText('Não foi possível carregar a saúde das entregas.')
    expect(card(A).getAttribute('aria-label')).toContain('Saúde indisponível')
    expect(document.body.textContent).not.toContain('Estável')
    healthReply = () => success([health('a', 'stable', 'Dentro do esperado.')])
    fireEvent.click(within(alert.parentElement!).getByRole('button', { name: 'Tentar novamente' }))
    await waitFor(() => expect(card(A).getAttribute('aria-label')).toContain('Estável'))
  })

  it('sem nenhuma análise, explica e oferece a primeira', async () => {
    mount(graphWith({ evolution: false }))
    fireEvent.click(healthTab())
    expect(await screen.findByText(/Nenhuma análise deste épico ainda/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Analisar o épico' })).toBeTruthy()
  })
})

describe('análise e proposta no grafo', () => {
  it('têm cartão próprio, sem ações de entrega, e abrem o próprio painel', async () => {
    mount(graphWith())
    for (const key of [ANALYSIS, PROPOSAL]) {
      expect(card(key)).toBeTruthy()
      expect(within(screen.getByTestId(`rf-node-${key}`)).queryByRole('button', { name: /Iniciar mesa|Ações de/ })).toBeNull()
    }
    fireEvent.click(card(ANALYSIS))
    fireEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: /Corrigir a falha/ }))
    expect(await screen.findByRole('button', { name: 'Aprovar' })).toBeTruthy()
    expect(new URLSearchParams(window.location.search).get('no')).toBe(PROPOSAL)
  })

  it('aprovar mostra a descrição final, dependência sugerida desmarcada, e envia a versão vista uma vez', async () => {
    mocks.search = `no=${PROPOSAL}`
    window.history.replaceState(null, '', `/tarefas/epicos/ope-1?${mocks.search}`)
    const graph = graphWith()
    mount(graph)
    fireEvent.click(await screen.findByRole('button', { name: 'Aprovar' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(await dialog.findByText('Descrição final')).toBeTruthy()
    expect(dialog.getByText(/issue em dono\/opex/)).toBeTruthy()
    const dependency = dialog.getByRole('checkbox', { name: 'Depende de B: Montar tela' })
    expect(dependency.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(dependency)
    expect(await dialog.findByText('Descrição final com b')).toBeTruthy()
    const create = dialog.getByRole('button', { name: 'Criar tarefa' })
    fireEvent.click(create)
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    fireEvent.click(create)
    expect(mocks.post).toHaveBeenCalledTimes(1)
    expect(mocks.post).toHaveBeenCalledWith(`/prognostic-agent/epics/${graph.epic.id}/proposals/approve`, { key: expect.any(String), items: [{ id: 'p1', version: 'v1', dependencies: ['b'] }] })
  })

  it('o painel da análise traz a variante e o consumo, sem inventar custo', async () => {
    const usual = mocks.get.getMockImplementation()!
    const cost = { tableUsd: 0.42, effectiveUsd: null, estimatedUsd: null, note: null }
    mocks.get.mockImplementation((url: string, config?: object) => (url.endsWith('/runs/r1') ? success({ id: 'r1', status: 'completed', config: { variant: 'high' }, usage: { totalTokens: 12345, steps: 7 }, cost, report: { summary: 'Os erros subiram.' } }) : usual(url, config)))
    mount(graphWith())
    fireEvent.click(card(ANALYSIS))
    const panel = within(screen.getByRole('complementary'))
    expect(await panel.findByText('12.345 tokens em 7 passos')).toBeTruthy()
    expect(panel.getByText('Opex · Modelo · high')).toBeTruthy()
    expect(panel.getByText(/^Custo:/).textContent).toMatch(/desconhecido/i)
    expect(panel.getByText(/^Preço de tabela:/).textContent).toContain('0,42')
  })

  it('em andamento, separa o que foi conferido do que só foi escolhido, e liga só o conferido', async () => {
    const graph = graphWith()
    Object.assign(graph.evolution!.analyses[0]!, { status: 'collecting', stage: 'collecting', taskIds: ['a'], uncheckedIds: ['b'], findings: null, proposals: null })
    mount(graph)
    expect(within(screen.getByTestId(`rf-node-${ANALYSIS}`)).getByText(/1 de 2 entregas conferidas/)).toBeTruthy()
    const edges = (mocks.flow as { edges: { source: string; target: string }[] }).edges
    expect(edges.filter(({ target }) => target === ANALYSIS).map(({ source }) => source)).toEqual([A])
    fireEvent.click(card(ANALYSIS))
    const panel = within(screen.getByRole('complementary'))
    expect(panel.getByText('Entregas escolhidas, ainda não conferidas')).toBeTruthy()
  })

  it('tarefa criada pela metade: o painel dela, no grafo reaberto, retoma a mesma operação', async () => {
    const graph = graphWith()
    graph.evolution!.origins = [{ taskId: 'b', analysisKey: ANALYSIS, proposalId: 'p2', findings: 1, operationKey: 'op-parada' }]
    mount(graph)
    fireEvent.click(card(B))
    fireEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: 'Acompanhar a criação' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    await waitFor(() => expect(asked('/operations/op-parada').length).toBeGreaterThan(0))
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('com o épico concluído a proposta continua visível, mas não pode ser aprovada', async () => {
    mocks.search = `no=${PROPOSAL}`
    window.history.replaceState(null, '', `/tarefas/epicos/ope-1?${mocks.search}`)
    mount(graphWith({ status: 'completed' }))
    const approve = await screen.findByRole('button', { name: 'Aprovar' })
    expect(approve.getAttribute('aria-disabled') === 'true' || approve.hasAttribute('disabled')).toBe(true)
    fireEvent.click(approve)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('no celular, a lista traz a análise com as propostas logo abaixo', async () => {
    mocks.mobile = true
    mount(graphWith())
    fireEvent.click(screen.getByRole('radio', { name: 'Lista' }))
    const list = within(await screen.findByTestId('epic-graph-list'))
    expect(list.getByText('Análises e propostas')).toBeTruthy()
    fireEvent.click(list.getByRole('button', { name: /Proposta: Corrigir a falha|Corrigir a falha/ }))
    expect(await screen.findByRole('button', { name: 'Aprovar' })).toBeTruthy()
  })
})
