import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

/** Rotas do Agente Sentinela (OPE-232): configuração, resposta de decisão (409 fora da vigente) e as ações da mesa. */

const mocks = vi.hoisted(() => ({
  settings: vi.fn(),
  save: vi.fn(),
  answerDecision: vi.fn(),
  answerDeviation: vi.fn(),
  approve: vi.fn(),
  apply: vi.fn(),
  replan: vi.fn(),
  skip: vi.fn(),
  retriage: vi.fn(),
  calibrations: vi.fn(),
  start: vi.fn(),
  applyThreshold: vi.fn(),
}))

vi.mock('@/features/sentinel-agent/server/settings', () => ({ getSentinelSettings: mocks.settings, saveSentinelSettings: mocks.save }))
vi.mock('@/features/sentinel-agent/server/decisions', () => ({ answerDecision: mocks.answerDecision, answerDeviation: mocks.answerDeviation }))
vi.mock('@/features/sentinel-agent/server/calibration', () => ({ listCalibrations: mocks.calibrations, startCalibration: mocks.start, estimateCalibration: vi.fn(async () => ({ plans: 1, mesas: 1, calls: 2 })), getCalibration: vi.fn(), cancelCalibration: vi.fn(), applyCalibrationThreshold: mocks.applyThreshold }))
vi.mock('@/features/agentic/server/workflow', () => ({
  revisePlan: vi.fn(),
  requestCorrection: vi.fn(),
  submitPrFeedback: vi.fn(),
  reopen: vi.fn(),
  implement: vi.fn(),
  generatePlan: vi.fn(),
  approve: vi.fn(),
  retry: vi.fn(),
  interrupt: vi.fn(),
  reconnect: vi.fn(),
  cancelWait: vi.fn(),
  adversarialFix: vi.fn(),
  adversarialSkip: vi.fn(),
  adversarialRerun: vi.fn(),
  rebuildPreview: vi.fn(),
  continueRefinementInWorkbench: vi.fn(),
  restartRefinementInWorkbench: vi.fn(),
  setWorkbenchStage: vi.fn(),
  // Agente Sentinela (OPE-232): as ações novas, chamadas pelas mesmas rotas.
  sentinelApprove: mocks.approve,
  sentinelApply: mocks.apply,
  sentinelReplan: mocks.replan,
  sentinelSkip: mocks.skip,
  sentinelRetriage: mocks.retriage,
}))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@/lib/logger', () => ({ logApiError: vi.fn(), logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { GET as getFeature, PUT as putFeature } from '@/app/api/ai/features/sentinel-agent/route'
import { PUT as putDecision } from '@/app/api/sentinel/triages/[id]/decisions/[decisionId]/route'
import { PUT as putDeviation } from '@/app/api/sentinel/reviews/[id]/deviations/[deviationId]/route'
import { POST as postAction } from '@/app/api/agentic/workbenches/[id]/actions/[action]/route'
import { POST as postApplyThreshold } from '@/app/api/sentinel/calibrations/[id]/apply-threshold/route'
import { DomainError } from '@/lib/api/route'
import { DEFAULT_SENTINEL_SETTINGS } from '@/features/sentinel-agent/schemas'

const request = (url: string, method = 'GET', body?: unknown) => new NextRequest(`http://localhost${url}`, { method, body: body === undefined ? undefined : JSON.stringify(body) })

beforeEach(() => vi.clearAllMocks())

describe('GET/PUT /api/ai/features/sentinel-agent', () => {
  it('devolve e salva a configuração (schema da tela é o mesmo da API)', async () => {
    mocks.settings.mockResolvedValue({ settings: DEFAULT_SENTINEL_SETTINGS, availability: { available: false, reason: 'Falta o redator' }, isDefault: true })
    const get = await getFeature(request('/api/ai/features/sentinel-agent'), { params: Promise.resolve({}) })
    expect(get.status).toBe(200)
    expect(await get.json()).toMatchObject({ data: { settings: { enabled: false } } })
    mocks.save.mockResolvedValue({ settings: DEFAULT_SENTINEL_SETTINGS })
    // F17: o corpo leva a revisão que o formulário carregou; a configuração segue sem ela para o serviço.
    const put = await putFeature(request('/api/ai/features/sentinel-agent', 'PUT', { ...DEFAULT_SENTINEL_SETTINGS, revision: 1234 }), { params: Promise.resolve({}) })
    expect(put.status).toBe(200)
    expect(mocks.save).toHaveBeenCalledWith(DEFAULT_SENTINEL_SETTINGS, 'local', 1234)
    // Sem a revisão, 400 (o salvar não pode sobrescrever às cegas).
    expect((await putFeature(request('/api/ai/features/sentinel-agent', 'PUT', DEFAULT_SENTINEL_SETTINGS), { params: Promise.resolve({}) })).status).toBe(400)
    // Configuração inválida (limiar da conferência fora de 0–100, OPE-248) responde 400.
    const invalid = await putFeature(request('/api/ai/features/sentinel-agent', 'PUT', { ...DEFAULT_SENTINEL_SETTINGS, revision: null, defaults: { ...DEFAULT_SENTINEL_SETTINGS.defaults, review: { enabled: true, threshold: 150 } } }), { params: Promise.resolve({}) })
    expect(invalid.status).toBe(400)
  })
})

describe('POST /api/sentinel/calibrations/[id]/apply-threshold (OPE-248)', () => {
  const post = (body: unknown) => postApplyThreshold(request('/api/sentinel/calibrations/c1/apply-threshold', 'POST', body), { params: Promise.resolve({ id: 'c1' }) })

  it('grava o limiar da execução escolhida', async () => {
    mocks.applyThreshold.mockResolvedValue({ id: 'c1' })
    expect((await post({ threshold: 80, execution: 'review' })).status).toBe(200)
    expect(mocks.applyThreshold).toHaveBeenCalledWith('c1', 80, 'review', 'local')
  })

  it('sem a execução (ou com uma desconhecida) responde 400 sem gravar', async () => {
    expect((await post({ threshold: 80 })).status).toBe(400)
    expect((await post({ threshold: 80, execution: 'ambas' })).status).toBe(400)
    expect(mocks.applyThreshold).not.toHaveBeenCalled()
  })
})

describe('respostas do dono', () => {
  it('a decisão fora da triagem vigente responde 409', async () => {
    mocks.answerDecision.mockRejectedValue(new DomainError(409, 'Esta triagem não é mais a vigente', 'SENTINEL_TRIAGE_NOT_CURRENT'))
    const res = await putDecision(request('/api/sentinel/triages/t1/decisions/d1', 'PUT', { optionIds: ['o1'], otherText: null, freeText: null }), { params: Promise.resolve({ id: 't1', decisionId: 'd1' }) })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('SENTINEL_TRIAGE_NOT_CURRENT')
  })

  it('a resposta é validada e, fora da etapa certa, responde 409', async () => {
    const invalid = await putDeviation(request('/api/sentinel/reviews/r1/deviations/H1', 'PUT', { answer: 'talvez' }), { params: Promise.resolve({ id: 'r1', deviationId: 'H1' }) })
    expect(invalid.status).toBe(400)
    mocks.answerDeviation.mockRejectedValue(new DomainError(409, 'A mesa não está com desvios para decidir', 'SENTINEL_REVIEW_NOT_CURRENT'))
    const res = await putDeviation(request('/api/sentinel/reviews/r1/deviations/H1', 'PUT', { answer: 'keep', text: null }), { params: Promise.resolve({ id: 'r1', deviationId: 'H1' }) })
    expect(res.status).toBe(409)
    expect(mocks.answerDeviation).toHaveBeenCalledWith('r1', 'H1', { answer: 'keep', text: null })
  })
})

describe('ações da mesa', () => {
  const call = (action: string, body?: unknown) => postAction(request(`/api/agentic/workbenches/w1/actions/${action}`, 'POST', body), { params: Promise.resolve({ id: 'w1', action }) })

  it('sentinel-apply, sentinel-replan e sentinel-skip sem corpo; sentinel-approve com os desvios escolhidos', async () => {
    for (const mock of [mocks.apply, mocks.replan, mocks.skip, mocks.approve]) mock.mockResolvedValue({ id: 'w1' })
    expect((await call('sentinel-apply')).status).toBe(200)
    expect((await call('sentinel-replan')).status).toBe(200)
    expect((await call('sentinel-skip')).status).toBe(200)
    expect((await call('sentinel-approve', { deviationIds: ['H1'] })).status).toBe(200)
    expect(mocks.approve).toHaveBeenCalledWith('w1', ['H1'])
    expect(mocks.apply).toHaveBeenCalledWith('w1')
  })

  it('OPE-235: sentinel-retriage sem corpo; a regra do servidor responde 409 quando não há o que refazer', async () => {
    mocks.retriage.mockResolvedValueOnce({ id: 'w1' })
    expect((await call('sentinel-retriage')).status).toBe(200)
    expect(mocks.retriage).toHaveBeenCalledWith('w1')
    mocks.retriage.mockRejectedValueOnce(new DomainError(409, 'A triagem do Agente Sentinela desta versão do plano não falhou: não há o que refazer', 'SENTINEL_NOTHING_TO_RETRIAGE'))
    const conflict = await call('sentinel-retriage')
    expect(conflict.status).toBe(409)
    expect((await conflict.json()).code).toBe('SENTINEL_NOTHING_TO_RETRIAGE')
  })
})
