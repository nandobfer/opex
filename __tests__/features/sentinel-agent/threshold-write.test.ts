import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryModel, type MemoryModel } from '../../helpers/memory-model'

/**
 * Revisão adversária da OPE-248 — "Usar como limiar":
 * - F4/F9/F10/F11: limiar da execução, histórico da calibração e o registro de auditoria entram numa ÚNICA gravação
 *   compara-e-grava na configuração. Não há aplicação pela metade, reversão nem trava: concorrentes não se perdem e
 *   o histórico nunca mostra um limiar que não vale. A auditoria sai de uma fila gravada junto (`auditOutbox`): se o
 *   `AuditLog` falhar, ela continua na fila e é reenviada.
 * - F7: aplicar o limiar sobre a configuração única antiga preserva o redator, a nota e os fallbacks.
 */

const state = vi.hoisted(() => ({ settings: null as unknown as MemoryModel, calibrations: null as unknown as MemoryModel, audit: vi.fn() }))

vi.mock('@/lib/db/models/Ai', () => ({
  get AiFeatureSetting() {
    return state.settings
  },
}))
// Auditoria real (`@/lib/audit/record`) sobre o armazenamento simulado: a falha é a do `AuditLog.create`.
vi.mock('@/lib/db/models/AuditLog', () => ({ AuditLog: { create: state.audit } }))
vi.mock('@/lib/db', async () => {
  const audit = await vi.importActual<typeof import('@/lib/audit/record')>('@/lib/audit/record')
  return { dbConnect: vi.fn(async () => undefined), ...audit }
})
vi.mock('@/features/sentinel-agent/server/models', () => ({
  get SentinelCalibration() {
    return state.calibrations
  },
  sentinelDb: vi.fn(async () => undefined),
}))
vi.mock('@/features/ai/server/settings', () => ({ assertCatalog: vi.fn(), availability: vi.fn(async () => ({ available: false, reason: 'x' })) }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/db/models/Agentic', () => ({ AgenticWorkbench: {} }))
vi.mock('@/lib/db/models/AgentMetrics', () => ({ AgentMetricEvent: {} }))
vi.mock('@/features/sentinel-agent/server/deviations', () => ({ evaluateHunks: vi.fn() }))
vi.mock('@/features/sentinel-agent/server/triage', () => ({ evaluatePlan: vi.fn() }))
vi.mock('@/features/sentinel-agent/server/decisions', () => ({ decidedReference: vi.fn() }))
vi.mock('@/lib/logger', () => ({ loggerFor: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }), logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { applyExecutionThreshold, flushSentinelAuditOutbox, loadSentinelSettings, saveSentinelSettings } from '@/features/sentinel-agent/server/settings'
import { applyCalibrationThreshold, getCalibration } from '@/features/sentinel-agent/server/calibration'
import { DEFAULT_SENTINEL_SETTINGS } from '@/features/sentinel-agent/schemas'

type Stored = typeof DEFAULT_SENTINEL_SETTINGS & { defaults: { threshold?: number }; auditOutbox?: unknown[]; calibrationApplied?: Record<string, Record<string, number>> }
const stored = () => state.settings.docs[0]!.settings as Stored
const audits = () => state.audit.mock.calls.map(([entry]) => entry as { dadosAnteriores: { limiar: number }; dadosNovos: { limiar: number; execucao: string } })

const seed = (settings: unknown) => state.settings.docs.push({ _id: 'f1', feature: 'sentinel-agent', settings, updatedAt: new Date('2026-01-01T00:00:00Z'), updatedBy: 'local' })
const calibrationDoc = (id: string) => ({ _id: id, state: 'done', params: { sampleSize: 10, plans: true, deviations: true }, progress: { done: 1, total: 1, step: null }, report: null, appliedThreshold: null, appliedThresholds: null, createdAt: new Date(), finishedAt: new Date() })

beforeEach(() => {
  state.settings = memoryModel()
  state.calibrations = memoryModel()
  state.audit.mockReset()
  state.audit.mockResolvedValue(undefined)
  seed({ ...DEFAULT_SENTINEL_SETTINGS, defaults: { ...DEFAULT_SENTINEL_SETTINGS.defaults, triage: { enabled: true, threshold: 70 }, review: { enabled: true, threshold: 70 } } })
  state.calibrations.docs.push(calibrationDoc('c1'), calibrationDoc('c2'))
})

describe('"Usar como limiar": limiar, histórico e auditoria numa gravação só', () => {
  it('aplica: limiar, histórico e auditoria; a fila esvazia', async () => {
    const dto = await applyCalibrationThreshold('c1', 60, 'review', 'local')
    expect(stored().defaults.review.threshold).toBe(60)
    expect(stored().defaults.triage.threshold).toBe(70)
    expect(dto.appliedThresholds).toEqual({ triage: null, review: 60 })
    expect(audits()).toEqual([expect.objectContaining({ dadosAnteriores: expect.objectContaining({ limiar: 70 }), dadosNovos: expect.objectContaining({ limiar: 60, origem: 'calibração' }) })])
    expect(stored().auditOutbox).toEqual([])
  })

  it('execuções distintas ao mesmo tempo: os dois limiares, o histórico e duas auditorias', async () => {
    await Promise.all([applyCalibrationThreshold('c1', 60, 'triage', 'local'), applyCalibrationThreshold('c1', 85, 'review', 'local')])
    expect(stored().defaults).toMatchObject({ triage: { threshold: 60 }, review: { threshold: 85 } })
    expect((await getCalibration('c1')).appliedThresholds).toEqual({ triage: 60, review: 85 })
    expect(audits()).toHaveLength(2)
  })

  it('F10: mesma execução em duas aplicações concorrentes — o histórico e a auditoria seguem a configuração', async () => {
    await Promise.all([applyCalibrationThreshold('c1', 60, 'review', 'local'), applyCalibrationThreshold('c1', 85, 'review', 'local')])
    const final = stored().defaults.review.threshold
    expect([60, 85]).toContain(final)
    expect((await getCalibration('c1')).appliedThresholds.review).toBe(final)
    // As duas valeram, em ordem: a segunda parte do limiar da primeira (cadeia 70 → x → y).
    const chain = audits().map((entry) => [entry.dadosAnteriores.limiar, entry.dadosNovos.limiar])
    expect(chain[0]![0]).toBe(70)
    expect(chain[1]![0]).toBe(chain[0]![1])
    expect(chain[1]![1]).toBe(final)
  })

  it('F11/F8: a auditoria falha no armazenamento — continua gravada na fila, junto com o limiar, e é reenviada', async () => {
    state.audit.mockRejectedValueOnce(new Error('auditoria fora do ar'))
    await applyCalibrationThreshold('c1', 60, 'review', 'local')
    expect(stored().defaults.review.threshold).toBe(60)
    expect(stored().auditOutbox).toHaveLength(1)
    // Próxima leitura reenvia e esvazia a fila.
    await getCalibration('c1')
    expect(stored().auditOutbox).toEqual([])
    expect(audits().at(-1)).toMatchObject({ dadosAnteriores: { limiar: 70 }, dadosNovos: { limiar: 60 } })
  })

  it('F11: falha da auditoria em duas aplicações seguidas — nenhuma se perde e cada uma registra o anterior real', async () => {
    state.audit.mockRejectedValue(new Error('auditoria fora do ar'))
    await applyCalibrationThreshold('c1', 60, 'review', 'local')
    await applyCalibrationThreshold('c2', 85, 'review', 'local')
    expect(stored().auditOutbox).toHaveLength(2)
    state.audit.mockReset()
    state.audit.mockResolvedValue(undefined)
    expect(await flushSentinelAuditOutbox()).toBe(0)
    expect(audits().map((entry) => [entry.dadosAnteriores.limiar, entry.dadosNovos.limiar])).toEqual([[70, 60], [60, 85]])
  })

  it('o histórico de cada calibração fica com o que ela aplicou; o salvar do formulário preserva histórico e fila', async () => {
    state.audit.mockRejectedValueOnce(new Error('auditoria fora do ar'))
    await applyCalibrationThreshold('c1', 60, 'review', 'local')
    await applyCalibrationThreshold('c2', 80, 'triage', 'local')
    expect(stored().auditOutbox).toHaveLength(0)
    state.audit.mockRejectedValueOnce(new Error('auditoria fora do ar'))
    await applyCalibrationThreshold('c2', 85, 'review', 'local')
    const { settings } = await loadSentinelSettings()
    // Com o `AuditLog` fora do ar durante o salvar, a auditoria pendente continua na fila.
    state.audit.mockRejectedValue(new Error('auditoria fora do ar'))
    await saveSentinelSettings({ ...settings, instructions: 'Seja breve.' }, 'local')
    expect(stored().instructions).toBe('Seja breve.')
    expect(stored().calibrationApplied).toEqual({ c1: { review: 60 }, c2: { triage: 80, review: 85 } })
    expect(stored().auditOutbox).toHaveLength(1)
  })

  it('conflito persistente responde 409 sem gravar', async () => {
    const original = state.settings.updateOne
    state.settings.updateOne = vi.fn(async () => ({ matchedCount: 0, upsertedCount: 0, modifiedCount: 0 }))
    await expect(applyExecutionThreshold('c1', 'triage', 60, 'local')).rejects.toMatchObject({ status: 409, code: 'SENTINEL_SETTINGS_CONFLICT' })
    state.settings.updateOne = original
    expect(stored().defaults.triage.threshold).toBe(70)
    expect(state.audit).not.toHaveBeenCalled()
  })

  it('envios simultâneos da fila não gravam a mesma auditoria duas vezes', async () => {
    state.audit.mockRejectedValueOnce(new Error('auditoria fora do ar'))
    await applyExecutionThreshold('c1', 'review', 60, 'local')
    await flushSentinelAuditOutbox().catch(() => undefined)
    expect(stored().auditOutbox).toHaveLength(1)
    await Promise.all([flushSentinelAuditOutbox(), flushSentinelAuditOutbox(), flushSentinelAuditOutbox()])
    // A tentativa que falhou e UMA gravação bem-sucedida, não três.
    expect(audits().filter((entry) => entry.dadosNovos.limiar === 60)).toHaveLength(2)
    expect(stored().auditOutbox).toEqual([])
  })
})

describe('configuração antiga ativa (F7)', () => {
  const legacyWriter = { provider: 'anthropic', model: 'claude-haiku', variant: null, fallbacks: [{ model: 'openai/gpt-5', variant: null }] }
  const legacyScorer = { provider: 'jev', model: 'jev-latest', variant: null, fallbacks: [{ model: 'openai/gpt-5-mini', variant: null }] }

  beforeEach(() => {
    state.settings = memoryModel()
    seed({ enabled: true, instructions: 'Seja breve.', writer: legacyWriter, scorer: legacyScorer, timeoutSeconds: 300, defaults: { ...DEFAULT_SENTINEL_SETTINGS.defaults, threshold: 75, triage: undefined, review: undefined } })
  })

  it('a leitura usa o redator, a nota, os fallbacks, o tempo e o limiar antigos nas duas execuções', async () => {
    const { settings, isDefault } = await loadSentinelSettings()
    expect(isDefault).toBe(false)
    for (const execution of ['triage', 'review'] as const) {
      expect(settings[execution]).toMatchObject({ writer: legacyWriter, scorer: legacyScorer, timeoutSeconds: 300 })
      expect(settings.defaults[execution]).toEqual({ enabled: true, threshold: 75 })
    }
  })

  it('aplicar o limiar só muda o limiar escolhido (releitura)', async () => {
    await applyExecutionThreshold('c1', 'review', 90, 'local')
    const { settings } = await loadSentinelSettings()
    expect(settings.enabled).toBe(true)
    expect(settings.instructions).toBe('Seja breve.')
    for (const execution of ['triage', 'review'] as const) expect(settings[execution]).toMatchObject({ writer: legacyWriter, scorer: legacyScorer, timeoutSeconds: 300 })
    expect(settings.defaults.triage).toEqual({ enabled: true, threshold: 75 })
    expect(settings.defaults.review).toEqual({ enabled: true, threshold: 90 })
  })

  it('documento salvo que não pode ser lido: recusa e não regrava', async () => {
    state.settings = memoryModel()
    seed({ enabled: 'sim', writer: 42 })
    const before = structuredClone(state.settings.docs[0]!.settings)
    await expect(applyExecutionThreshold('c1', 'triage', 60, 'local')).rejects.toMatchObject({ status: 409, code: 'SENTINEL_SETTINGS_UNREADABLE' })
    expect(state.settings.docs[0]!.settings).toEqual(before)
  })
})
