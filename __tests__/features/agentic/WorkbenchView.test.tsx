/** @vitest-environment happy-dom */

import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pluginTestEntry, pluginTestRuntime, resetPluginTestRuntime } from '../../helpers/plugins'
import { framerMotionMock } from '../../helpers/framer-motion'

const mocks = vi.hoisted(() => ({ useTaskDetail: vi.fn(), forks: [] as { id: string }[], builds: [] as { id: string }[], refetch: vi.fn(), rounds: 0, diagrams: 0, learning: 0, sentinel: undefined as unknown, sentinelTab: false, guide: undefined as unknown }))

// Guia da entrega (OPE-282).
vi.mock('@/features/delivery-guide/hooks/useDeliveryGuide', () => ({ useDeliveryGuide: () => ({ data: mocks.guide, isError: false, refetch: vi.fn() }), useGenerateDeliveryGuide: () => ({ mutate: vi.fn(), isPending: false }) }))
// Slots de plugin (OPE-172).
vi.mock('@/features/plugins/hooks/usePlugins', async () => (await import('../../helpers/plugins')).pluginHooksMock())
vi.mock('@/features/plugins/client/PluginContribution', async () => (await import('../../helpers/plugins')).pluginContributionMock())
vi.mock('framer-motion', () => framerMotionMock())
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }))
vi.mock('@/lib/api', () => ({ apiErrorMessage: (_error: unknown, fallback: string) => fallback }))
vi.mock('@/components/agent-reply/ReplyTargetProvider', () => ({ ReplyTargetProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/features/tasks/hooks/useTasks', () => ({ useTaskDetail: mocks.useTaskDetail }))
vi.mock('@/features/agentic/hooks/useAgentic', () => ({ usePrWatchSchedule: () => ({ data: undefined }) }))
vi.mock('@/features/agentic/hooks/useForks', () => ({ useWorkbenchForks: () => ({ data: mocks.forks }) }))
vi.mock('@/features/agentic/hooks/useBuilds', () => ({ useWorkbenchBuilds: () => ({ data: mocks.builds }) }))
vi.mock('@/features/agentic/components/workbench/BuildLogView', () => ({ BuildLogView: () => <p>log do build</p> }))
vi.mock('@/features/agentic/hooks/useWorkbenchStream', () => ({ useWorkbenchStream: () => ({ timeline: { items: [] }, connected: true }) }))
vi.mock('@/features/agentic/components/workbench/WorkbenchHeader', () => ({ WorkbenchHeader: () => null }))
vi.mock('@/features/agentic/components/workbench/StageSteps', () => ({ StageSteps: () => null }))
vi.mock('@/features/agentic/components/workbench/Timeline', () => ({ Timeline: () => <p>saída ao vivo</p> }))
vi.mock('@/features/agentic/components/workbench/PlanView', () => ({ PlanView: () => <p>plano</p> }))
vi.mock('@/features/agentic/components/workbench/ForkView', () => ({ ForkView: () => <p>forks</p> }))
vi.mock('@/features/agentic/components/workbench/PendingRequests', () => ({ PendingRequests: () => null }))
vi.mock('@/features/agentic/components/workbench/ForksDonePrompt', () => ({ ForksDonePrompt: () => null }))
vi.mock('@/features/agentic/components/workbench/ActionBar', () => ({ ActionBar: () => null }))
// Agente Sentinela (OPE-232): o tempo real fica na mesa inteira (revisão da prévia); aqui sem Pusher nem consulta.
vi.mock('@/features/sentinel-agent/hooks/useSentinel', () => ({ useSentinelRealtime: () => undefined, useSentinelSummarySync: () => undefined, useWorkbenchSentinel: () => ({ data: mocks.sentinel }) }))
vi.mock('@/features/sentinel-agent/components/workbench/SentinelTab', () => ({
  useSentinelTab: () => ({ visible: mocks.sentinelTab, count: 1 }),
  SentinelTab: () => <p>aba sentinela</p>,
}))
vi.mock('@/features/adversarial-agent/components/workbench/AdversarialRoundsView', () => ({
  useAdversarialTab: () => ({ visible: mocks.rounds > 0, count: mocks.rounds }),
  AdversarialTabNavProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AdversarialRoundsView: () => <p>rodadas do adversário</p>,
}))

vi.mock('@/features/architect-agent/components/workbench/ArchitectTab', () => ({
  useArchitectTab: () => ({ visible: mocks.diagrams > 0, count: mocks.diagrams }),
  ArchitectTab: () => <p>diagrama do arquiteto</p>,
}))

vi.mock('@/features/adversarial-agent/components/workbench/MentorLearningTab', () => ({
  useMentorLearningTab: () => ({ visible: mocks.learning > 0, count: mocks.learning }),
  MentorLearningTab: () => <p>aprendizado do mentor</p>,
}))

import { WorkbenchView } from '@/features/agentic/components/workbench/WorkbenchView'
import type { CentralDto, WorkbenchDto } from '@/features/agentic/types'

const workbench = (patch: Partial<WorkbenchDto> = {}) =>
  ({ id: 'w1', centralId: 'c1', taskId: 't1', taskCode: 'MT-5', taskTitle: 'Abas', stage: 'planning', runState: 'idle', plans: [], agenticFlow: 'preview', ...patch }) as unknown as WorkbenchDto
const central = { id: 'c1' } as unknown as CentralDto

const taskQuery = (patch: Record<string, unknown> = {}) => ({
  data: { id: 't1', code: 'OPX-1', description: 'Texto da **descrição**', technicalSpec: 'Critérios da spec' },
  isLoading: false,
  isError: false,
  error: null,
  refetch: mocks.refetch,
  ...patch,
})

const tabNames = () => screen.getAllByRole('tab').map((tab) => tab.textContent)
const tab = (name: string) => screen.getByRole('tab', { name })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.forks = []
  mocks.builds = []
  mocks.rounds = 0
  mocks.diagrams = 0
  mocks.learning = 0
  mocks.sentinel = undefined
  mocks.sentinelTab = false
  mocks.guide = undefined
  mocks.useTaskDetail.mockReturnValue(taskQuery())
})

describe('WorkbenchView — aba Entregue', () => {
  const guide = { state: 'done', ticket: 0, previous: false, checking: false, omitted: 0, items: [{ title: 'Exportar tarefas', where: 'Topo', requirements: [], steps: ['Clique'], expected: 'Baixa', previewPath: null }], error: null, model: null, startedAt: null, finishedAt: null, canGenerate: false }

  it('aparece a partir de "Subindo a prévia" e, com o guia pronto, mostra o total sem trocar a aba em uso', () => {
    const view = render(<WorkbenchView workbench={workbench({ stage: 'plan_review' })} central={central} />)
    expect(tabNames()).not.toContain('Entregue')
    view.rerender(<WorkbenchView workbench={workbench({ stage: 'building' })} central={central} />)
    expect(tabNames()).toContain('Entregue')
    mocks.guide = guide
    view.rerender(<WorkbenchView workbench={workbench({ stage: 'preview' })} central={central} />)
    expect(tab('Entregue (1)').getAttribute('aria-selected')).toBe('false')
    expect(tab('Saída da IA').getAttribute('aria-selected')).toBe('true')
    fireEvent.click(tab('Entregue (1)'))
    expect(screen.getByText('Exportar tarefas')).toBeTruthy()
  })
})

describe('WorkbenchView — abas Descrição e Especificação', () => {
  it('mostra Descrição e Especificação antes da Saída da IA e abre na saída', () => {
    render(<WorkbenchView workbench={workbench()} central={central} />)
    expect(tabNames()).toEqual(['Descrição', 'Especificação', 'Saída da IA', 'Plano'])
    expect(tab('Saída da IA').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('saída ao vivo')).toBeTruthy()
    expect(mocks.useTaskDetail).toHaveBeenCalledWith('t1')
  })

  it('a aba Descrição exibe a descrição da tarefa', () => {
    render(<WorkbenchView workbench={workbench()} central={central} />)
    fireEvent.click(tab('Descrição'))
    expect(tab('Descrição').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('descrição')).toBeTruthy()
    expect(screen.queryByText('Critérios da spec')).toBeNull()
  })

  it('a aba Especificação exibe a especificação técnica', () => {
    render(<WorkbenchView workbench={workbench()} central={central} />)
    fireEvent.click(tab('Especificação'))
    expect(screen.getByText('Critérios da spec')).toBeTruthy()
  })

  it('sem especificação mostra o estado vazio com o atalho para a tarefa', () => {
    mocks.useTaskDetail.mockReturnValue(taskQuery({ data: { id: 't1', code: 'OPX-1', description: 'x', technicalSpec: null } }))
    render(<WorkbenchView workbench={workbench()} central={central} />)
    fireEvent.click(tab('Especificação'))
    expect(screen.getByText('Sem especificação técnica.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Abrir a tarefa' }).getAttribute('href')).toBe('/tarefas/opx-1')
  })

  it('erro ao carregar a tarefa permite tentar novamente', () => {
    mocks.useTaskDetail.mockReturnValue(taskQuery({ data: undefined, isError: true }))
    render(<WorkbenchView workbench={workbench()} central={central} />)
    fireEvent.click(tab('Descrição'))
    expect(screen.getByText('Não foi possível carregar a tarefa')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(mocks.refetch).toHaveBeenCalled()
  })

  it('mantém as abas existentes: Plano desabilitado sem planos e Forks só com forks', () => {
    mocks.forks = [{ id: 'f1' }]
    render(<WorkbenchView workbench={workbench({ plans: [{ version: 1, text: 'p', feedback: null, createdAt: '2026-01-01T00:00:00.000Z' }] as WorkbenchDto['plans'] })} central={central} />)
    expect(tabNames()).toEqual(['Descrição', 'Especificação', 'Saída da IA', 'Plano v1', 'Forks (1)'])
    fireEvent.click(tab('Plano v1'))
    expect(screen.getByText('plano')).toBeTruthy()
    fireEvent.click(tab('Forks (1)'))
    expect(screen.getByText('forks')).toBeTruthy()
  })

  it('Build (N): a aba aparece depois do primeiro build da prévia, depois do plano, e abre o log', () => {
    mocks.builds = [{ id: 'b1' }, { id: 'b2' }]
    render(<WorkbenchView workbench={workbench({ plans: [{ version: 1, text: 'p', feedback: null, createdAt: '2026-01-01T00:00:00.000Z' }] as WorkbenchDto['plans'] })} central={central} />)
    expect(tabNames()).toEqual(['Descrição', 'Especificação', 'Saída da IA', 'Plano v1', 'Build (2)'])
    fireEvent.click(tab('Build (2)'))
    expect(screen.getByText('log do build')).toBeTruthy()
  })

  it('Agente Adversário: a aba "Adversário (N)" aparece com rodadas, depois do plano', () => {
    mocks.rounds = 2
    render(<WorkbenchView workbench={workbench()} central={central} />)
    expect(tabNames()).toEqual(['Descrição', 'Especificação', 'Saída da IA', 'Plano', 'Adversário (2)'])
    fireEvent.click(tab('Adversário (2)'))
    expect(screen.getByText('rodadas do adversário')).toBeTruthy()
  })

  it('Agente Arquiteto: a aba "Arquitetura (N)" aparece depois do Adversário e abre o diagrama', () => {
    mocks.rounds = 1
    mocks.diagrams = 3
    render(<WorkbenchView workbench={workbench()} central={central} />)
    expect(tabNames()).toEqual(['Descrição', 'Especificação', 'Saída da IA', 'Plano', 'Adversário (1)', 'Arquitetura (3)'])
    fireEvent.click(tab('Arquitetura (3)'))
    expect(screen.getByText('diagrama do arquiteto')).toBeTruthy()
  })
})

describe('WorkbenchView — aba Aprendizado (OPE-165)', () => {
  it('aparece só com execuções do Agente Mentor na mesa e abre o aprendizado', () => {
    render(<WorkbenchView workbench={workbench({ stage: 'done' })} central={central} />)
    expect(tabNames()).not.toContain('Aprendizado (0)')
    mocks.learning = 2
    render(<WorkbenchView workbench={workbench({ stage: 'done' })} central={central} />)
    fireEvent.click(screen.getAllByRole('tab', { name: 'Aprendizado (2)' })[0]!)
    expect(screen.getByText('aprendizado do mentor')).toBeTruthy()
  })
})

/**
 * OPE-249 (P1, dono em 03/12/2026): a Revisão humana (Prévia pronta e PR aberto) virou o card curto de altura fixa,
 * só na Saída da IA — antes a lista crescia fora das abas, espremia o Plano e a Saída e fazia a página rolar.
 */
describe('WorkbenchView — Revisão humana curta (OPE-249)', () => {
  const items = Array.from({ length: 19 }, (_, index) => ({ file: `src/f${index}.ts`, lines: `L${index}–${index + 9}`, score: 100, reason: 'Muda a posse', deviation: true }))
  const preview = () =>
    workbench({
      stage: 'preview',
      plans: [{ version: 1, text: 'p', feedback: null, createdAt: '2026-01-01T00:00:00.000Z' }] as WorkbenchDto['plans'],
      sentinel: { applies: true, triage: null, review: { id: 'r1', state: 'done', outcome: 'approved', deviations: 19, pending: 0, changed: 0 } },
    } as Partial<WorkbenchDto>)

  it('na Saída da IA: card curto de altura fixa, sem arquivo/linha; some na aba Plano', () => {
    mocks.sentinel = { triages: [], reviews: [{ id: 'r1', state: 'done' }], humanReview: items }
    mocks.sentinelTab = true
    const { container } = render(<WorkbenchView workbench={preview()} central={central} />)
    const card = screen.getByTestId('human-review-summary')
    expect(card.className).toContain('h-32')
    expect(card.className).toContain('overflow-hidden')
    expect(card.closest('.shrink-0')).toBeTruthy()
    expect(card.querySelector('[data-indicator="Trechos para ler"] dd')?.textContent).toBe('19')
    expect(card.querySelectorAll('li')).toHaveLength(0)
    expect(container.textContent).not.toContain('src/f0.ts')
    fireEvent.click(tab('Plano v1'))
    expect(screen.getByText('plano')).toBeTruthy()
    expect(screen.queryByTestId('human-review-summary')).toBeNull()
  })

  it('"Ver no Sentinela" abre a aba Sentinela', () => {
    mocks.sentinel = { triages: [], reviews: [{ id: 'r1', state: 'done' }], humanReview: items }
    mocks.sentinelTab = true
    render(<WorkbenchView workbench={preview()} central={central} />)
    fireEvent.click(screen.getByRole('button', { name: /Ver no Sentinela/ }))
    expect(screen.getByText('aba sentinela')).toBeTruthy()
  })
})

describe('WorkbenchView: aba de plugin (workbench.panel, OPE-172)', () => {
  afterEach(resetPluginTestRuntime)
  it('a aba do plugin aparece e monta o componente com a mesa e a tarefa', () => {
    pluginTestRuntime.plugins = [pluginTestEntry('workbench.panel')]
    const wb = workbench()
    render(<WorkbenchView workbench={wb} central={central} />)
    fireEvent.click(tab('Aba do relógio'))
    const panel = document.querySelector('[data-plugin-contribution="relogio:Widget"]')
    expect(JSON.parse(panel?.getAttribute('data-props') ?? 'null')).toEqual({ workbenchId: wb.id, taskId: wb.taskId })
  })
})
