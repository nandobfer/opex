/** @vitest-environment happy-dom */

import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { pluginTestEntry, pluginTestRuntime, resetPluginTestRuntime } from '../../helpers/plugins'
import type { TaskDetailDto } from '@/features/tasks/types'

vi.mock('framer-motion', async () => (await import('../../helpers/framer-motion')).framerMotionMock())
// Slots de plugin (OPE-172): sem plugins vigentes, o slot não renderiza nada.
vi.mock('@/features/plugins/hooks/usePlugins', async () => (await import('../../helpers/plugins')).pluginHooksMock())
vi.mock('@/features/plugins/client/PluginContribution', async () => (await import('../../helpers/plugins')).pluginContributionMock())
vi.mock('@/components/ui/markdown', () => ({ Markdown: ({ children }: { children: string }) => <div data-testid="markdown">{children}</div> }))
vi.mock('@/features/tasks/hooks/useTasks', () => ({ useAddComment: () => ({ mutateAsync: vi.fn(), isPending: false }) }))
vi.mock('@/features/tasks/attachments/hooks', () => ({
  useOwnerAttachmentClient: () => ({}),
  useTaskDescriptionUploads: () => ({ media: { enqueue: vi.fn(), items: [], retry: vi.fn(), cancel: vi.fn(), dismiss: vi.fn() }, active: 0 }),
}))

import { TaskDetailTabs, type TaskDetailTabId } from '@/features/tasks/components/detail/TaskDetailTabs'

const task = (overrides: Partial<TaskDetailDto> = {}): TaskDetailDto => ({
  id: 'a'.repeat(24),
  code: 'OPX-1',
  columnId: 'todo',
  order: 0,
  title: 'Tarefa',
  summary: null,
  taskType: 'feature',
  priority: 'medium',
  archived: false,
  project: null,
  createdAt: null,
  updatedAt: null,
  description: null,
  technicalSpec: null,
  comments: [],
  history: [],
  timeLogs: [],
  totalTimeLogged: 0,
  attachmentsCount: 0,
  ...overrides,
})

/** Como a página usa as abas: controladas pelo pai, para preservar a aba ao alternar edição/visão. */
function Harness({ task: value }: { task: TaskDetailDto }) {
  const [tab, setTab] = useState<TaskDetailTabId>('description')
  return <TaskDetailTabs task={value} value={tab} onValueChange={setTab} />
}

describe('TaskDetailTabs', () => {
  it('abre na descrição e lista as seções (descrição, especificação, anexos, comentários, histórico, horas)', () => {
    render(<Harness task={task({ description: 'Corpo' })} />)
    const tabs = screen.getAllByRole('tab').map((el) => el.textContent)
    expect(tabs).toEqual(['Descrição', 'Especificação técnica', 'Anexos', 'Comentários', 'Histórico', 'Horas'])
    expect(screen.getByTestId('markdown').textContent).toBe('Corpo')
  })

  it('aba extra só existe quando a página do dono a passa; o portal usa as mesmas abas sem ela', () => {
    const props = { task: task(), onValueChange: vi.fn() }
    const extraTabs = [{ id: 'observability' as const, label: 'Observabilidade', content: <p>Conteúdo extra</p> }]
    const { rerender } = render(<TaskDetailTabs {...props} value="observability" extraTabs={extraTabs} />)
    expect(screen.getByRole('tab', { name: 'Observabilidade' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('Conteúdo extra')).toBeTruthy()
    rerender(<TaskDetailTabs {...props} value="description" />)
    expect(screen.queryByRole('tab', { name: 'Observabilidade' })).toBeNull()
  })

  it('mostra o contador de anexos na aba', () => {
    render(<Harness task={task({ description: 'Corpo', attachmentsCount: 3 })} />)
    const tab = screen.getByRole('tab', { name: /Anexos/ })
    expect(tab.textContent).toBe('Anexos3')
  })

  it('a lista de abas rola na horizontal sem criar barra de scroll vertical', () => {
    render(<Harness task={task({ description: 'Corpo' })} />)
    const list = screen.getByRole('tablist', { name: 'Seções da tarefa' })
    expect(list.className).toContain('overflow-x-auto')
    expect(list.className).toContain('overflow-y-hidden')
    expect(list.className).not.toMatch(/overflow-y-auto/)
  })

  it('esmaece só a borda com abas escondidas e deixa abrir a última (Horas)', () => {
    render(<Harness task={task({ description: 'Corpo' })} />)
    const list = screen.getByRole('tablist', { name: 'Seções da tarefa' })
    expect(screen.queryByTestId('tabs-fade-end')).toBeNull()
    Object.defineProperties(list, { clientWidth: { configurable: true, value: 280 }, scrollWidth: { configurable: true, value: 560 } })
    fireEvent.scroll(list)
    expect(screen.queryByTestId('tabs-fade-start')).toBeNull()
    expect(screen.getByTestId('tabs-fade-end').classList.contains('lg:hidden')).toBe(true)

    list.scrollLeft = 280
    fireEvent.scroll(list)
    expect(screen.getByTestId('tabs-fade-start')).toBeTruthy()
    expect(screen.queryByTestId('tabs-fade-end')).toBeNull()

    const last = screen.getByRole('tab', { name: 'Horas' })
    expect(last.classList.contains('shrink-0')).toBe(true)
    fireEvent.click(last)
    expect(last.getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(last.id)
    expect(screen.getByText('Nenhuma hora apontada.')).toBeTruthy()
  })

  it('tocar na aba já selecionada a traz inteira de volta, sem trocar de aba', () => {
    const onValueChange = vi.fn()
    render(<TaskDetailTabs task={task({ description: 'Corpo' })} value="description" onValueChange={onValueChange} />)
    const list = screen.getByRole('tablist', { name: 'Seções da tarefa' })
    const active = screen.getByRole('tab', { name: 'Descrição' })
    const scrollTo = vi.fn()
    Object.defineProperties(list, { clientWidth: { configurable: true, value: 280 }, scrollTo: { configurable: true, value: scrollTo } })
    Object.defineProperties(active, { offsetLeft: { configurable: true, value: 0 }, offsetWidth: { configurable: true, value: 90 } })
    list.scrollLeft = 60
    fireEvent.click(active)
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ left: 0, behavior: 'auto' })
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('ao abrir Comentários renderiza o formulário sem estourar o número de hooks (regressão React #310)', () => {
    const commented = task({ description: 'Corpo', comments: [{ id: 'c1', content: 'Primeiro comentário', body: 'Primeiro comentário', lineRef: null, authorType: 'owner', authorName: 'Dono', createdAt: null }] })
    render(<Harness task={commented} />)
    fireEvent.click(screen.getByRole('tab', { name: /Comentários/ }))
    expect(screen.getByLabelText('Novo comentário')).toBeTruthy()
    expect(screen.getByTestId('markdown').textContent).toBe('Primeiro comentário')
  })

  it('a especificação técnica tem aba própria', () => {
    render(<Harness task={task({ technicalSpec: 'Detalhes técnicos' })} />)
    fireEvent.click(screen.getByRole('tab', { name: /Especificação técnica/ }))
    expect(screen.getByTestId('markdown').textContent).toBe('Detalhes técnicos')
  })

  it('renderiza o slot do refinamento abaixo da especificação na aba ativa', () => {
    render(<TaskDetailTabs task={task({ technicalSpec: 'Detalhes técnicos' })} value="spec" onValueChange={vi.fn()} specSlot={<div data-testid="spec-slot">Painel do refinamento</div>} />)
    const panel = screen.getByTestId('spec-slot').parentElement
    const content = panel?.textContent ?? ''
    expect(content).toContain('Painel do refinamento')
    expect(content.indexOf('Detalhes técnicos')).toBeLessThan(content.indexOf('Painel do refinamento'))
  })

  it('não renderiza o slot do refinamento fora da aba de especificação', () => {
    render(<TaskDetailTabs task={task({ description: 'Corpo' })} value="description" onValueChange={vi.fn()} specSlot={<div data-testid="spec-slot" />} />)
    expect(screen.queryByTestId('spec-slot')).toBeNull()
  })
})

describe('TaskDetailTabs: aba de plugin (task.panel, OPE-172)', () => {
  afterEach(resetPluginTestRuntime)
  it('a aba do plugin aparece com o title do slot e monta o componente com a tarefa', () => {
    pluginTestRuntime.plugins = [pluginTestEntry('task.panel')]
    render(<Harness task={task({ description: 'Corpo' })} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Aba do relógio' }))
    const panel = document.querySelector('[data-plugin-contribution="relogio:Widget"]')
    expect(JSON.parse(panel?.getAttribute('data-props') ?? 'null')).toMatchObject({ task: { id: expect.any(String) } })
  })
})
