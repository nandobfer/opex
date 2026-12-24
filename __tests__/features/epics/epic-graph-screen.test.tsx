/** @vitest-environment happy-dom */

import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Página do grafo: seleção, painel, menu, foco, teclado, edição e lista do celular. */

type FlowProps = { nodes: { id: string; data: unknown; position: { x: number; y: number } }[]; edges: { id: string; source: string; target: string }[]; onConnect: (connection: { source: string; target: string }) => void; onInit: () => void }
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  push: vi.fn(),
  setCenter: vi.fn(),
  setViewport: vi.fn(),
  fitView: vi.fn(),
  search: '',
  flow: null as unknown,
}))

vi.mock('framer-motion', async () => ({
  ...(await import('../../helpers/framer-motion')).framerMotionMock(),
  // `useMaximizedFrame` espera a promise dos controles.
  animate: () => Object.assign(Promise.resolve(), { stop: () => undefined }),
}))
// Seletor de modelos: tem testes próprios e depende do catálogo de provedores.
vi.mock('@/features/agentic/components/workbench/StartWorkbenchModelSettings', () => ({ StartWorkbenchModelSettings: () => <span>Modelo padrão</span> }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn() }), usePathname: () => '/tarefas/epicos/ope-1', useSearchParams: () => new URLSearchParams(mocks.search) }))
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), api: { get: mocks.get, post: mocks.post, put: mocks.put } }))
vi.mock('@/lib/pusher/client', () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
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

import { EpicGraphPage } from '@/features/epics/components/graph/EpicGraphPage'
import { EpicGraphScreen } from '@/features/epics/components/graph/EpicGraphScreen'
import { epicGraphDraftKey } from '@/features/epics/graph/draft'
import { sampleGraph, sampleLink, sampleNode, sampleWorkbench } from '@/features/epics/graph/sample'
import { projectEdges } from '@/features/epics/graph/project'
import type { EpicGraphDto } from '@/features/epics/graph/types'
import { DEFAULT_GRAPH_VIEW, epicGraphCameraKey, epicGraphViewKey } from '@/features/epics/graph/view-state'
import { EPIC_EDGE_TYPES } from '@/features/epics/components/graph/EpicGraphEdge'
import { createGraphStore, GraphUiContext, type GraphUi } from '@/features/epics/components/graph/graph-store'
import { EpicsContext, type EpicsContextValue } from '@/features/epics/components/EpicsProvider'

const flow = () => mocks.flow as FlowProps
const A = 'task:a'
const B = 'task:b'
const C = 'task:c'

/** Épico com A → B e C solta. */
function smallGraph(): EpicGraphDto {
  const base = sampleGraph(3)
  const root = base.nodes[0]!
  const nodes = [root, sampleNode('a', { title: 'Preparar base' }), sampleNode('b', { title: 'Montar tela', blockers: [{ key: A, label: 'A', message: 'Nenhum PR mergeado encontrado' }] }), sampleNode('c', { title: 'Escrever guia' })]
  return { ...base, nodes, edges: projectEdges(root.key, nodes, [sampleLink(A, B)]) }
}

const mount = (ui: React.ReactElement) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrap = (node: React.ReactElement) => <QueryClientProvider client={client}>{node}</QueryClientProvider>
  const view = render(wrap(ui))
  return { ...view, update: (node: React.ReactElement) => view.rerender(wrap(node)) }
}
const epicsValue = (epics: EpicsContextValue['epics']): EpicsContextValue => ({ epics, byId: new Map(epics.map((epic) => [epic.id, epic])), byColumn: new Map(), blocks: {}, available: new Set() })
const card = (key: string) => document.querySelector<HTMLElement>(`[data-graph-node="${key}"]`)!
const highlight = (key: string) => card(key).closest('[data-highlight]')!.getAttribute('data-highlight')

beforeEach(() => {
  vi.clearAllMocks()
  mocks.search = ''
  mocks.flow = null
  mocks.get.mockReturnValue(new Promise(() => undefined))
  mocks.post.mockResolvedValue({ data: { success: true, data: {} } })
  window.localStorage.clear()
  window.history.replaceState(null, '', '/tarefas/epicos/ope-1')
})
afterEach(() => vi.unstubAllGlobals())

describe('canvas', () => {
  it('desenha a raiz, as entregas e as ligações, com o estado e a ação de cada uma', () => {
    mount(<EpicGraphScreen graph={smallGraph()} />)
    expect(flow().nodes).toHaveLength(4)
    expect(card(B).getAttribute('aria-label')).toContain('Bloqueada')
    expect(within(screen.getByTestId(`rf-node-${A}`)).getByRole('button', { name: 'Iniciar mesa' })).toBeTruthy()
    expect(within(screen.getByTestId(`rf-node-${B}`)).getByRole('button', { name: 'Ver dependências' })).toBeTruthy()
  })

  it('o cartão mostra pré-requisitos resolvidos, desbloqueios, etapa e tempo da mesa', () => {
    const graph = smallGraph()
    const startedAt = new Date(Date.now() - 12 * 60_000).toISOString()
    const nodes = graph.nodes.map((node) => (node.key === C ? { ...node, summary: 'Guia de uso', workbench: sampleWorkbench('implementing', { running: true, runState: 'running', turnStartedAt: startedAt }) } : node))
    mount(<EpicGraphScreen graph={{ ...graph, nodes }} />)
    expect(card(A).getAttribute('aria-label')).toContain('libera 1')
    expect(card(B).getAttribute('aria-label')).toContain('0 de 1 pré-requisitos entregues')
    const busy = within(screen.getByTestId(`rf-node-${C}`))
    expect(busy.getByText('Guia de uso')).toBeTruthy()
    expect(busy.getByText('Executando há 12 min')).toBeTruthy()
    expect(busy.getByRole('progressbar', { name: 'Progresso da mesa' }).getAttribute('aria-valuetext')).toMatch(/^Etapa \d de \d/)
  })

  it('hover destaca a cadeia e esmaece o resto sem recriar os nós', () => {
    mount(<EpicGraphScreen graph={smallGraph()} />)
    const { nodes, edges } = flow()
    fireEvent.mouseEnter(screen.getByTestId(`rf-node-${B}`))
    expect(highlight(B)).toBe('self')
    expect(highlight(A)).not.toBe('dimmed')
    expect(highlight(C)).toBe('dimmed')
    expect(flow().nodes).toBe(nodes)
    fireEvent.mouseLeave(screen.getByTestId(`rf-node-${B}`))
    expect(highlight(C)).toBe('none')
    fireEvent.click(card(A))
    flow().nodes.forEach((node, index) => expect(node).toBe(nodes[index]))
    flow().edges.forEach((edge, index) => expect(edge).toBe(edges[index]))
  })

  it('uma atualização só troca o cartão que mudou e mantém seleção, posições e câmera', () => {
    const graph = smallGraph()
    const { update } = mount(<EpicGraphScreen graph={graph} />)
    fireEvent.click(card(B))
    const before = new Map(flow().nodes.map((node) => [node.id, node]))
    const camera = mocks.fitView.mock.calls.length
    update(<EpicGraphScreen graph={{ ...graph, nodes: graph.nodes.map((node) => (node.key === C ? { ...node, title: 'Guia novo' } : node)) }} />)
    expect(screen.getByText('Guia novo')).toBeTruthy()
    const after = new Map(flow().nodes.map((node) => [node.id, node]))
    expect(after.get(A)).toBe(before.get(A))
    expect(after.get(C)!.position).toEqual(before.get(C)!.position)
    expect(screen.getByRole('complementary')).toBeTruthy()
    expect(mocks.fitView.mock.calls).toHaveLength(camera)
  })

  it('arrastar guarda a posição só no navegador', () => {
    const graph = smallGraph()
    mount(<EpicGraphScreen graph={graph} />)
    const from = flow().nodes.find((node) => node.id === C)!.position
    fireEvent.click(screen.getByTestId(`rf-drag-${C}`))
    const saved = JSON.parse(window.localStorage.getItem(epicGraphViewKey(graph.epic.id))!)
    expect(saved.positions[C]).toEqual({ x: from.x + 40, y: from.y + 10 })
    expect(window.localStorage.getItem(epicGraphDraftKey(graph.epic.id))).toBeNull()
    expect(mocks.put).not.toHaveBeenCalled()
  })

  it('setas andam pelas dependências e o Shift+F10 abre o menu do cartão', () => {
    mount(<EpicGraphScreen graph={smallGraph()} />)
    card(A).focus()
    fireEvent.keyDown(card(A), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(card(B))
    expect(mocks.setCenter).toHaveBeenCalled()
    fireEvent.keyDown(card(B), { key: 'F10', shiftKey: true })
    expect(screen.getByRole('menu')).toBeTruthy()
  })
})

describe('painel e menu', () => {
  it('abre pela seleção, mostra quem bloqueia e navega até o pré-requisito', () => {
    mount(<EpicGraphScreen graph={smallGraph()} />)
    fireEvent.click(within(screen.getByTestId(`rf-node-${B}`)).getByRole('button', { name: 'Ver dependências' }))
    const panel = screen.getByRole('complementary')
    expect(panel.textContent).toContain('Nenhum PR mergeado encontrado')
    fireEvent.click(within(panel).getAllByRole('button', { name: /Preparar base/ })[0]!)
    expect(screen.getByRole('complementary').textContent).toContain('Preparar base')
    expect(card(A).getAttribute('aria-pressed')).toBe('true')
  })

  it('o menu só traz o que vale para o nó: bloqueada não inicia mesa e a raiz não é executável', () => {
    const graph = smallGraph()
    mount(<EpicGraphScreen graph={graph} />)
    fireEvent.click(within(screen.getByTestId(`rf-node-${B}`)).getByRole('button', { name: 'Ações de B' }))
    const items = () => screen.getAllByRole('menuitem').map((item) => item.textContent!.trim())
    expect(items()).toContain('Ver dependências')
    expect(items()).not.toContain('Iniciar mesa')
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    fireEvent.click(within(screen.getByTestId(`rf-node-${graph.nodes[0]!.key}`)).getByRole('button', { name: /^Ações de/ }))
    expect(items()).toContain('Criar tarefa no épico')
    expect(items()).not.toContain('Iniciar mesa')
  })
})

describe('aba Desenvolvimento', () => {
  it('o modelo em uso acompanha a etapa do grafo, sem esperar os detalhes da mesa', async () => {
    const graph = smallGraph()
    const at = (stage: 'planning' | 'implementing') => ({ ...graph, nodes: graph.nodes.map((node) => (node.key === C ? { ...node, workbench: sampleWorkbench(stage) } : node)) })
    const details = { stage: 'planning', runState: 'idle', agenticFlow: 'preview', branch: null, startedAt: '2026-01-01T12:00:00.000Z', turnStartedAt: null, models: { planning: { model: 'modelo-plano' }, implementation: { model: 'modelo-codigo' } } }
    mocks.get.mockImplementation((url: string) => (url.includes('/by-task/') ? Promise.resolve({ data: { success: true, data: details } }) : new Promise(() => undefined)))
    const { update } = mount(<EpicGraphScreen graph={at('planning')} />)
    fireEvent.click(card(C))
    fireEvent.click(screen.getByRole('tab', { name: 'Desenvolvimento' }))
    expect(await screen.findByText('modelo-plano')).toBeTruthy()
    update(<EpicGraphScreen graph={at('implementing')} />)
    expect(screen.getByText('modelo-codigo')).toBeTruthy()
    expect(screen.queryByText('modelo-plano')).toBeNull()
  })
})

describe('raiz e troca de épico', () => {
  it('a raiz edita e sincroniza; concluir só aparece com tudo terminado', async () => {
    const graph = smallGraph()
    const root = graph.nodes[0]!.key
    const { update } = mount(<EpicGraphScreen graph={graph} />)
    const inRoot = () => within(screen.getByTestId(`rf-node-${root}`))
    expect(inRoot().queryByRole('button', { name: 'Concluir épico' })).toBeNull()
    fireEvent.click(inRoot().getByRole('button', { name: 'Sincronizar com o GitHub' }))
    await waitFor(() => expect(mocks.post.mock.calls[0]![0]).toBe(`/epics/${graph.epic.id}/sync`))
    fireEvent.click(inRoot().getByRole('button', { name: 'Nome, cor e ícone' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    update(<EpicGraphScreen graph={{ ...graph, epic: { ...graph.epic, progress: { ...graph.epic.progress, complete: true } } }} />)
    expect(document.querySelector('[aria-label="Concluir épico"]')).toBeTruthy()
  })

  it('o cabeçalho leva ao grafo de outro épico', () => {
    const graph = smallGraph()
    const other = { ...graph.epic, id: 'outro', code: 'OPE-9', title: 'Outro épico' }
    mount(
      <EpicsContext.Provider value={epicsValue([graph.epic, other])}>
        <EpicGraphScreen graph={graph} />
      </EpicsContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Trocar de épico' }))
    fireEvent.click(screen.getByText('Outro épico'))
    expect(mocks.push).toHaveBeenCalledWith('/tarefas/epicos/ope-9')
  })
})

describe('ligação', () => {
  it('a entrega do pré-requisito dispara o pulso uma vez, e não com movimento reduzido', () => {
    const Edge = EPIC_EDGE_TYPES.relation as unknown as React.FC<Record<string, unknown>>
    const edge = smallGraph().edges.find((item) => item.type === 'code_dependency')!
    const draw = (satisfied: boolean, reducedMotion: boolean) => (
      <GraphUiContext.Provider value={{ store, reducedMotion } as unknown as GraphUi}>
        <svg>
          <Edge id="e" sourceX={0} sourceY={0} targetX={10} targetY={10} data={{ edge: { ...edge, satisfied }, redundant: false, rank: 0 }} />
        </svg>
      </GraphUiContext.Provider>
    )
    const store = createGraphStore()
    const { rerender, unmount } = render(draw(false, false))
    expect(screen.queryByTestId('epic-edge-pulse-e')).toBeNull()
    rerender(draw(true, false))
    expect(screen.getByTestId('epic-edge-pulse-e')).toBeTruthy()
    unmount()
    const still = render(draw(false, true))
    still.rerender(draw(true, true))
    expect(screen.queryByTestId('epic-edge-pulse-e')).toBeNull()
  })
})

describe('transferência', () => {
  it('envia o épico de origem que a pessoa confirmou', async () => {
    const graph = smallGraph()
    const other = { ...graph.epic, id: 'outro', code: 'OPE-9', title: 'Outro épico' }
    mount(
      <EpicsContext.Provider value={epicsValue([graph.epic, other])}>
        <EpicGraphScreen graph={graph} />
      </EpicsContext.Provider>,
    )
    fireEvent.click(within(screen.getByTestId(`rf-node-${C}`)).getByRole('button', { name: 'Ações de C' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /^Transferir para outro épico/ }))
    fireEvent.click(screen.getByLabelText('Épico de destino'))
    fireEvent.click(screen.getByText('Outro épico'))
    fireEvent.click(screen.getByRole('button', { name: 'Transferir' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/epics/outro/children', { taskIds: ['c'], transfer: true, origins: { c: graph.epic.id } }))
  })
})

describe('foco e quadro', () => {
  it('o link para uma entrega recolhida abre o grupo e enquadra a entrega', () => {
    const base = smallGraph()
    const nodes = base.nodes.map((node) => (node.key === A || node.key === C ? { ...node, concluded: true, delivered: true } : node))
    const graph = { ...base, nodes, edges: projectEdges(base.nodes[0]!.key, nodes, [sampleLink(A, B, { satisfied: true })]) }
    const viewKey = epicGraphViewKey(graph.epic.id)
    window.localStorage.setItem(viewKey, JSON.stringify({ ...DEFAULT_GRAPH_VIEW, collapseDone: true }))
    const closed = mount(<EpicGraphScreen graph={graph} />)
    expect(card(C)).toBeNull()
    closed.unmount()
    mocks.search = 'tarefa=c'
    window.history.replaceState(null, '', '/tarefas/epicos/ope-1?tarefa=c')
    mount(<EpicGraphScreen graph={graph} />)
    expect(card(C).getAttribute('aria-pressed')).toBe('true')
    expect(mocks.fitView).toHaveBeenCalledWith(expect.objectContaining({ nodes: [{ id: C }] }))
    expect(JSON.parse(window.localStorage.getItem(viewKey)!).collapseDone).toBe(true)
  })

  it('a URL devolve a mesma tarefa e a mesma aba', () => {
    mocks.search = 'tarefa=b&aba=dependencias'
    window.history.replaceState(null, '', '/tarefas/epicos/ope-1?tarefa=b&aba=dependencias')
    mount(<EpicGraphScreen graph={smallGraph()} />)
    expect(card(B).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('tab', { name: 'Dependências' }).getAttribute('aria-selected')).toBe('true')
    expect(mocks.fitView).toHaveBeenCalledWith(expect.objectContaining({ nodes: [{ id: B }] }))
  })

  it('volta à câmera guardada do épico e a ignora quando ela não mostra mais nada', () => {
    const graph = smallGraph()
    const box = { width: 800, height: 600, top: 0, left: 0, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(box as DOMRect)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
    const save = (camera: object) => window.localStorage.setItem(epicGraphCameraKey(graph.epic.id), JSON.stringify(camera))
    save({ x: 10, y: 20, zoom: 0.8 })
    const first = mount(<EpicGraphScreen graph={graph} />)
    expect(mocks.setViewport).toHaveBeenCalledWith({ x: 10, y: 20, zoom: 0.8 })
    first.unmount()
    mocks.setViewport.mockClear()
    const lost = { x: 90_000, y: 90_000, zoom: 0.8 }
    save(lost)
    mount(<EpicGraphScreen graph={graph} />)
    expect(mocks.setViewport).not.toHaveBeenCalledWith(lost)
    vi.restoreAllMocks()
  })

  it('Esc restaura o quadro maximizado', () => {
    mount(<EpicGraphScreen graph={smallGraph()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Maximizar' }))
    expect(screen.getByRole('button', { name: 'Restaurar tamanho' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByRole('button', { name: 'Maximizar' })).toBeTruthy()
  })
})

describe('início da mesa', () => {
  it('confirma antes de abrir e, sem vaga, oferece a fila da central', async () => {
    const central = { id: 'central', projectId: 'amostra', projectName: 'Amostra', config: { enabled: true, columns: { queue: 'todo' }, environment: { publishPreview: false }, models: {} } }
    const settings = { settings: { columns: { queue: 'todo' }, models: {} }, availability: { available: true, reason: null } }
    mocks.get.mockImplementation((url: string) => {
      if (url.includes('/centrals')) return Promise.resolve({ data: { success: true, data: [central] } })
      if (url.includes('/settings')) return Promise.resolve({ data: { success: true, data: settings } })
      if (url.startsWith('/tasks/')) return Promise.resolve({ data: { success: true, data: { id: 'a', code: 'A', agenticFlow: null } } })
      return new Promise(() => undefined)
    })
    mocks.post.mockRejectedValue(Object.assign(new Error('409'), { isAxiosError: true, response: { status: 409, data: { success: false, error: 'Sem vaga', code: 'CENTRAL_BUSY' } } }))
    mount(<EpicGraphScreen graph={smallGraph()} />)
    fireEvent.click(within(screen.getByTestId(`rf-node-${A}`)).getByRole('button', { name: 'Iniciar mesa' }))
    const dialog = screen.getByRole('dialog')
    expect(mocks.post).not.toHaveBeenCalled()
    await waitFor(() => expect(within(dialog).getByText('Amostra')).toBeTruthy())
    fireEvent.click(within(dialog).getByRole('button', { name: 'Iniciar mesa' }))
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Colocar na fila' })).toBeTruthy())
    expect(mocks.post.mock.calls[0]![1]).toMatchObject({ centralId: 'central', taskId: 'a' })
  })
})

describe('edição da estrutura', () => {
  const edit = () => fireEvent.click(screen.getByRole('button', { name: 'Editar estrutura' }))
  const drawn = (source: string, target: string) => flow().edges.some((edge) => edge.source === source && edge.target === target)

  it('ligar A → C explica a regra, entra no rascunho, desfaz e refaz sem gravar', () => {
    mount(<EpicGraphScreen graph={smallGraph()} />)
    edit()
    act(() => flow().onConnect({ source: A, target: C }))
    expect(screen.getByRole('alertdialog').textContent).toContain('C dependerá da conclusão de A')
    fireEvent.click(screen.getByRole('button', { name: 'Incluir no rascunho' }))
    expect(drawn(A, C)).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(drawn(A, C)).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Refazer' }))
    expect(drawn(A, C)).toBe(true)
    expect(mocks.put).not.toHaveBeenCalled()
  })

  it('ligação que sai para uma tarefa de fora não é removida aqui: leva ao épico dela', () => {
    const base = smallGraph()
    const X = 'task:x'
    const outside = sampleNode('x', { kind: 'external', counted: false, epic: { ...base.epic, id: 'outro', code: 'OPE-9' } })
    const nodes = [...base.nodes, outside]
    const graph = { ...base, nodes, edges: projectEdges(base.nodes[0]!.key, nodes, [sampleLink(A, B), sampleLink(A, X)]) }
    mount(<EpicGraphScreen graph={graph} />)
    edit()
    fireEvent.click(card(A))
    fireEvent.click(screen.getByRole('tab', { name: 'Dependências' }))
    const panel = within(screen.getByRole('complementary'))
    expect(panel.queryByRole('button', { name: 'Remover a ligação com X' })).toBeNull()
    expect(panel.getByRole('link', { name: 'Alterar no épico OPE-9' }).getAttribute('href')).toBe('/tarefas/epicos/ope-9?tarefa=x&aba=dependencias')
    fireEvent.click(panel.getByRole('button', { name: 'Remover a ligação com B' }))
    expect(drawn(A, B)).toBe(false)
    expect(drawn(A, X)).toBe(true)
  })

  it('rascunho só de posições é guardado no navegador, sem chamar o servidor', () => {
    const graph = smallGraph()
    mount(<EpicGraphScreen graph={graph} />)
    edit()
    const from = flow().nodes.find((node) => node.id === C)!.position
    fireEvent.click(screen.getByTestId(`rf-drag-${C}`))
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(screen.queryByRole('button', { name: 'Guardar posições' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Refazer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar posições' }))
    expect(screen.queryByRole('region', { name: 'Edição da estrutura' })).toBeNull()
    expect(flow().nodes.find((node) => node.id === C)!.position).toEqual({ x: from.x + 40, y: from.y + 10 })
    expect(JSON.parse(window.localStorage.getItem(epicGraphViewKey(graph.epic.id))!).positions[C]).toEqual({ x: from.x + 40, y: from.y + 10 })
    expect(mocks.put).not.toHaveBeenCalled()
  })

  it('ao salvar, a URL troca a tarefa provisória pelo código e mantém a aba', async () => {
    const graph = smallGraph()
    const saved = { ...graph, nodes: [...graph.nodes, sampleNode('n', { label: 'OPE-300', title: 'Tarefa nova' })] }
    let current = graph
    mocks.get.mockImplementation((url: string) => (url.endsWith('/graph') ? Promise.resolve({ data: { success: true, data: current } }) : new Promise(() => undefined)))
    mocks.put.mockImplementation((_url: string, body: { key: string }) => {
      current = saved
      return Promise.resolve({ data: { success: true, data: { key: body.key, kind: 'structure', status: 'done', epicTaskId: graph.epic.id, epicCode: graph.epic.code, items: [{ key: 'child:n1', label: 'Tarefa nova', status: 'done', taskId: 'n', error: null }], error: null, running: false } } })
    })
    window.localStorage.setItem(epicGraphDraftKey(graph.epic.id), JSON.stringify({ revision: graph.structureRevision, operations: [{ type: 'create', id: 'n1', title: 'Tarefa nova', projectId: null, after: null }], cursor: 1, operationKey: null }))
    mocks.search = 'tarefa=draft:n1&aba=dependencias'
    window.history.replaceState(null, '', `/tarefas/epicos/ope-1?${mocks.search}`)
    mount(<EpicGraphPage epicId={graph.epic.id} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Revisar e salvar' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Salvar estrutura' }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('tarefa')).toBe('ope-300'))
    expect(new URLSearchParams(window.location.search).get('aba')).toBe('dependencias')
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Edição da estrutura' })).toBeNull())
  })

  it('recusa na hora a ligação que fecha um ciclo', () => {
    mount(<EpicGraphScreen graph={smallGraph()} />)
    edit()
    act(() => flow().onConnect({ source: B, target: A }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(drawn(B, A)).toBe(false)
    expect(screen.getByRole('region', { name: 'Edição da estrutura' }).textContent).not.toContain('1 mudança')
  })

  it('revisa o impacto e envia o resultado com a revisão lida e a chave de idempotência', async () => {
    mocks.put.mockReturnValue(new Promise(() => undefined))
    const graph = smallGraph()
    mount(<EpicGraphScreen graph={graph} />)
    edit()
    act(() => flow().onConnect({ source: A, target: C }))
    fireEvent.click(screen.getByRole('button', { name: 'Incluir no rascunho' }))
    fireEvent.click(screen.getByRole('button', { name: 'Revisar e salvar' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Salvar estrutura' }))
    await waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(1))
    const [url, body] = mocks.put.mock.calls[0]!
    expect(url).toBe(`/epics/${graph.epic.id}/structure`)
    expect(body).toMatchObject({ revision: graph.structureRevision })
    expect(JSON.stringify(body)).not.toContain('position')
    expect(screen.getByText(/Salvando a estrutura/)).toBeTruthy()
  })
})

describe('celular', () => {
  it('alterna para a lista e abre o painel em folha de baixo', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    mount(<EpicGraphScreen graph={smallGraph()} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Lista' }))
    expect(screen.queryByTestId('rf')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Montar tela/ }))
    expect(screen.getByRole('dialog').textContent).toContain('Montar tela')
  })
})

describe('página', () => {
  it('mostra o erro com nova tentativa e mede a falha', async () => {
    mocks.get.mockRejectedValue(new Error('rede'))
    const { unmount } = mount(<EpicGraphPage epicId="e1" />)
    await waitFor(() => expect(screen.getByRole('button', { name: /Tentar novamente/ })).toBeTruthy())
    unmount()
    expect(mocks.post).toHaveBeenCalledWith('/epics/graph-metrics', { metrics: [expect.objectContaining({ operation: 'epic_graph.load', outcome: 'error' })] })
  })

  it('carrega e mede o tempo até o grafo ficar interativo, sem conteúdo da tarefa', async () => {
    const graph = smallGraph()
    mocks.get.mockImplementation((url: string) => (url.endsWith('/graph') ? Promise.resolve({ data: { success: true, data: graph } }) : new Promise(() => undefined)))
    const { unmount } = mount(<EpicGraphPage epicId={graph.epic.id} />)
    await waitFor(() => expect(flow()?.nodes).toHaveLength(4))
    unmount()
    const sent = mocks.post.mock.calls.find(([url]) => url === '/epics/graph-metrics')![1].metrics
    expect(sent).toContainEqual(expect.objectContaining({ operation: 'epic_graph.load', outcome: 'ok', nodes: 4 }))
    expect(JSON.stringify(sent)).not.toContain('Preparar')
  })

  it.each([25, 50, 100])('abre um épico com %i tarefas calculando o layout uma vez', (count) => {
    const onRelayout = vi.fn()
    const graph = sampleGraph(count)
    const { update } = mount(<EpicGraphScreen graph={graph} onRelayout={onRelayout} />)
    expect(flow().nodes.length).toBeGreaterThan(count)
    update(<EpicGraphScreen graph={{ ...graph, nodes: graph.nodes.map((node) => ({ ...node, title: `${node.title}!` })) }} onRelayout={onRelayout} />)
    expect(onRelayout).toHaveBeenCalledTimes(1)
  })
})
