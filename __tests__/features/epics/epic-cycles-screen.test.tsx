/** @vitest-environment happy-dom */

import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Ciclos encerrados na tela do grafo: abrir, recolher, buscar e manter a câmera (OPE-279). */

type FlowProps = { nodes: { id: string; position: { x: number; y: number } }[]; onInit: () => void }
const mocks = vi.hoisted(() => ({ setViewport: vi.fn(), fitView: vi.fn(), setCenter: vi.fn(), search: '', flow: null as unknown, mobile: false }))

vi.mock('framer-motion', async () => ({ ...(await import('../../helpers/framer-motion')).framerMotionMock(), animate: () => Object.assign(Promise.resolve(), { stop: () => undefined }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/tarefas/epicos/ope-1', useSearchParams: () => new URLSearchParams(mocks.search) }))
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), api: { get: () => new Promise(() => undefined), post: vi.fn(), put: vi.fn() } }))
vi.mock('@/lib/pusher/client', () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock('@/hooks/useMediaQuery', async (original) => ({ ...(await original<typeof import('@/hooks/useMediaQuery')>()), useIsMobile: () => mocks.mobile }))
vi.mock('@xyflow/react', async () => {
  const base = (await import('../../helpers/xyflow-interactive')).xyflowMock()
  const Base = base.ReactFlow as unknown as React.FC<FlowProps>
  const flow = { fitView: mocks.fitView, setCenter: mocks.setCenter, getZoom: () => 1, setViewport: mocks.setViewport, getViewport: () => ({ x: 0, y: 0, zoom: 1 }) }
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
import type { EpicGraphDto, GraphAnalysisDto } from '@/features/epics/graph/types'
import { epicGraphViewKey } from '@/features/epics/graph/view-state'

const [A, FIX, NEXT, FIRST, SECOND, CYCLE] = ['task:a', 'task:fix', 'task:next', 'analysis:r1', 'analysis:r2', 'cycle:r1']
const analysis = (id: string): GraphAnalysisDto => ({ key: `analysis:${id}`, id, status: 'completed', stage: 'validating', message: null, engine: 'opex', modelLabel: 'Modelo', window: { from: '2026-12-17T03:00:00.000Z', to: '2026-12-24T03:00:00.000Z' }, whole: false, taskIds: ['a'], uncheckedIds: [], findings: 1, proposals: 1, createdAt: '2026-12-24T03:00:00.000Z', finishedAt: '2026-12-24T03:00:00.000Z' }) as GraphAnalysisDto

function graph(): EpicGraphDto {
  const base = sampleGraph(3)
  const done = { concluded: true, delivered: true }
  const nodes = [base.nodes[0]!, sampleNode('a', { ...done, title: 'Preparar base' }), sampleNode('fix', { ...done, title: 'Corrigir a falha' }), sampleNode('next', { title: 'Montar tela' })]
  return {
    ...base,
    nodes,
    edges: projectEdges(nodes[0]!.key, nodes, [sampleLink(FIX, NEXT)]),
    evolution: {
      analyses: [analysis('r1'), analysis('r2')],
      proposals: [],
      origins: [{ taskId: 'fix', analysisKey: FIRST, proposalId: 'p1', findings: 1, operationKey: null }],
      cycles: [
        { key: CYCLE, number: 1, analysisKey: FIRST, superseded: true, results: { resolved: 1 } },
        { key: 'cycle:r2', number: 2, analysisKey: SECOND, superseded: false, results: {} },
      ],
    },
  }
}

const mount = () => {
  const current = graph()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EpicGraphScreen graph={current} />
    </QueryClientProvider>,
  )
  return current
}
const card = (key: string) => document.querySelector<HTMLElement>(`[data-graph-node="${key}"]`)
const positions = () => new Map((mocks.flow as FlowProps).nodes.map(({ id, position }) => [id, position]))
const shown = () => [CYCLE, FIRST, FIX, SECOND].filter((key) => card(key))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.search = ''
  mocks.mobile = false
  window.localStorage.clear()
  window.history.replaceState(null, '', '/tarefas/epicos/ope-1')
})

describe('ciclo encerrado no grafo', () => {
  it('abre recolhido, com o resultado das correções; clicar mostra a análise e as tarefas sem mexer na câmera', () => {
    mount()
    expect(shown()).toEqual([CYCLE, SECOND])
    const label = card(CYCLE)!.getAttribute('aria-label')
    expect(label).toContain('Ciclo 1 encerrado. 1 tarefa entregue ou encerrada')
    expect(label).toContain('Resolvido: 1')
    // É um botão de verdade: o teclado abre do mesmo jeito.
    expect(card(CYCLE)!.tagName).toBe('BUTTON')
    const [before, moves] = [positions(), mocks.setViewport.mock.calls.length + mocks.fitView.mock.calls.length + mocks.setCenter.mock.calls.length]
    fireEvent.click(card(CYCLE)!)
    expect(shown()).toEqual([FIRST, FIX, SECOND])
    expect(positions().get(A)).toEqual(before.get(A))
    expect(mocks.setViewport.mock.calls.length + mocks.fitView.mock.calls.length + mocks.setCenter.mock.calls.length).toBe(moves)
  })

  it('o botão da barra recolhe de novo, e a escolha de mostrar fica guardada', () => {
    const { epic } = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar ciclos encerrados' }))
    expect(shown()).toEqual([FIRST, FIX, SECOND])
    expect(JSON.parse(window.localStorage.getItem(epicGraphViewKey(epic.id))!).collapseCycles).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Recolher ciclos encerrados' }))
    expect(shown()).toEqual([CYCLE, SECOND])
  })

  it('a busca acha a tarefa recolhida e abre o ciclo dela', async () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: /Buscar/ }))
    fireEvent.change(await screen.findByPlaceholderText('Código ou título'), { target: { value: 'Corrigir a falha' } })
    fireEvent.click(await screen.findByText('Corrigir a falha'))
    await waitFor(() => expect(card(FIX)).toBeTruthy())
    expect(card(FIX)!.getAttribute('aria-pressed')).toBe('true')
    expect(card(CYCLE)).toBeNull()
  })

  it('o link direto para a análise de um ciclo encerrado abre o ciclo', () => {
    mocks.search = `no=${FIRST}`
    window.history.replaceState(null, '', `/tarefas/epicos/ope-1?${mocks.search}`)
    mount()
    expect(shown()).toEqual([FIRST, FIX, SECOND])
  })

  it('no celular o ciclo está na lista e abre do mesmo jeito', () => {
    mocks.mobile = true
    mount()
    const list = screen.queryByRole('radio', { name: 'Lista' })
    if (list) fireEvent.click(list)
    fireEvent.click(screen.getByRole('button', { name: /^Ciclo 1: Resolvido: 1/ }))
    expect(screen.queryByText('Ciclo 1')).toBeNull()
    expect(screen.getByText('Corrigir a falha')).toBeTruthy()
  })
})
