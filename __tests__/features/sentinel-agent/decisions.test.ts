import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Transições das decisões do Agente Sentinela (revisão adversária da OPE-232, rodada 1): reivindicação atômica
 * de aplicar/aprovar/enviar (F8), devolução da avaliação quando a espera por vaga é cancelada (F1) e o contador
 * de pendências gravado mesmo com `sentinel: null` na mesa (F9).
 */

const mocks = vi.hoisted(() => ({
  triage: null as { docs: Record<string, unknown>[] } | null,
  review: null as { docs: Record<string, unknown>[] } | null,
  workbench: null as { docs: Record<string, unknown>[] } | null,
}))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', APROVAR: 'APROVAR' } }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  const workbench = memoryModel()
  mocks.workbench = workbench
  return { AgenticWorkbench: workbench }
})
vi.mock('@/features/sentinel-agent/server/models', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  const triage = memoryModel()
  const review = memoryModel()
  mocks.triage = triage
  mocks.review = review
  return { SentinelTriage: triage, SentinelReview: review, SentinelCalibration: memoryModel(), sentinelDb: vi.fn(async () => undefined) }
})

import { SentinelReview, SentinelTriage } from '@/features/sentinel-agent/server/models'
import { AgenticWorkbench } from '@/lib/db/models/Agentic'
import { answerDecision, approveDeviations, prepareApply, prepareReplan, restoreForCancelledWait, restoreReview } from '@/features/sentinel-agent/server/decisions'
import { setSentinelCounters } from '@/features/sentinel-agent/server/counters'

const create = <T,>(model: unknown, doc: Record<string, unknown>) => (model as { create: (doc: Record<string, unknown>) => Promise<T> }).create(doc)

const decision = (answer: string[]) => ({
  id: 'd-I1',
  question: 'Qual escopo?',
  context: null,
  kind: 'single',
  options: [
    { id: 'o1', label: 'A', description: null },
    { id: 'o2', label: 'B', description: null },
  ],
  recommendedIds: ['o1'],
  answer: { optionIds: answer, otherText: null, freeText: null, source: 'owner', answeredAt: 'x' },
  status: 'answered',
  reusedFrom: null,
})
const item = (answer: string[]) => ({ id: 'I1', excerpt: 'x', summary: 'x', start: 0, end: 1, heading: null, hash: 'h', score: 90, categories: [], topics: [], paths: [], reason: null, forcedBy: null, decision: decision(answer), decidedIn: null })
const hunk = (answer: string | null) => ({ id: 'H1', file: 'src/a.ts', oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, text: '+x', hash: 'x', score: 90, categories: [], topics: [], inPlan: 0.1, reason: null, forcedBy: null, cls: 'deviation', answer: answer ? { answer, text: answer === 'keep' ? null : 'faça X', answeredAt: 'x' } : null })

const base = { workbenchId: 'w1', centralId: 'c1', taskId: 't1', taskCode: 'OPX-1', taskTitle: 'x', state: 'done', threshold: 70, scorer: null, costUsd: 0, startedAt: new Date(), createdAt: new Date() }
const triageDoc = () => mocks.triage!.docs[0]!
const reviewDoc = () => mocks.review!.docs[0]!

beforeEach(() => {
  mocks.triage!.docs.length = 0
  mocks.review!.docs.length = 0
  mocks.workbench!.docs.length = 0
})

describe('F8: aplicar, aprovar e enviar são reivindicados uma vez só', () => {
  it('"Aplicar decisões" duas vezes (duplo clique): a segunda recebe 409 e não regrava nada', async () => {
    await create(SentinelTriage, { ...base, planVersion: 1, outcome: 'review', items: [item(['o2'])] })
    await expect(prepareApply('w1')).resolves.toMatchObject({ feedback: expect.stringContaining('Qual escopo?') })
    await expect(prepareApply('w1')).rejects.toMatchObject({ status: 409 })
    expect(triageDoc().outcome).toBe('applied')
  })

  it('"Enviar decisões ao planejador" duas vezes: a segunda recebe 409; "Aprovar" depois também', async () => {
    await create(SentinelReview, { ...base, planVersion: 1, outcome: 'blocked', hunks: [hunk('revert')] })
    await prepareReplan('w1')
    await expect(prepareReplan('w1')).rejects.toMatchObject({ status: 409 })
    await expect(approveDeviations('w1', ['H1'])).rejects.toMatchObject({ status: 409 })
    expect(reviewDoc().outcome).toBe('replanned')
  })

  it('a reversão só desfaz o desfecho que a própria chamada gravou', async () => {
    const review = await create<{ _id: string }>(SentinelReview, { ...base, planVersion: 1, outcome: 'replanned', hunks: [hunk('revert')] })
    await restoreReview(String(review._id), ['approved'])
    expect(reviewDoc().outcome).toBe('replanned')
    await restoreReview(String(review._id), ['replanned'])
    expect(reviewDoc().outcome).toBe('blocked')
  })
})

describe('F1: espera por vaga cancelada devolve a avaliação ao dono', () => {
  it('"Aplicar decisões": a triagem volta a "review" e o contador de pendências é refeito', async () => {
    await create(AgenticWorkbench, { _id: 'w1', sentinel: null })
    await create(SentinelTriage, { ...base, planVersion: 1, outcome: 'applied', items: [item(['o2'])] })
    await restoreForCancelledWait('w1', { action: 'sentinel-apply', fromStage: 'plan_review' })
    expect(triageDoc().outcome).toBe('review')
    expect(mocks.workbench!.docs[0]).toMatchObject({ sentinel: { pendingDecisions: 0 } })
  })

  it('"Aprovar e seguir" que esperava vaga (ação da prévia): a conferência volta a "blocked"', async () => {
    await create(SentinelReview, { ...base, planVersion: 1, outcome: 'approved', hunks: [hunk('keep')] })
    await restoreForCancelledWait('w1', { action: 'generate-preview', fromStage: 'sentinel_blocked' })
    expect(reviewDoc().outcome).toBe('blocked')
  })

  it('espera de outra etapa não mexe nas avaliações', async () => {
    await create(SentinelReview, { ...base, planVersion: 1, outcome: 'approved', hunks: [hunk('keep')] })
    await restoreForCancelledWait('w1', { action: 'generate-preview', fromStage: 'preview' })
    expect(reviewDoc().outcome).toBe('approved')
  })
})

describe('F9: contadores da mesa', () => {
  it('grava o contador mesmo com `sentinel: null` e preserva os outros campos', async () => {
    await create(AgenticWorkbench, { _id: 'w1', sentinel: null })
    await setSentinelCounters('w1', { pendingDecisions: 2 })
    expect(mocks.workbench!.docs[0]).toMatchObject({ sentinel: { pendingDecisions: 2, nextScope: null, autoImplementNext: false, lastHeadSha: null } })
    await setSentinelCounters('w1', { pendingDecisions: 0 })
    expect(mocks.workbench!.docs[0]).toMatchObject({ sentinel: { pendingDecisions: 0 } })
  })
})

describe('OPE-248 (versão 2, rodada 2) — F18: resposta à triagem de uma versão anterior', () => {
  const pending = () => ({ ...item([]), decision: { ...decision([]), answer: null, status: 'pending' } })
  const plans = (count: number) => Array.from({ length: count }, (_, index) => ({ version: index + 1, text: `plano v${index + 1}`, feedback: null, createdAt: new Date() }))

  it('a v2 ficou pronta sem triagem: responder um card da v1 é recusado (409) e o contador continua zerado', async () => {
    const wb = await create<{ _id: string }>(AgenticWorkbench, { stage: 'plan_review', taskCode: 'OPX-1', pendingTurn: null, plans: plans(2), sentinel: { nextScope: null, autoImplementNext: false, lastHeadSha: null, pendingDecisions: 0 } })
    const triage = await create<{ _id: string }>(SentinelTriage, { ...base, workbenchId: String(wb._id), planVersion: 1, outcome: 'review', items: [pending(), { ...pending(), id: 'I2', decision: { ...decision([]), id: 'd-I2', answer: null, status: 'pending' } }] })
    await expect(answerDecision(String(triage._id), 'd-I1', { optionIds: ['o1'], otherText: null, freeText: null })).rejects.toMatchObject({ status: 409, code: 'SENTINEL_TRIAGE_STALE' })
    expect(mocks.workbench!.docs[0]!.sentinel).toMatchObject({ pendingDecisions: 0 })
    expect(triageDoc().items).toEqual([expect.objectContaining({ decision: expect.objectContaining({ status: 'pending' }) }), expect.anything()])
  })

  it('na versão vigente, a resposta é aceita e o contador acompanha', async () => {
    const wb = await create<{ _id: string }>(AgenticWorkbench, { stage: 'plan_review', taskCode: 'OPX-1', pendingTurn: null, plans: plans(1), sentinel: { nextScope: null, autoImplementNext: false, lastHeadSha: null, pendingDecisions: 2 } })
    const triage = await create<{ _id: string }>(SentinelTriage, { ...base, workbenchId: String(wb._id), planVersion: 1, outcome: 'review', items: [pending(), { ...pending(), id: 'I2', decision: { ...decision([]), id: 'd-I2', answer: null, status: 'pending' } }] })
    await answerDecision(String(triage._id), 'd-I1', { optionIds: ['o1'], otherText: null, freeText: null })
    expect(mocks.workbench!.docs[0]!.sentinel).toMatchObject({ pendingDecisions: 1 })
  })

  it('F19: mesa com dois planos v1 (D11) — responder a última decisão da triagem vigente leva o contador a zero', async () => {
    const duplicated = [...plans(1), { ...plans(1)[0]!, text: 'plano v1 (duplicado)' }]
    const wb = await create<{ _id: string }>(AgenticWorkbench, { stage: 'plan_review', taskCode: 'OPX-1', pendingTurn: null, plans: duplicated, sentinel: { nextScope: null, autoImplementNext: false, lastHeadSha: null, pendingDecisions: 1 } })
    const triage = await create<{ _id: string }>(SentinelTriage, { ...base, workbenchId: String(wb._id), planVersion: 1, outcome: 'review', items: [pending()] })
    await answerDecision(String(triage._id), 'd-I1', { optionIds: ['o1'], otherText: null, freeText: null })
    expect(mocks.workbench!.docs[0]!.sentinel).toMatchObject({ pendingDecisions: 0 })
  })

  it('o contador com a versão da triagem não é gravado quando já há uma versão nova', async () => {
    const wb = await create<{ _id: string }>(AgenticWorkbench, { plans: plans(2), sentinel: { nextScope: null, autoImplementNext: false, lastHeadSha: null, pendingDecisions: 0 } })
    await setSentinelCounters(String(wb._id), { pendingDecisions: 2 }, 1)
    expect(mocks.workbench!.docs[0]!.sentinel).toMatchObject({ pendingDecisions: 0 })
    await setSentinelCounters(String(wb._id), { pendingDecisions: 2 }, 2)
    expect(mocks.workbench!.docs[0]!.sentinel).toMatchObject({ pendingDecisions: 2 })
  })
})
