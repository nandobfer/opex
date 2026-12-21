import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Revisão adversária da OPE-268 (F7): a calibração roda o worker de verdade (`startCalibration` → triagem sem efeito)
 * com um modelo de decisão que não é o JEV na nota. O `decide()` recebe o provedor e o modelo de decisão configurados e
 * a feature da calibração; o custo de cada chamada de decisão soma no custo da calibração.
 */

const mocks = vi.hoisted(() => ({
  decide: vi.fn(),
  /** Tarefa entregue ao `runAfterResponse` (o worker), executada pelo teste. */
  task: null as null | (() => Promise<unknown>),
  settings: null as unknown,
  calibrations: null as null | { docs: Record<string, unknown>[] },
}))

const PLAN = '# Plano\n\n- Criar o botão na tela.\n'
const split = JSON.stringify({ items: [{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }] })
const workbenches = [{ _id: 'w1', taskId: 't1', taskCode: 'OPX-1', taskTitle: 'Exportar CSV', plans: [{ version: 1, text: PLAN, createdAt: new Date('2026-01-01T00:00:00Z') }], approvedPlanVersion: 1, pr: null }]

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: { EXECUTAR: 'EXECUTAR', CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR' } }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@/lib/logger', () => ({ loggerFor: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }), logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/after-response', () => ({
  runAfterResponse: (_label: string, task: () => Promise<unknown>) => {
    mocks.task = task
  },
}))
vi.mock('@/lib/db/models/Agentic', () => ({
  AgenticWorkbench: {
    find: () => {
      const chain = { sort: () => chain, limit: () => chain, select: () => chain, lean: async () => workbenches }
      return chain
    },
  },
}))
vi.mock('@/lib/db/models/AgentMetrics', () => ({ AgentMetricEvent: { find: () => ({ select: () => ({ lean: async () => [] }) }) } }))
vi.mock('@/features/sentinel-agent/server/settings', () => ({
  loadSentinelSettings: async () => ({ settings: mocks.settings }),
  sentinelModelsAvailability: async () => ({ available: true, reason: null }),
  flushSentinelAuditOutbox: async () => undefined,
  loadCalibrationApplied: async () => ({}),
  applyExecutionThreshold: vi.fn(),
}))
vi.mock('@/features/sentinel-agent/server/models', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  const calibrations = memoryModel()
  mocks.calibrations = calibrations
  const findByIdAndUpdate = (id: string, update: Record<string, unknown>) => {
    const found = calibrations.docs.find((doc) => String(doc._id) === String(id))
    if (found) Object.assign(found, (update.$set as Record<string, unknown>) ?? {})
    const chain = { select: () => chain, lean: async () => (found ? { ...found } : null) }
    return chain
  }
  return { SentinelCalibration: { ...calibrations, findByIdAndUpdate }, SentinelTriage: memoryModel(), SentinelReview: memoryModel(), sentinelDb: vi.fn(async () => undefined) }
})
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/decide', () => ({ decide: mocks.decide }))
// O redator (texto) divide o plano em itens.
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/stream', () => ({
  streamAi: async function* streamAi() {
    yield { type: 'delta', text: split }
    yield { type: 'done', usage: { costUsd: 0.01 } }
  },
}))

import { DEFAULT_EXECUTION_SETTINGS, DEFAULT_SENTINEL_SETTINGS } from '@/features/sentinel-agent/schemas'
import { SENTINEL_CALIBRATION_DECISION_FEATURE } from '@/features/sentinel-agent/constants'
import { startCalibration } from '@/features/sentinel-agent/server/calibration'

const writer = { provider: 'anthropic' as const, model: 'claude-haiku', variant: null, fallbacks: [] }
const scorer = { provider: 'gemini' as const, model: 'gemini-decision-2', variant: null, modality: 'decision' as const, fallbacks: [] }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.task = null
  mocks.calibrations!.docs.length = 0
  mocks.settings = { ...DEFAULT_SENTINEL_SETTINGS, enabled: true, triage: { ...DEFAULT_EXECUTION_SETTINGS, writer, scorer }, review: { ...DEFAULT_EXECUTION_SETTINGS, writer, scorer } }
  mocks.decide.mockResolvedValue({ model: 'gemini-decision-2', answers: { level: { type: 'score', score: 1 } }, usage: { inputTokens: 1000 }, costUsd: 0.003, apiKeyId: null })
})

describe('calibração com modelo de decisão na nota (F7)', () => {
  it('o worker chama decide() com o modelo de decisão configurado e a feature da calibração, e soma o custo', async () => {
    const dto = await startCalibration({ sampleSize: 5, plans: true, deviations: false }, 'local')
    expect(mocks.task).not.toBeNull()
    await mocks.task!()
    expect(mocks.decide).toHaveBeenCalled()
    for (const [request] of mocks.decide.mock.calls) {
      expect(request).toMatchObject({ provider: 'gemini', model: 'gemini-decision-2', tracking: { feature: SENTINEL_CALIBRATION_DECISION_FEATURE, subject: 't1' } })
    }
    const doc = mocks.calibrations!.docs.find((item) => String(item._id) === dto.id)!
    expect(doc.state).toBe('done')
    // Redator (0,01) + cada chamada de decisão (0,003).
    expect(doc.costUsd).toBeCloseTo(0.01 + 0.003 * mocks.decide.mock.calls.length, 9)
  })
})
