/** @vitest-environment happy-dom */

import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Bot } from 'lucide-react'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * OPE-254: no celular, a linha de ações do cabeçalho do agente rotineiro era cortada (o `<main>` esconde o que
 * transborda). Com `menuActions`, a linha só aparece quando cabe na coluna do título (container query) e, senão,
 * um menu "⋯" traz Configurar, Clonar, Pausar/Retomar, Conversar e Executar agora, com o motivo da desligada.
 *
 * O happy-dom não carrega o CSS nem mede largura: aqui se confere a estrutura e as classes; qual apresentação aparece
 * em cada largura (375 px, 640–780 px, 1024 px com a sidebar aberta e recolhida, agente pausado com título longo) é
 * conferência na prévia, pendente.
 */

const mocks = vi.hoisted(() => ({
  agents: [] as unknown[],
  push: vi.fn(),
  replace: vi.fn(),
  statusMutate: vi.fn(),
  /** Instância da mutação com pedido pendente (1 = a primeira criada na renderização: a da página, usada pelo menu). */
  pendingInstance: 0,
  instances: 0,
}))

vi.mock('@/hooks/useInstanceInfo', () => ({ useInstanceInfo: () => ({ data: undefined }) }))
vi.mock('@/features/routine-agents/components/chat/RoutineChatColumn', () => ({
  useRoutineChatCollapsed: () => ({ collapsed: false, setCollapsed: () => {} }),
  RoutineChatColumn: () => <aside data-testid="routine-chat" />,
}))
vi.mock('framer-motion', () => framerMotionMock())
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, replace: mocks.replace }), useSearchParams: () => new URLSearchParams(window.location.search), usePathname: () => window.location.pathname }))
vi.mock('@/features/routine-agents/hooks/useRoutineRealtime', () => ({ useRoutineRealtime: () => {} }))
vi.mock('@/features/routine-agents/hooks/useRoutineAgents', () => ({
  useRoutineAgent: (id: string | null) => ({ data: id ? mocks.agents.find((agent) => (agent as { id: string }).id === id) : undefined, isLoading: false, isError: false, refetch: vi.fn() }),
  // Uma instância da mutação por chamada do hook, como no TanStack Query: conta quantas a página cria.
  useRoutineAgentStatus: () => {
    const [instance] = useState(() => ++mocks.instances)
    return { mutate: mocks.statusMutate, isPending: instance === mocks.pendingInstance }
  },
  useRoutineClonePreview: () => ({ data: { suggestedName: 'Indexador 2', takenNameKeys: ['indexador'], secretNames: [] }, isLoading: false, isError: false, refetch: vi.fn() }),
  useCloneRoutineAgent: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('@/features/routine-agents/hooks/useRoutineRuns', () => ({
  useRoutineAgentsMetrics: () => ({ data: {}, isLoading: false, isError: false, refetch: vi.fn() }),
  useTriggerRoutineRun: () => ({ mutate: vi.fn(), isPending: false }),
  useRoutineRuns: () => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() }),
  useCancelRoutineRun: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('@/features/routine-agents/components/editor/RoutineAgentEditor', () => ({
  RoutineAgentEditor: ({ open }: { open: boolean }) => (open ? <div role="dialog" aria-label="Editor do agente" /> : null),
}))
vi.mock('@/features/routine-agents/components/page/secrets/RoutineSecretsTab', () => ({ RoutineSecretsTab: () => <div>segredos</div> }))
vi.mock('@/features/routine-agents/components/transfer/RoutineExportDialog', () => ({
  RoutineExportDialog: ({ open, initialIds }: { open: boolean; initialIds: string[] }) => (open ? <div role="dialog" aria-label="Exportar agentes rotineiros">marcados: {initialIds.join(',')}</div> : null),
}))
vi.mock('@/features/routine-agents/components/page/RoutineOverviewTab', () => ({ RoutineOverviewTab: () => <div>visão geral</div> }))
vi.mock('@/features/routine-agents/hooks/useRoutineMurals', () => ({ useRoutineMurals: () => ({ data: [], isLoading: false, isError: false }) }))

import { RoutineAgentPage } from '@/features/routine-agents/components/page/RoutineAgentPage'
import { RoutineAgentPageSkeleton } from '@/features/routine-agents/components/page/RoutineOverviewLayout'
import { AgentPageHeader } from '@/components/list/AgentPageHeader'
import { AGENT_HEADER_INLINE_ACTIONS, AGENT_HEADER_MENU_TITLE, AGENT_HEADER_MENU_TRIGGER } from '@/components/list/agent-page-header-layout'
import { routineHeaderMenuItems } from '@/features/routine-agents/header-menu'
import { CLONE_NAME_PENDING_REASON } from '@/features/routine-agents/clone'
import { EMPTY_ROUTINE_LIMITS } from '@/features/routine-agents/schemas'
import type { RoutineAgentDto } from '@/features/routine-agents/types'

const agent = (id: string, extra: Partial<RoutineAgentDto> = {}): RoutineAgentDto => ({
  id,
  name: id,
  title: `Agente ${id}`,
  generated: { name: false, objective: false },
  slug: id.toLowerCase(),
  objective: `Objetivo do ${id}`,
  instructions: '',
  engine: 'opex',
  opex: { provider: 'anthropic', model: 'claude', variant: null, enabledTools: [], enabledMcpServers: [] },
  opencode: { model: 'a/b', variant: null, agent: null, enabledMcps: [] },
  confirmIrreversible: false,
  limits: EMPTY_ROUTINE_LIMITS,
  triggers: [],
  schedule: [],
  status: 'active',
  provisioning: { status: 'ok', error: null, at: null, channels: [], extras: [], blocked: [], warnings: [], steps: { agent: true, token: true, channels: true, extras: true, workdir: true } },
  webhookEnabled: false,
  workdir: null,
  engramindAgent: `opex/rotineiro-${id}`,
  channel: `agentes/rotineiros/${id}`,
  lastRun: null,
  nextFireAt: null,
  activeRuns: 0,
  clonedFrom: null,
  missingSecrets: [],
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  ...extra,
})

const classesOf = (value: string) => value.split(' ')
const openMenu = (title = 'Agente Indexador') => fireEvent.pointerDown(screen.getByRole('button', { name: `Mais ações do ${title}` }), { button: 0, pointerType: 'mouse' })
const menuItems = () => within(screen.getByRole('menu')).getAllByRole('menuitem')
const menuItem = (name: RegExp) => within(screen.getByRole('menu')).getByRole('menuitem', { name })
const renderPage = (id = 'Indexador') => {
  window.history.replaceState(null, '', `/agentes-rotineiros/${id}`)
  return render(<RoutineAgentPage id={id} />)
}

beforeEach(() => {
  mocks.agents = [agent('Indexador')]
  mocks.statusMutate.mockReset()
  mocks.pendingInstance = 0
  mocks.instances = 0
  mocks.push.mockReset()
})
afterEach(() => cleanup())

describe('OPE-254: cabeçalho do agente rotineiro com o menu de ações', () => {
  it('regressão: a linha de botões só aparece quando cabe na coluna do título; senão, o gatilho do menu', () => {
    renderPage()
    const actions = screen.getByTestId('agent-page-actions')
    for (const name of classesOf(AGENT_HEADER_INLINE_ACTIONS)) expect(actions.classList.contains(name)).toBe(true)
    expect(actions.classList.contains('flex-nowrap')).toBe(true)
    const trigger = screen.getByRole('button', { name: 'Mais ações do Agente Indexador' })
    for (const name of classesOf(AGENT_HEADER_MENU_TRIGGER)) expect(trigger.classList.contains(name)).toBe(true)
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    // A coluna do título é o contêiner da consulta e contém a linha e o gatilho.
    const column = actions.closest('.\\@container')!
    expect(column).toBeTruthy()
    expect(column.contains(trigger)).toBe(true)
  })

  it('o menu traz Configurar e as mesmas ações, na ordem da linha', () => {
    renderPage()
    openMenu()
    expect(menuItems().map((item) => item.textContent)).toEqual(['Configurar', 'Clonar', 'Exportar', 'Pausar', 'Conversar', 'Executar agora'])
  })

  it('OPE-257: Exportar do menu abre o diálogo com este agente já marcado', async () => {
    renderPage()
    openMenu()
    fireEvent.click(menuItem(/Exportar/))
    expect((await screen.findByRole('dialog', { name: 'Exportar agentes rotineiros' })).textContent).toContain('marcados: Indexador')
  })

  it('Configurar abre o editor na própria página (?configurar=1)', async () => {
    renderPage()
    openMenu()
    fireEvent.click(menuItem(/Configurar/))
    expect(await screen.findByRole('dialog', { name: 'Editor do agente' })).toBeTruthy()
    expect(window.location.search).toContain('configurar=1')
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('Clonar abre o diálogo de clone', async () => {
    renderPage()
    openMenu()
    fireEvent.click(menuItem(/Clonar/))
    expect(((await screen.findByLabelText('Nome do agente novo')) as HTMLInputElement).value).toBe('Indexador 2')
  })

  it('Pausar aplica o status; o agente pausado mostra Retomar', () => {
    renderPage()
    openMenu()
    fireEvent.click(menuItem(/^Pausar/))
    expect(mocks.statusMutate).toHaveBeenCalledWith({ id: 'Indexador', action: 'pause' })
    cleanup()
    mocks.agents = [agent('Parado', { status: 'paused' })]
    renderPage('Parado')
    openMenu('Agente Parado')
    fireEvent.click(menuItem(/^Retomar/))
    expect(mocks.statusMutate).toHaveBeenCalledWith({ id: 'Parado', action: 'resume' })
  })

  it('regressão (F3): botão da linha e item do menu usam a mesma ação; com Pausar pendente pelo menu, nenhum dos dois dispara', () => {
    // A mutação pendente é a da página (a do menu): o botão da linha, ao aparecer, não pode estar ocioso.
    mocks.pendingInstance = 1
    renderPage()
    expect(screen.getByRole('button', { name: 'Pausar o Agente Indexador' }).hasAttribute('disabled')).toBe(true)
    openMenu()
    expect(menuItem(/^Pausar/).hasAttribute('data-disabled')).toBe(true)
  })

  it('regressão (F2): no modo com menu, o título quebra até palavra sem espaço e ocupa o resto da linha', () => {
    const title = 'MonitoramentoAutomaticoDeDisponibilidadeDosServicosDeProducao'
    mocks.agents = [agent('Longo', { title })]
    renderPage('Longo')
    const heading = screen.getByRole('heading', { name: title })
    for (const name of classesOf(AGENT_HEADER_MENU_TITLE)) expect(heading.classList.contains(name)).toBe(true)
    expect(heading.classList.contains('min-w-0')).toBe(true)
  })

  it('Conversar vai para a Visão geral com a conversa', () => {
    window.history.replaceState(null, '', '/agentes-rotineiros/Indexador?aba=segredos')
    render(<RoutineAgentPage id="Indexador" />)
    expect(screen.queryByTestId('routine-chat')).toBeNull()
    openMenu()
    fireEvent.click(menuItem(/Conversar/))
    expect(screen.getByTestId('routine-chat')).toBeTruthy()
  })

  it('Executar agora abre o diálogo de execução', async () => {
    renderPage()
    openMenu()
    fireEvent.click(menuItem(/Executar agora/))
    const dialog = await screen.findByRole('dialog', { name: 'Executar agora' })
    expect(within(dialog).getByLabelText('Solicitação desta execução (opcional)')).toBeTruthy()
  })

  it('ação indisponível fica desativada com o motivo escrito no menu', () => {
    mocks.agents = [agent('Parado', { status: 'paused', name: '' })]
    renderPage('Parado')
    openMenu('Agente Parado')
    const run = menuItem(/Executar agora/)
    expect(run.hasAttribute('data-disabled')).toBe(true)
    expect(run.textContent).toContain('Retome o agente para executar')
    expect(menuItem(/Conversar/).textContent).toContain('Retome o agente para conversar')
    const clone = menuItem(/Clonar/)
    expect(clone.hasAttribute('data-disabled')).toBe(true)
    expect(clone.textContent).toContain(CLONE_NAME_PENDING_REASON)
  })

  it('sem menuActions o cabeçalho não muda (páginas do catálogo): sem gatilho, linha sempre visível', () => {
    render(
      <AgentPageHeader icon={Bot} title="Agente X" description="d" settingsHref="/integracoes/ia">
        <button type="button">Outra</button>
      </AgentPageHeader>,
    )
    expect(screen.queryByRole('button', { name: /Mais ações/ })).toBeNull()
    const actions = screen.getByTestId('agent-page-actions')
    expect(actions.classList.contains('flex')).toBe(true)
    expect(actions.classList.contains('hidden')).toBe(false)
    expect(actions.closest('.\\@container')).toBeNull()
  })

  it('com settingsHref, Configurar do menu é o link da integração', () => {
    render(<AgentPageHeader icon={Bot} title="Agente X" description="d" settingsHref="/integracoes/ia?aba=x" menuActions={[]} />)
    openMenu('Agente X')
    expect(within(screen.getByRole('menu')).getByRole('menuitem', { name: /Configurar/ }).getAttribute('href')).toBe('/integracoes/ia?aba=x')
  })

  it('o skeleton tem as 6 ações em linha (inclui Exportar, OPE-257) e o gatilho do menu, com as classes do cabeçalho', () => {
    render(<RoutineAgentPageSkeleton />)
    const row = screen.getByTestId('routine-page-actions-skeleton')
    expect(row.children).toHaveLength(6)
    for (const name of classesOf(AGENT_HEADER_INLINE_ACTIONS)) expect(row.classList.contains(name)).toBe(true)
    const trigger = screen.getByTestId('routine-page-menu-skeleton')
    for (const name of classesOf(AGENT_HEADER_MENU_TRIGGER)) expect(trigger.classList.contains(name)).toBe(true)
  })
})

describe('OPE-254: itens do menu (função pura)', () => {
  const base = { name: 'Indexador', pause: { paused: false, pending: false }, chatDisabledReason: null, runDisabledReason: null, onClone: vi.fn(), onExport: vi.fn(), onTogglePause: vi.fn(), onChat: vi.fn(), onRun: vi.fn() }

  it('agente arquivado não tem Pausar/Retomar', () => {
    expect(routineHeaderMenuItems({ ...base, pause: null }).map((item) => item.key)).toEqual(['clone', 'export', 'chat', 'run'])
  })

  it('motivos vêm de cada regra; pendente desliga Pausar sem motivo', () => {
    const items = routineHeaderMenuItems({ ...base, name: '', pause: { paused: true, pending: true }, chatDisabledReason: 'c', runDisabledReason: 'r' })
    expect(items.map((item) => [item.label, item.disabled, item.reason ?? null])).toEqual([
      ['Clonar', true, CLONE_NAME_PENDING_REASON],
      ['Exportar', true, CLONE_NAME_PENDING_REASON],
      ['Retomar', true, null],
      ['Conversar', true, 'c'],
      ['Executar agora', true, 'r'],
    ])
  })
})
