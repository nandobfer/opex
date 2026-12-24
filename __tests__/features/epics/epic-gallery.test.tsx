/** @vitest-environment happy-dom */

import React from 'react'
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  get: vi.fn(),
  handlers: new Map<string, Set<() => void>>(),
  released: 0,
}))

vi.mock('framer-motion', async () => (await import('../../helpers/framer-motion')).framerMotionMock())
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }))
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), api: { get: mocks.get } }))
vi.mock('@/lib/pusher/client', () => ({
  isPusherClientAvailable: () => true,
  acquireChannel: () => ({
    bind: (event: string, handler: () => void) => mocks.handlers.set(event, (mocks.handlers.get(event) ?? new Set()).add(handler)),
    unbind: (event: string, handler: () => void) => mocks.handlers.get(event)?.delete(handler),
  }),
  releaseChannel: () => void mocks.released++,
}))

import { TaskViewSwitch } from '@/features/tasks/components/TaskViewSwitch'
import { TASK_VIEW_MODES } from '@/features/tasks/constants'
import { EpicRootCard } from '@/features/epics/components/board/EpicRootCard'
import { EpicGallery } from '@/features/epics/components/gallery/EpicGallery'
import { miniViewBox } from '@/features/epics/components/gallery/EpicMiniGraph'
import { epicGraphPath } from '@/features/epics/constants'
import { DEFAULT_GALLERY_FILTERS, filterGallery } from '@/features/epics/gallery-filters'
import { miniGraph } from '@/features/epics/graph/project'
import { sampleGraph } from '@/features/epics/graph/sample'
import type { EpicGalleryItemDto } from '@/features/epics/graph/types'
import { AGENTIC_UPDATED_EVENT } from '@/features/agentic/constants'
import { GRAPH_REFRESH_WINDOW_MS, useEpicGraphRealtime } from '@/features/epics/hooks/useEpicGraph'

const item = (id: string, change: Partial<EpicGalleryItemDto> = {}): EpicGalleryItemDto => {
  const graph = sampleGraph(8)
  return { ...graph.epic, id, code: `OPE-${id}`, title: `Épico ${id}`, attention: 2, lastActivityAt: '2026-01-01T12:00:00.000Z', graph: miniGraph(graph.nodes, graph.edges), ...change }
}

const wrapper = (client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) =>
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }

const serve = (items: EpicGalleryItemDto[]) => mocks.get.mockResolvedValue({ data: { success: true, data: { items, fetchedAt: '2026-01-01T12:00:00.000Z' } } })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.handlers.clear()
  mocks.released = 0
  window.localStorage.clear()
})

describe('filtros da galeria', () => {
  const items = [
    item('1', { title: 'Pagamentos', lastActivityAt: '2026-01-01T00:00:00.000Z' }),
    item('2', { title: 'Relatórios', projectId: 'outro', lastActivityAt: '2026-01-03T00:00:00.000Z' }),
    item('3', { title: 'Antigo', status: 'concluded', lastActivityAt: null }),
  ]
  const codes = (change: Partial<typeof DEFAULT_GALLERY_FILTERS>) => filterGallery(items, { ...DEFAULT_GALLERY_FILTERS, ...change }).map((epic) => epic.code)

  it('padrão mostra os em andamento, do mais recente para o mais antigo', () => {
    expect(codes({})).toEqual(['OPE-2', 'OPE-1'])
    expect(codes({ status: 'all' })).toEqual(['OPE-2', 'OPE-1', 'OPE-3'])
  })

  it('combina repositório e situação, e a busca aceita código ou título com erro', () => {
    expect(codes({ projects: ['outro'] })).toEqual(['OPE-2'])
    expect(codes({ search: 'ope-1' })).toEqual(['OPE-1'])
    expect(codes({ search: 'pagamntos' })).toEqual(['OPE-1'])
    expect(codes({ search: 'antigo' })).toEqual([])
  })
})

describe('EpicGallery', () => {
  it('cartão com miniatura real, progresso, contadores e link para o grafo', async () => {
    serve([item('271')])
    render(<EpicGallery />, { wrapper: wrapper() })
    const card = await screen.findByTestId('epic-gallery-271')
    expect(within(card).getByRole('link', { name: 'Épico 271' }).getAttribute('href')).toBe('/tarefas/epicos/ope-271')
    // Raiz, oito entregas e a externa.
    expect(card.querySelectorAll('rect[data-kind]')).toHaveLength(10)
    expect(card.querySelectorAll('rect[data-kind="external"]')).toHaveLength(1)
    expect(within(card).getByText('esperam você')).toBeTruthy()
    expect(within(card).getByText(/8 tarefas/)).toBeTruthy()
  })

  it('sem épicos convida a criar; com filtro vazio oferece limpar', async () => {
    serve([])
    const { unmount } = render(<EpicGallery />, { wrapper: wrapper() })
    fireEvent.click(await screen.findByRole('button', { name: 'Novo épico' }))
    expect(mocks.push).toHaveBeenCalledWith('/tarefas/epicos/novo')
    unmount()

    serve([item('1')])
    window.localStorage.setItem('opex:epic-gallery-filters:v1', JSON.stringify({ search: 'zzzzzz' }))
    render(<EpicGallery />, { wrapper: wrapper() })
    const empty = (await screen.findByText('Nenhum épico com estes filtros')).closest('div')!
    fireEvent.click(within(empty.parentElement!).getAllByRole('button', { name: 'Limpar filtros' }).at(-1)!)
    expect(await screen.findByTestId('epic-gallery-1')).toBeTruthy()
  })

  it('falha na leitura mostra o erro com nova tentativa', async () => {
    mocks.get.mockRejectedValue(new Error('fora do ar'))
    render(<EpicGallery />, { wrapper: wrapper() })
    expect(await screen.findByText('Não foi possível carregar os épicos')).toBeTruthy()
    serve([item('1')])
    fireEvent.click(screen.getByRole('button', { name: /Tentar novamente/ }))
    expect(await screen.findByTestId('epic-gallery-1')).toBeTruthy()
  })

  it('épico pequeno não é esticado na miniatura', () => {
    const box = miniViewBox(new Map([['a', { x: 0, y: 0, width: 32, height: 16 }]]))
    expect(box.width).toBe(420)
    expect(box.x + box.width / 2).toBe(16)
  })
})

describe('tempo real', () => {
  it('uma rajada de eventos gera uma leitura por janela e a saída solta o canal', () => {
    vi.useFakeTimers()
    try {
      const client = new QueryClient()
      const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue()
      const { unmount } = renderHook(() => useEpicGraphRealtime(), { wrapper: wrapper(client) })
      const fire = () => act(() => mocks.handlers.forEach((set) => set.forEach((handler) => handler())))
      fire()
      vi.advanceTimersByTime(GRAPH_REFRESH_WINDOW_MS / 2)
      fire()
      expect(invalidate).not.toHaveBeenCalled()
      vi.advanceTimersByTime(GRAPH_REFRESH_WINDOW_MS / 2)
      // Galeria, grafo, execução, indicadores e a mesa aberta no painel, uma vez cada.
      expect(invalidate).toHaveBeenCalledTimes(5)
      invalidate.mockClear()
      act(() => mocks.handlers.get(AGENTIC_UPDATED_EVENT)!.forEach((handler) => handler({ workbenchId: 'm1', taskId: 't1' })))
      vi.advanceTimersByTime(GRAPH_REFRESH_WINDOW_MS)
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['agentic', 'workbench', 't1'] })
      unmount()
      expect(mocks.released).toBe(1)
      expect([...mocks.handlers.values()].every((set) => set.size === 0)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('entradas', () => {
  it('"Épicos" só aparece onde é pedido (o portal usa o padrão)', () => {
    const { rerender } = render(<TaskViewSwitch value="kanban" onChange={vi.fn()} />)
    expect(screen.getAllByRole('radio').map((option) => option.textContent)).toEqual(['Kanban', 'Tabela'])
    rerender(<TaskViewSwitch value="kanban" onChange={vi.fn()} modes={TASK_VIEW_MODES} />)
    expect(screen.getAllByRole('radio').map((option) => option.textContent)).toEqual(['Kanban', 'Tabela', 'Épicos'])
  })

  it('card do quadro abre a tarefa e tem atalho próprio para o grafo, sem link dentro de link', () => {
    render(<EpicRootCard epic={item('271')} />)
    expect(screen.getByRole('link', { name: /Abrir o épico/ }).getAttribute('href')).toBe('/tarefas/ope-271')
    const graph = screen.getByRole('link', { name: 'Ver o grafo do épico OPE-271' })
    expect(graph.getAttribute('href')).toBe('/tarefas/epicos/ope-271')
    expect(graph.parentElement!.closest('a')).toBeNull()
  })

  it('o link do grafo leva a tarefa e a aba', () => {
    expect(epicGraphPath({ code: 'OPE-271' }, { task: 'OPE-273', tab: 'dependencias' })).toBe('/tarefas/epicos/ope-271?tarefa=ope-273&aba=dependencias')
  })
})
