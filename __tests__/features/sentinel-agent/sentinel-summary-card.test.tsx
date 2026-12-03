// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * OPE-249 (dono em 03/12/2026): na Saída da IA, a conferência de desvios vira um card curto de altura FIXA, só com o
 * resumo e "Ver no Sentinela"; os trechos (em linguagem natural) ficam só na aba Sentinela.
 */

const mocks = vi.hoisted(() => ({ query: {} as Record<string, unknown> }))
vi.mock('@/features/sentinel-agent/hooks/useSentinel', () => ({
  useWorkbenchSentinel: () => mocks.query,
  useAnswerDecision: () => ({ mutate: vi.fn(), isPending: false }),
  useAnswerDeviation: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('framer-motion', () => framerMotionMock())

import { DeviationSummaryCard, HumanReviewSummaryCard, SENTINEL_SUMMARY_CARD_CLASS, SENTINEL_SUMMARY_GRID_CLASS } from '@/features/sentinel-agent/components/workbench/SentinelSummaryCard'
import { humanReviewSourceId } from '@/features/sentinel-agent/components/workbench/HumanReviewGate'
import { SentinelNavProvider } from '@/features/sentinel-agent/components/workbench/SentinelNav'
import { SentinelTimelineItem } from '@/features/sentinel-agent/components/workbench/SentinelTimelineItem'
import type { WorkbenchDto } from '@/features/agentic/types'
import type { ReviewHunk, SentinelReviewDto } from '@/features/sentinel-agent/types'

const hunk = (index: number, patch: Partial<ReviewHunk> = {}): ReviewHunk => ({
  id: `H${index}`,
  file: `src/features/environments/arquivo-${index}.ts`,
  oldStart: 1,
  oldLines: 1,
  newStart: 399,
  newLines: 66,
  text: '+x',
  hash: `h${index}`,
  score: 100,
  categories: [],
  topics: [],
  inPlan: 0.1,
  reason: `Motivo ${index}`,
  forcedBy: null,
  cls: 'deviation',
  answer: { answer: 'keep', text: null, answeredAt: 'x' },
  ...patch,
})

const review = (hunks: ReviewHunk[], patch: Partial<SentinelReviewDto> = {}): SentinelReviewDto => ({
  id: 'r1',
  workbenchId: 'w1',
  centralId: 'c1',
  taskId: 't1',
  taskCode: 'OPE-242',
  taskTitle: 'Ambientes',
  planVersion: 2,
  scope: 'full',
  baseRef: 'origin/main',
  headSha: 'abc',
  mode: 'pause',
  state: 'done',
  outcome: 'approved',
  error: null,
  threshold: 70,
  scorer: 'jev/jev-latest',
  writer: null,
  hunks,
  counts: { hunks: hunks.length, deviations: hunks.length, flagged: 0, pending: 0, kept: hunks.length, changed: 0 },
  coverage: { unscored: 0, excludedFiles: 0, unreadableFiles: [] },
  truncated: false,
  modelSwitches: [],
  costUsd: 0,
  durationMs: 1,
  createdAt: new Date().toISOString(),
  finishedAt: new Date().toISOString(),
  ...patch,
})

const workbench = { id: 'w1', taskId: 't1', stage: 'sentinel_blocked', runState: 'idle', plans: [{ version: 2 }], sentinel: { applies: true, triage: null, review: { id: 'r1', state: 'done', outcome: 'blocked', deviations: 19, pending: 2, changed: 0 } } } as unknown as WorkbenchDto
const nav = (openSentinel = vi.fn()) => ({ workbench, planTarget: null, openPlan: vi.fn(), openSentinel })

describe('OPE-249: card curto da conferência na Saída da IA', () => {
  it('com 1 e com 19 desvios: a mesma altura fixa, sem listar trechos nem arquivo/linha', () => {
    for (const count of [1, 19]) {
      const hunks = Array.from({ length: count }, (_, index) => hunk(index))
      const { container, unmount } = render(<SentinelNavProvider value={nav()}><DeviationSummaryCard review={review(hunks)} round={1} /></SentinelNavProvider>)
      const card = screen.getByTestId('sentinel-summary')
      expect(card.className).toBe(SENTINEL_SUMMARY_CARD_CLASS)
      expect(SENTINEL_SUMMARY_CARD_CLASS).toContain('h-32')
      expect(SENTINEL_SUMMARY_CARD_CLASS).toContain('overflow-hidden')
      expect(container.querySelectorAll('article')).toHaveLength(0)
      expect(container.textContent).not.toContain('arquivo-0.ts')
      expect(container.textContent).not.toContain('L399')
      expect(container.textContent).not.toContain('Motivo 0')
      unmount()
    }
  })

  const indicators = (card: HTMLElement) => Object.fromEntries([...card.querySelectorAll('[data-indicator]')].map((cell) => [cell.getAttribute('data-indicator'), cell.querySelector('dd')?.textContent]))

  it('mostra avaliados, aprovados, pedem mudança, para decidir e a maior nota, e o progresso dos decididos', () => {
    const hunks = [hunk(1), hunk(2, { score: 80, answer: null }), hunk(3, { cls: 'ok', score: 12, answer: null })]
    render(<SentinelNavProvider value={nav()}><DeviationSummaryCard review={review(hunks)} round={2} /></SentinelNavProvider>)
    const card = screen.getByTestId('sentinel-summary')
    expect(card.textContent).toContain('Agente Sentinela · conferência #2')
    expect(indicators(card)).toEqual({ Avaliados: '3', Aprovados: '1', 'Pedem mudança': '0', 'Para decidir': '1', 'Maior nota': '100%' })
    expect(screen.getByRole('progressbar', { name: '1 de 2 desvios decididos' })).toBeTruthy()
  })

  it('F6: os indicadores ficam em células de uma grade que muda de colunas pela largura do card (nada cortado por reticências)', () => {
    render(<SentinelNavProvider value={nav()}><DeviationSummaryCard review={review([hunk(1)])} round={1} /></SentinelNavProvider>)
    const card = screen.getByTestId('sentinel-summary')
    expect(card.className).toContain('@container')
    const grid = card.querySelector('dl')!
    expect(grid.className).toBe(SENTINEL_SUMMARY_GRID_CLASS)
    expect(SENTINEL_SUMMARY_GRID_CLASS).toContain('grid-cols-2')
    expect(grid.querySelectorAll('[data-indicator]')).toHaveLength(5)
    for (const cell of grid.querySelectorAll('[data-indicator], [data-indicator] *')) expect(cell.className).not.toContain('truncate')
  })

  it('"Ver no Sentinela" pede a aba Sentinela na rodada do card', () => {
    const openSentinel = vi.fn()
    render(<SentinelNavProvider value={nav(openSentinel)}><DeviationSummaryCard review={review([hunk(1)])} round={1} /></SentinelNavProvider>)
    fireEvent.click(screen.getByRole('button', { name: /Ver no Sentinela/ }))
    expect(openSentinel).toHaveBeenCalledWith({ kind: 'review', id: 'r1' })
  })

  it('em andamento: skeleton na mesma altura; em falha: o aviso numa linha', () => {
    const running = render(<DeviationSummaryCard review={review([], { state: 'running', outcome: null })} round={1} />)
    expect(screen.getByTestId('sentinel-summary-skeleton').className).toBe(SENTINEL_SUMMARY_CARD_CLASS)
    running.unmount()
    render(<DeviationSummaryCard review={review([], { state: 'failed', outcome: 'failed', error: 'tempo esgotado' })} round={1} />)
    expect(screen.getByRole('alert').textContent).toContain('Não conseguiu conferir os desvios')
    expect(screen.getByTestId('sentinel-summary').className).toBe(SENTINEL_SUMMARY_CARD_CLASS)
  })
})

describe('OPE-249: Revisão humana curta', () => {
  const item = (patch: Record<string, unknown>) => ({ file: 'src/a.ts', lines: 'L1–2', score: 90, reason: null, deviation: true, ...patch })

  it('F4: só conta como aprovado o desvio que o dono aprovou (ou reaproveitado); o resto foi só sinalizado', () => {
    render(<SentinelNavProvider value={nav()}><HumanReviewSummaryCard items={[item({ approved: true }), item({ approved: false }), item({}), item({ deviation: false, score: 100 })]} reviewId="r1" /></SentinelNavProvider>)
    const card = screen.getByTestId('human-review-summary')
    const cells = Object.fromEntries([...card.querySelectorAll('[data-indicator]')].map((cell) => [cell.getAttribute('data-indicator'), cell.querySelector('dd')?.textContent]))
    expect(cells).toEqual({ 'Trechos para ler': '4', 'Desvios aprovados': '1', 'Desvios sinalizados': '2', 'Maior nota': '100%' })
  })

  it('F5: o atalho aponta para a conferência CONCLUÍDA mais recente, não para uma tentativa que falhou depois', () => {
    expect(humanReviewSourceId([{ id: 'r1', state: 'done' }, { id: 'r2', state: 'done' }, { id: 'r3', state: 'failed' }])).toBe('r2')
    expect(humanReviewSourceId([{ id: 'r1', state: 'done' }, { id: 'r2', state: 'running' }])).toBe('r1')
    expect(humanReviewSourceId([{ id: 'r1', state: 'failed' }])).toBeNull()
  })
})

describe('OPE-249: item da Saída da IA', () => {
  it('a conferência mostra só o card curto (sem cards de desvio nem opções)', () => {
    const hunks = Array.from({ length: 19 }, (_, index) => hunk(index, { answer: null }))
    mocks.query = { isPending: false, isError: false, data: { triages: [], reviews: [review(hunks, { outcome: 'blocked' })], humanReview: [] } }
    const { container } = render(<SentinelNavProvider value={nav()}><SentinelTimelineItem kind="review" id="r1" deviations={19} /></SentinelNavProvider>)
    expect(screen.getByTestId('sentinel-summary')).toBeTruthy()
    expect(screen.queryByRole('radiogroup', { name: 'Decisão sobre o desvio' })).toBeNull()
    expect(container.textContent).not.toContain('arquivo-')
    expect(screen.getByTestId('sentinel-summary').querySelector('[data-indicator="Para decidir"] dd')?.textContent).toBe('19')
  })

  it('F1 (rodada 2): avaliações antigas em cache e o evento de início chegando antes da releitura → card em carregamento', () => {
    mocks.query = { isPending: false, isError: false, data: { triages: [], reviews: [review([hunk(1)], { id: 'r0' })], humanReview: [] } }
    const live = render(<SentinelNavProvider value={nav()}><SentinelTimelineItem kind="review" id="r-novo" deviations={0} running /></SentinelNavProvider>)
    expect(screen.getByTestId('sentinel-summary-skeleton')).toBeTruthy()
    live.unmount()
    // Sem o evento de início (rodada desconhecida e encerrada), nada aparece.
    const { container } = render(<SentinelNavProvider value={nav()}><SentinelTimelineItem kind="review" id="r-novo" deviations={0} /></SentinelNavProvider>)
    expect(container.innerHTML).toBe('')
  })

  it('carregando: o card em skeleton, não a lista', () => {
    mocks.query = { isPending: true }
    render(<SentinelNavProvider value={nav()}><SentinelTimelineItem kind="review" id="r1" deviations={19} /></SentinelNavProvider>)
    expect(screen.getByTestId('sentinel-summary-skeleton')).toBeTruthy()
    expect(screen.queryByTestId('sentinel-deviations-skeleton')).toBeNull()
  })
})
