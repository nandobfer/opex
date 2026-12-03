// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { render, renderHook, screen } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

/** Aba "Sentinela (N)" da mesa (OPE-232, D2): triagem, desvios e a Revisão humana, com skeleton, vazio e erro. */

const query = vi.hoisted(() => ({ current: {} as Record<string, unknown>, calls: [] as unknown[][] }))
vi.mock('@/features/sentinel-agent/hooks/useSentinel', () => ({
  useWorkbenchSentinel: (...args: unknown[]) => {
    query.calls.push(args)
    return query.current
  },
  useAnswerDecision: () => ({ mutate: vi.fn(), isPending: false }),
  useAnswerDeviation: () => ({ mutate: vi.fn(), isPending: false }),
  useSentinelRealtime: () => undefined,
}))
vi.mock('framer-motion', () => framerMotionMock())

import { SentinelTab, useSentinelTab } from '@/features/sentinel-agent/components/workbench/SentinelTab'
import type { WorkbenchDto } from '@/features/agentic/types'
import type { SentinelReviewDto, SentinelTriageDto } from '@/features/sentinel-agent/types'

const workbench = (stage = 'plan_review', sentinel: unknown = { applies: true, triage: null, review: null }): WorkbenchDto => ({ id: 'w1', taskId: 't1', stage, runState: 'idle', slotQueue: null, plans: [{ version: 1 }, { version: 2 }], sentinel }) as unknown as WorkbenchDto

const triage: SentinelTriageDto = {
  id: 'tr2',
  workbenchId: 'w1',
  centralId: 'c1',
  taskId: 't1',
  taskCode: 'OPX-1',
  taskTitle: 'Exportar CSV',
  planVersion: 2,
  state: 'done',
  outcome: 'review',
  error: null,
  threshold: 70,
  scorer: 'jev/jev-latest',
  writer: null,
  items: [
    {
      id: 'I1',
      excerpt: 'A rota exige o escopo.',
      summary: 'Escopo',
      start: 0,
      end: 20,
      heading: null,
      hash: 'h1',
      score: 85,
      categories: [],
      topics: [],
      paths: [],
      reason: null,
      forcedBy: null,
      decision: { id: 'd-I1', question: 'Qual escopo?', context: null, kind: 'single', options: [{ id: 'o1', label: 'api:v1:x', description: null }], recommendedIds: ['o1'], answer: { optionIds: ['o1'], otherText: null, freeText: null, source: 'recommended', answeredAt: null }, status: 'answered', reusedFrom: null },
      decidedIn: null,
    },
  ],
  counts: { total: 1, decided: 1, pending: 0, differs: 0 },
  coverage: { proposed: 1, discarded: 0, cut: 0, pathItems: 0, unscored: 0 },
  modelSwitches: [],
  costUsd: 0.02,
  durationMs: 1200,
  createdAt: new Date().toISOString(),
  finishedAt: new Date().toISOString(),
}

const review: SentinelReviewDto = {
  id: 'r1',
  workbenchId: 'w1',
  centralId: 'c1',
  taskId: 't1',
  taskCode: 'OPX-1',
  taskTitle: 'Exportar CSV',
  planVersion: 2,
  scope: 'full',
  baseRef: 'origin/main',
  headSha: 'abc',
  mode: 'pause',
  state: 'done',
  outcome: 'blocked',
  error: null,
  threshold: 70,
  scorer: 'jev/jev-latest',
  writer: null,
  hunks: [{ id: 'H1', file: 'src/a.ts', oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, text: '+x', hash: 'x', score: 90, categories: [], topics: [], inPlan: 0.1, reason: 'Muda acesso', forcedBy: null, cls: 'deviation', answer: null }],
  counts: { hunks: 1, deviations: 1, flagged: 0, pending: 1, kept: 0, changed: 0 },
  coverage: { unscored: 0, excludedFiles: 0, unreadableFiles: [] },
  truncated: false,
  modelSwitches: [],
  costUsd: 0.01,
  durationMs: 800,
  createdAt: new Date().toISOString(),
  finishedAt: new Date().toISOString(),
}

describe('aba Sentinela', () => {
  it('a aba aparece com o Sentinela aplicado (ou com avaliação) e conta as execuções: triagens + conferências (OPE-235)', () => {
    // Tudo respondido (a recomendada conta como resposta, D8): antes a aba ficava em "Sentinela (0)".
    query.current = { isPending: false, isError: false, data: { triages: [triage, { ...triage, id: 'tr3', state: 'failed' }], reviews: [review], humanReview: [] } }
    const summary = { applies: true, triage: { id: 'tr3', planVersion: 2, state: 'failed', outcome: 'failed', total: 0, pending: 0, differs: 0 }, review: null }
    expect(renderHook(() => useSentinelTab(workbench('plan_review', summary))).result.current).toEqual({ visible: true, count: 3 })
  })

  it('carregando: conta 0; sem o Sentinela nem avaliação, a aba some e a consulta fica desligada', () => {
    query.current = { isPending: true }
    expect(renderHook(() => useSentinelTab(workbench('plan_review', { applies: true, triage: null, review: null }))).result.current).toEqual({ visible: true, count: 0 })
    query.calls.length = 0
    expect(renderHook(() => useSentinelTab(workbench('plan_review', { applies: false, triage: null, review: null }))).result.current.visible).toBe(false)
    expect(query.calls.at(-1)).toEqual(['w1', false])
  })

  it('carregando: skeleton com a estrutura dos cards', () => {
    query.current = { isPending: true }
    render(<SentinelTab workbench={workbench()} />)
    expect(screen.getByTestId('sentinel-decisions-skeleton')).toBeTruthy()
  })

  it('erro: com Tentar novamente', () => {
    const refetch = vi.fn()
    query.current = { isPending: false, isError: true, refetch }
    render(<SentinelTab workbench={workbench()} />)
    expect(screen.getByText('Não foi possível carregar o Agente Sentinela')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Tentar novamente|Tentar de novo/i })).toBeTruthy()
  })

  it('vazio: nada avaliado ainda', () => {
    query.current = { isPending: false, isError: false, data: { triages: [], reviews: [], humanReview: [] } }
    render(<SentinelTab workbench={workbench()} />)
    expect(screen.getByText('O Agente Sentinela ainda não avaliou esta mesa')).toBeTruthy()
  })

  it('em "Plano pronto", mostra as decisões da versão vigente e a Revisão humana', () => {
    query.current = { isPending: false, isError: false, data: { triages: [triage], reviews: [], humanReview: [{ file: 'src/a.ts', lines: 'L1–2', score: 90, reason: null, deviation: true }] } }
    render(<SentinelTab workbench={workbench()} />)
    expect(screen.getByText(/Agente Sentinela · plano v2/)).toBeTruthy()
    expect(screen.getByText('Qual escopo?')).toBeTruthy()
    expect(screen.getByText('Revisão humana')).toBeTruthy()
  })

  it('OPE-238: conferência em andamento mostra o skeleton dos desvios (explicação, "Ver código" e opções)', () => {
    query.current = { isPending: false, isError: false, data: { triages: [triage], reviews: [{ ...review, state: 'running', outcome: null, hunks: [] }], humanReview: [] } }
    render(<SentinelTab workbench={workbench('sentinel_review')} />)
    expect(screen.getByTestId('sentinel-deviations-skeleton')).toBeTruthy()
  })

  it('em "Desvios para decidir", abre a aba dos desvios com o card interativo', () => {
    query.current = { isPending: false, isError: false, data: { triages: [triage], reviews: [review], humanReview: [] } }
    render(<SentinelTab workbench={workbench('sentinel_blocked')} />)
    expect(screen.getByText('src/a.ts')).toBeTruthy()
    expect(screen.getByText(/Não decidido pelo dono/)).toBeTruthy()
    expect(screen.getByText('Manter a mudança').closest('[role="radio"]')).toBeTruthy()
  })

  it('OPE-248: as abas identificam a execução e cada avaliação mostra os modelos e o limiar com que rodou', () => {
    query.current = { isPending: false, isError: false, data: { triages: [{ ...triage, writer: 'anthropic/claude-haiku' }], reviews: [{ ...review, writer: 'openai/gpt-5', scorer: 'openai/gpt-5-mini', threshold: 85 }], humanReview: [] } }
    render(<SentinelTab workbench={workbench('sentinel_blocked')} />)
    const tabs = screen.getAllByRole('radio').map((radio) => radio.textContent)
    expect(tabs).toEqual(expect.arrayContaining(['Triagem do plano (1)', 'Conferência de desvios (1)']))
    expect(screen.getByTestId('sentinel-evaluation-meta').textContent).toBe('Conferência de desvios · redator openai/gpt-5 · nota openai/gpt-5-mini · limiar 85%')
  })

  it('OPE-248 (F6): a linha mostra o modelo que concluiu pelo fallback e a parte sem chamada', () => {
    query.current = { isPending: false, isError: false, data: { triages: [{ ...triage, writer: 'anthropic/claude-haiku', modelsUsed: { writer: [], scorer: ['openai/gpt-5'] } }], reviews: [], humanReview: [] } }
    render(<SentinelTab workbench={workbench()} />)
    expect(screen.getByTestId('sentinel-evaluation-meta').textContent).toBe('Triagem do plano · redator anthropic/claude-haiku (sem chamada) · nota openai/gpt-5 (configurado jev/jev-latest) · limiar 70%')
  })

  it('OPE-248: avaliação antiga (sem o redator gravado) mostra só a nota e o limiar', () => {
    query.current = { isPending: false, isError: false, data: { triages: [{ ...triage, writer: null }], reviews: [], humanReview: [] } }
    render(<SentinelTab workbench={workbench()} />)
    expect(screen.getByTestId('sentinel-evaluation-meta').textContent).toBe('Triagem do plano · nota jev/jev-latest · limiar 70%')
  })
})
