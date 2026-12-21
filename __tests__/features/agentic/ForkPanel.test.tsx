/** @vitest-environment happy-dom */
import '../../helpers/integrations-render'


import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { framerMotionMock } from '../../helpers/framer-motion'

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), discard: vi.fn(), openFork: vi.fn(), setModel: vi.fn(), timeline: { items: [] as unknown[], reasoning: false, loaded: true } }))

vi.mock('framer-motion', () => framerMotionMock())
vi.mock("@/features/ai/hooks/useAi", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({ useAiModelsByModality: () => ({ data: [{ id: 'openai/gpt-5', name: 'GPT-5', group: 'OpenAI', variants: [] }], isLoading: false, isError: false, error: null }), useAiModels: () => ({ data: [{ id: 'openai/gpt-5', name: 'GPT-5', group: 'OpenAI', variants: [] }], isLoading: false, isError: false, error: null }) }))(importOriginal)) as Record<string, unknown>) }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi", async (importOriginal) => [Object.getOwnPropertyDescriptors((await (async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({ useAiModelsByModality: () => ({ data: [{ id: 'openai/gpt-5', name: 'GPT-5', group: 'OpenAI', variants: [] }], isLoading: false, isError: false, error: null }), useAiModels: () => ({ data: [{ id: 'openai/gpt-5', name: 'GPT-5', group: 'OpenAI', variants: [] }], isLoading: false, isError: false, error: null }) }))(importOriginal)) as Record<string, unknown>) }))(importOriginal)) as object)].reduce((target, descriptors) => Object.defineProperties(target, descriptors), { ...(await importOriginal<Record<string, unknown>>()) }))
vi.mock('@/features/agentic/hooks/useAgentic', async (importOriginal) => ({ ...(await importOriginal<object>()), useSetWorkbenchModel: () => ({ mutate: vi.fn(), isPending: false }) }))
vi.mock('@/features/agentic/hooks/useForks', () => ({
  useForkAction: () => ({ mutate: mocks.mutate, isPending: false }),
  useDiscardFork: () => ({ mutate: mocks.discard, isPending: false }),
  useOpenFork: () => ({ mutate: mocks.openFork, isPending: false }),
  useSetForkModel: () => ({ mutate: mocks.setModel, isPending: false }),
  useForkStream: () => ({ timeline: mocks.timeline }),
  useReplyForkPermission: () => ({ mutate: vi.fn(), isPending: false }),
  useReplyForkForm: () => ({ mutate: vi.fn(), isPending: false }),
}))

import { ForkActionBar } from '@/features/agentic/components/workbench/ForkActionBar'
import { ForkPanel } from '@/features/agentic/components/workbench/ForkPanel'
import { ForkStatusBadge } from '@/features/agentic/components/workbench/ForkStatusBadge'
import type { ForkDto, WorkbenchDto } from '@/features/agentic/types'
import { COMPACT_WORKBENCH_QUERY } from '@/features/agentic/hooks/useCompactWorkbench'

const fork = (patch: Partial<ForkDto> = {}): ForkDto => ({
  id: 'f1',
  workbenchId: 'w1',
  number: 1,
  parentForkId: null,
  parentNumber: null,
  status: 'active',
  runState: 'idle',
  error: null,
  origin: 'fork',
  mode: 'plan',
  readOnly: false,
  model: null,
  liveChat: false,
  forkedFromStage: 'plan_review',
  summary: null,
  integration: null,
  pendingPermissions: [],
  pendingForms: [],
  usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0 },
  createdAt: '2026-10-16T12:00:00.000Z',
  updatedAt: '2026-10-16T12:00:00.000Z',
  closedAt: null,
  ...patch,
})

const workbench = (patch: Partial<WorkbenchDto> = {}) => ({ id: 'w1', stage: 'plan_review', runState: 'idle', sessionId: 's1', slotQueue: null, ...patch }) as WorkbenchDto

const forkPanel = (forkPatch: Partial<ForkDto>, options: { workbench?: Partial<WorkbenchDto>; parent?: { id: string | null; number: number; status: ForkDto['status'] | null } } = {}) =>
  render(<ForkPanel workbench={workbench(options.workbench)} fork={fork(forkPatch)} parent={options.parent ?? null} onSelectFork={vi.fn()} />)

/** Área rolável única do fork (a saída da IA). */
const scrollArea = () => document.querySelector('[aria-live="polite"]') as HTMLElement

beforeEach(() => {
  vi.clearAllMocks()
  mocks.timeline = { items: [{ kind: 'notice', key: 'n1', level: 'info', message: 'Conversa do fork' }], reasoning: false, loaded: true }
})

describe('ForkActionBar', () => {
  it('chat durante a execução ligado: com o agente respondendo no fork ativo, envia a mensagem ao turno atual', () => {
    render(<ForkActionBar workbenchId="w1" fork={fork({ runState: 'running', liveChat: true })} />)
    fireEvent.change(screen.getByLabelText('Mensagem para o agente em execução'), { target: { value: 'olhe o módulo Y' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar ao agente/ }))
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'send', text: 'olhe o módulo Y' }, expect.anything())
    expect(screen.getByRole('button', { name: /Parar/ })).toBeTruthy()
  })

  it('chat durante a execução: desligado ou consolidando o resumo, o campo não aparece com o agente respondendo', () => {
    const { unmount } = render(<ForkActionBar workbenchId="w1" fork={fork({ runState: 'running' })} />)
    expect(screen.queryByLabelText('Mensagem para o agente em execução')).toBeNull()
    unmount()
    render(<ForkActionBar workbenchId="w1" fork={fork({ runState: 'running', status: 'integrating', liveChat: true })} />)
    expect(screen.queryByLabelText('Mensagem para o agente em execução')).toBeNull()
  })

  it('mostra o modelo do fork (texto + um único botão de configuração) ao lado do Modo', () => {
    render(<ForkActionBar workbenchId="w1" workbench={{ id: 'w1', stage: 'plan_review', models: null } as unknown as WorkbenchDto} fork={fork({ model: { model: 'openai/gpt-5', variant: null, overridden: true, source: 'fork' } })} />)
    const text = screen.getByRole('status', { name: /Modelo do fork: GPT-5, trocado neste fork/ })
    expect(text.classList.contains('text-primary')).toBe(true)
    const button = screen.getByRole('button', { name: 'Configurar modelos do fork e das etapas' })
    expect(button.closest('.mr-auto')?.contains(screen.getByText('Modo'))).toBe(true)
    expect(screen.queryByRole('button', { name: /Esforço de raciocínio/ })).toBeNull()
  })

  it('fork integrado não mostra o modelo nem a configuração', () => {
    render(<ForkActionBar workbenchId="w1" workbench={{ id: 'w1', stage: 'plan_review', models: null } as unknown as WorkbenchDto} fork={fork({ status: 'integrated', model: { model: 'openai/gpt-5', variant: null, overridden: false } })} extra={<span>extra</span>} />)
    expect(screen.queryByTestId('fork-model-settings')).toBeNull()
  })

  it('ativo: envia a mensagem e pausa a conversa', () => {
    render(<ForkActionBar workbenchId="w1" fork={fork()} />)
    fireEvent.change(screen.getByLabelText('Mensagem para o fork'), { target: { value: 'e o Y?' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar/ }))
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'send', text: 'e o Y?' }, expect.anything())
    expect(screen.queryByRole('button', { name: /Encerrar/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Pausar conversa/ }))
    expect(mocks.mutate).toHaveBeenLastCalledWith({ action: 'close' })
  })

  it('pausado: retomar, integrar e descartar (com confirmação)', () => {
    render(<ForkActionBar workbenchId="w1" fork={fork({ status: 'closed' })} />)
    expect(screen.getByText(/^Conversa pausada: retome a conversa/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Retomar conversa/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Integrar fork/ }))
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'integrate' })
    fireEvent.click(screen.getByRole('button', { name: /Descartar fork/ }))
    expect(mocks.discard).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /^Descartar$/ }))
    expect(mocks.discard).toHaveBeenCalled()
  })

  it('integrado: sem ações (histórico somente leitura, sem Abrir fork)', () => {
    const { container } = render(<ForkActionBar workbenchId="w1" fork={fork({ status: 'integrated' })} />)
    expect(container.innerHTML).toBe('')
  })

  it.each(['active', 'closed', 'integrating'] as const)('fork %s oferece Abrir fork', (status) => {
    render(<ForkActionBar workbenchId="w1" fork={fork({ status, summary: status === 'integrating' ? 'R' : null })} />)
    expect(screen.getByRole('button', { name: /Abrir fork/ })).toBeTruthy()
  })

  it('Abrir fork a partir do fork envia o fork pai e seleciona o filho', () => {
    const onForkOpened = vi.fn()
    mocks.openFork.mockImplementation((_input: unknown, options: { onSuccess: (fork: { id: string }) => void }) => options.onSuccess({ id: 'f2' }))
    render(<ForkActionBar workbenchId="w1" fork={fork({ status: 'closed' })} onForkOpened={onForkOpened} />)
    fireEvent.click(screen.getByRole('button', { name: /Abrir fork/ }))
    fireEvent.change(screen.getByLabelText(/O que você quer perguntar ou investigar no fork/), { target: { value: 'E o Y?' } })
    fireEvent.click(screen.getAllByRole('button', { name: /Abrir fork/ }).at(-1)!)
    expect(mocks.openFork).toHaveBeenCalledWith({ text: 'E o Y?', parentForkId: 'f1', readOnly: false }, expect.anything())
    expect(onForkOpened).toHaveBeenCalledWith({ id: 'f2' })
  })
})

describe('ForkStatusBadge', () => {
  it('conversa pausada aparece como Pausado', () => {
    render(<ForkStatusBadge status="closed" runState="idle" />)
    expect(screen.getByText('Pausado')).toBeTruthy()
    expect(screen.queryByText('Encerrado')).toBeNull()
  })
})

describe('ForkPanel', () => {
  it('integrando: resumo e destinos no fim da conversa, na mesma área rolável; botões na barra do fork', () => {
    forkPanel({ status: 'integrating', summary: '# Decisões\n\n' + 'Um resumo extenso.\n\n'.repeat(100) + '```ts\nconst x = 1\n```\n\n| Campo | Valor |\n| --- | --- |\n| A | B |' })
    const area = scrollArea()
    const summary = screen.getByRole('region', { name: 'Resumo da integração' })
    expect(area.contains(screen.getByText('Conversa do fork'))).toBe(true)
    expect(area.contains(summary)).toBe(true)
    expect(area.contains(screen.getByRole('radiogroup', { name: 'Integrar em' }))).toBe(true)
    // O resumo não tem rolagem própria: a área da conversa é a única.
    expect(summary.classList.contains('overflow-auto')).toBe(false)
    expect(summary.querySelector('table')).toBeTruthy()
    expect(summary.querySelector('pre')).toBeTruthy()
    const integrate = screen.getByRole('button', { name: /^Integrar$/ })
    expect(area.contains(integrate)).toBe(false)
    // Na barra inferior, ao lado do Abrir fork.
    expect(integrate.parentElement!.contains(screen.getByRole('button', { name: /Abrir fork/ }))).toBe(true)
    expect(screen.getByText(/Reabrir a mesa: Disponível só/)).toBeTruthy()
  })

  it('integrando: adiciona ao destino escolhido', () => {
    forkPanel({ status: 'integrating', summary: 'Usar o serviço X' })
    expect(screen.getByText('Usar o serviço X')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /Enviar ao planejador/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Integrar$/ }))
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'apply', target: 'planner' })
  })

  it('modificar abre o ajuste no fim da conversa e Enviar ajuste vai na barra', () => {
    forkPanel({ status: 'integrating', summary: 'Usar o serviço X' })
    fireEvent.click(screen.getByRole('button', { name: /Modificar resumo/ }))
    const field = screen.getByLabelText('O que mudar no resumo?')
    expect(scrollArea().contains(field)).toBe(true)
    fireEvent.change(field, { target: { value: 'Inclua o Y' } })
    const send = screen.getByRole('button', { name: /Enviar ajuste/ })
    expect(scrollArea().contains(send)).toBe(false)
    fireEvent.click(send)
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'revise-summary', text: 'Inclua o Y' }, expect.anything())
    fireEvent.click(screen.getByRole('button', { name: /Voltar/ }))
    expect(screen.queryByLabelText('O que mudar no resumo?')).toBeNull()
  })

  it('cancelar integração pela barra do fork', () => {
    forkPanel({ status: 'integrating', summary: 'Usar o serviço X' })
    fireEvent.click(screen.getByRole('button', { name: /Cancelar integração/ }))
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'cancel-integration' })
  })

  it('mesa concluída: só reabrir, com confirmação', () => {
    forkPanel({ status: 'integrating', summary: 'Usar o serviço X' }, { workbench: { stage: 'done', sessionId: null } })
    expect(screen.getByRole('radio', { name: /Enviar ao planejador/ }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /^Integrar$/ }))
    expect(mocks.mutate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Reabrir e planejar/ }))
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'apply', target: 'reopen' })
  })

  it('consolidando: aguarda o resumo do agente', () => {
    forkPanel({ status: 'integrating', runState: 'running' })
    expect(scrollArea().contains(screen.getByText(/consolidando o resumo/))).toBe(true)
    expect(screen.queryByRole('button', { name: /^Integrar$/ })).toBeNull()
  })

  it('fork de fork: destino "Fork pai" primeiro e selecionado por padrão', () => {
    forkPanel({ status: 'integrating', summary: 'R', parentForkId: 'f0', parentNumber: 3 }, { parent: { id: 'f0', number: 3, status: 'active' } })
    expect(screen.getByRole('radio', { name: /Fork pai \(Fork 3\)/ }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /^Integrar$/ }))
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'apply', target: 'parent' })
  })

  it('integrado: o resumo aplicado é o último bloco da conversa', () => {
    forkPanel({ status: 'integrated', integration: { summary: 'Resumo aplicado', target: 'planner', appliedAt: '2026-10-16T13:00:00.000Z' } as ForkDto['integration'] })
    const integrated = screen.getByRole('region', { name: 'Resumo integrado' })
    expect(scrollArea().contains(integrated)).toBe(true)
    expect(integrated.textContent).toContain('Resumo aplicado')
  })

  it('concluído: aviso no fim da conversa', () => {
    forkPanel({ status: 'concluded', closedAt: '2026-10-16T13:00:00.000Z' })
    expect(scrollArea().contains(screen.getByText(/Fork concluído junto com a mesa/))).toBe(true)
  })
})

describe('ForkActionBar no celular (OPE-166)', () => {
  const compact = (matches: boolean) =>
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn((query: string) => ({ matches: matches && query === COMPACT_WORKBENCH_QUERY, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    })

  it('Enviar fica no dock; Pausar conversa, Descartar e Abrir fork vão para a folha do fork', () => {
    compact(true)
    try {
      render(<ForkActionBar workbenchId="w1" fork={fork({})} />)
      fireEvent.change(screen.getByLabelText('Mensagem para o fork'), { target: { value: 'e o caso X?' } })
      const dock = within(screen.getByTestId('mobile-action-dock'))
      fireEvent.click(dock.getByRole('button', { name: /Enviar/ }))
      expect(mocks.mutate).toHaveBeenCalledWith({ action: 'send', text: 'e o caso X?' }, expect.anything())
      expect(screen.queryByRole('button', { name: /Pausar conversa/ })).toBeNull()
      fireEvent.click(dock.getByRole('button', { name: 'Mais ações' }))
      const more = within(screen.getByRole('dialog', { name: 'Fork 1' }))
      expect(more.getByRole('button', { name: 'Abrir fork' })).toBeTruthy()
      fireEvent.click(more.getByRole('button', { name: 'Pausar conversa' }))
      expect(mocks.mutate).toHaveBeenCalledWith({ action: 'close' })
    } finally {
      compact(false)
    }
  })
})
