// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Revisão da prévia (01/12/2026): o dono decide de qualquer lugar onde os cards aparecem (D2). Na OPE-234 o plano foi
 * gravado duas vezes como "v1" e os cards da Saída da IA e do plano comparavam a versão com a QUANTIDADE de planos,
 * ficando só para leitura. Aqui, com `plans = [v1, v1]`, o card da Saída da IA e o do fim do plano salvam ao clicar.
 */

const mocks = vi.hoisted(() => ({ query: {} as Record<string, unknown>, answer: vi.fn() }))
vi.mock('@/features/sentinel-agent/hooks/useSentinel', () => ({
  useWorkbenchSentinel: () => mocks.query,
  useAnswerDecision: () => ({ mutate: mocks.answer, isPending: false }),
  useAnswerDeviation: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('framer-motion', () => framerMotionMock())

import { SentinelNavProvider } from '@/features/sentinel-agent/components/workbench/SentinelNav'
import { SentinelTimelineItem } from '@/features/sentinel-agent/components/workbench/SentinelTimelineItem'
import { PlanDecisions } from '@/features/sentinel-agent/components/workbench/PlanDecisions'
import type { WorkbenchDto } from '@/features/agentic/types'
import type { SentinelTriageDto } from '@/features/sentinel-agent/types'

const triage: SentinelTriageDto = {
  id: 'tr1',
  workbenchId: 'w1',
  centralId: 'c1',
  taskId: 't1',
  taskCode: 'OPE-234',
  taskTitle: 'Tarefa',
  planVersion: 1,
  state: 'done',
  outcome: 'review',
  error: null,
  threshold: 70,
  scorer: 'jev/jev-latest',
  writer: null,
  items: [
    {
      id: 'I1',
      excerpt: 'Trecho',
      summary: 'Resumo',
      start: 0,
      end: 6,
      heading: null,
      hash: 'h1',
      score: 90,
      categories: [],
      topics: [],
      paths: [],
      reason: null,
      forcedBy: null,
      decision: { id: 'd-I1', question: 'Qual caminho?', context: null, kind: 'single', options: [{ id: 'o1', label: 'A', description: null }, { id: 'o2', label: 'B', description: null }], recommendedIds: ['o1'], answer: { optionIds: ['o1'], otherText: null, freeText: null, source: 'recommended', answeredAt: null }, status: 'answered', reusedFrom: null },
      decidedIn: null,
    },
  ],
  counts: { total: 1, decided: 1, pending: 0, differs: 0 },
  coverage: { proposed: 1, discarded: 0, cut: 0, pathItems: 0, unscored: 0 },
  modelSwitches: [{ part: 'scorer', from: 'jev/jev-latest', to: 'anthropic/claude-haiku', reason: 'limite de uso', index: 1, total: 1, at: 'x' }],
  costUsd: 0,
  durationMs: 1,
  createdAt: new Date().toISOString(),
  finishedAt: new Date().toISOString(),
}

const workbench = (stage = 'plan_review') =>
  ({ id: 'w1', taskId: 't1', stage, runState: 'idle', slotQueue: null, plans: [{ version: 1 }, { version: 1 }], sentinel: { applies: true, triage: { id: 'tr1', planVersion: 1, state: 'done', outcome: 'review', total: 1, pending: 0, differs: 0 }, review: null } }) as unknown as WorkbenchDto

const nav = (stage?: string) => ({ workbench: workbench(stage), planTarget: null, openPlan: vi.fn() })

describe('cards de decisão fora da aba Sentinela (plano duplicado)', () => {
  it('na Saída da IA: o card é interativo e salva ao clicar', () => {
    mocks.query = { isPending: false, isError: false, data: { triages: [triage], reviews: [], humanReview: [] } }
    mocks.answer.mockClear()
    render(
      <SentinelNavProvider value={nav()}>
        <SentinelTimelineItem kind="triage" id="tr1" planVersion={1} total={1} />
      </SentinelNavProvider>,
    )
    fireEvent.click(screen.getAllByRole('radio')[1]!)
    expect(mocks.answer).toHaveBeenCalledWith(expect.objectContaining({ triageId: 'tr1', decisionId: 'd-I1', answer: { optionIds: ['o2'], otherText: null, freeText: null } }))
  })

  it('no fim do plano: a mesma regra (interativo com o plano duplicado)', () => {
    mocks.query = { isPending: false, isError: false, data: { triages: [triage], reviews: [], humanReview: [] } }
    mocks.answer.mockClear()
    render(<PlanDecisions workbench={workbench()} version={1} />)
    fireEvent.click(screen.getAllByRole('radio')[1]!)
    expect(mocks.answer).toHaveBeenCalledTimes(1)
  })

  it('fora de "Plano pronto" fica só para leitura', () => {
    mocks.query = { isPending: false, isError: false, data: { triages: [triage], reviews: [], humanReview: [] } }
    mocks.answer.mockClear()
    render(<PlanDecisions workbench={workbench('implementing')} version={1} />)
    fireEvent.click(screen.getAllByRole('radio')[1]!)
    expect(mocks.answer).not.toHaveBeenCalled()
  })

  it('mostra a troca de modelo pela corrente de fallback (D12)', () => {
    mocks.query = { isPending: false, isError: false, data: { triages: [triage], reviews: [], humanReview: [] } }
    render(<PlanDecisions workbench={workbench()} version={1} />)
    expect(screen.getByText(/Nota: jev\/jev-latest falhou \(limite de uso\); usou anthropic\/claude-haiku/)).toBeTruthy()
  })
})
