import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryModel, type MemoryModel } from '../../helpers/memory-model'

/**
 * Revisão adversária da OPE-248:
 * - F4 (rodadas 1 e 2): "Usar como limiar" grava só o limiar de uma execução por compara-e-grava; o histórico da
 *   calibração segue a mesma revisão (a aplicação atrasada não sobrescreve a mais nova) e a falha do histórico ou da
 *   auditoria desfaz o que esta operação gravou, se ninguém gravou depois.
 * - F7 (rodada 2): aplicar o limiar sobre a configuração única antiga preserva o redator, a nota e os fallbacks.
 */

const state = vi.hoisted(() => ({ settings: null as unknown as MemoryModel, calibrations: null as unknown as MemoryModel, audit: vi.fn() }))

vi.mock('@/lib/db/models/Ai', () => ({
  get AiFeatureSetting() {
    return state.settings
  },
}))
// Auditoria real (`@/lib/audit/record`) sobre o armazenamento simulado: a falha é a do `AuditLog.create` (F8, rodada 3).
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
vi.mock('@/features/ai/server/settings', () => ({ assertCatalog: vi.fn(), availability: vi.fn(), persistFeature: vi.fn() }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/db/models/Agentic', () => ({ AgenticWorkbench: {} }))
vi.mock('@/lib/db/models/AgentMetrics', () => ({ AgentMetricEvent: {} }))
vi.mock('@/features/sentinel-agent/server/deviations', () => ({ evaluateHunks: vi.fn() }))
vi.mock('@/features/sentinel-agent/server/triage', () => ({ evaluatePlan: vi.fn() }))
vi.mock('@/features/sentinel-agent/server/decisions', () => ({ decidedReference: vi.fn() }))
vi.mock('@/lib/logger', () => ({ loggerFor: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }), logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { loadSentinelSettings, releaseExecutionThreshold, revertExecutionThreshold, writeExecutionThreshold } from '@/features/sentinel-agent/server/settings'
import { applyCalibrationThreshold } from '@/features/sentinel-agent/server/calibration'
import { DEFAULT_SENTINEL_SETTINGS } from '@/features/sentinel-agent/schemas'

type Stored = typeof DEFAULT_SENTINEL_SETTINGS & { defaults: { threshold?: number } }
const stored = () => state.settings.docs[0]!.settings as Stored
const calibration = () => state.calibrations.docs[0]!

const seed = (settings: unknown) => state.settings.docs.push({ _id: 'f1', feature: 'sentinel-agent', settings, updatedAt: new Date('2026-01-01T00:00:00Z'), updatedBy: 'local' })

beforeEach(() => {
  state.settings = memoryModel()
  state.calibrations = memoryModel()
  state.audit.mockReset()
  state.audit.mockResolvedValue(undefined)
  seed({ ...DEFAULT_SENTINEL_SETTINGS, defaults: { ...DEFAULT_SENTINEL_SETTINGS.defaults, triage: { enabled: true, threshold: 70 }, review: { enabled: true, threshold: 70 } } })
  state.calibrations.docs.push({ _id: 'c1', state: 'done', params: { sampleSize: 10, plans: true, deviations: true }, progress: { done: 1, total: 1, step: null }, report: null, appliedThreshold: null, appliedThresholds: null, createdAt: new Date(), finishedAt: new Date() })
})

describe('limiar por execução gravado por compara-e-grava (F4)', () => {
  it('duas aplicações simultâneas em execuções distintas: as duas ficam gravadas', async () => {
    const [triage, review] = await Promise.all([writeExecutionThreshold('triage', 60, 'local'), writeExecutionThreshold('review', 85, 'local')])
    expect(triage.before).toBe(70)
    expect(review.before).toBe(70)
    expect(stored().defaults.triage.threshold).toBe(60)
    expect(stored().defaults.review.threshold).toBe(85)
    // O campo da configuração antiga continua espelhando a triagem.
    expect(stored().defaults.threshold).toBe(60)
  })

  it('a reversão só desfaz se o documento ainda está na revisão desta operação', async () => {
    const first = await writeExecutionThreshold('review', 85, 'local')
    expect(await releaseExecutionThreshold('review', first.revision, 'local')).toBe(true)
    const second = await writeExecutionThreshold('review', 85, 'local')
    await releaseExecutionThreshold('review', second.revision, 'local')
    // Mesmo valor (85), mas outra revisão gravou depois: não desfaz.
    expect(await revertExecutionThreshold('review', first.before, first.revision, 'local')).toBe(false)
    expect(stored().defaults.review.threshold).toBe(85)
    const last = await writeExecutionThreshold('review', 90, 'local')
    expect(await revertExecutionThreshold('review', last.before, last.revision, 'local')).toBe(true)
    expect(stored().defaults.review.threshold).toBe(85)
  })

  it('F9: com um limiar pendente de auditoria, outra aplicação na mesma execução é recusada; a outra execução segue', async () => {
    await writeExecutionThreshold('review', 60, 'local')
    await expect(writeExecutionThreshold('review', 85, 'local')).rejects.toMatchObject({ status: 409, code: 'SENTINEL_THRESHOLD_PENDING' })
    await writeExecutionThreshold('triage', 80, 'local')
    expect(stored().defaults).toMatchObject({ triage: { threshold: 80 }, review: { threshold: 60 } })
  })

  it('F9: a trava vencida (o processo caiu no meio) não bloqueia para sempre', async () => {
    await writeExecutionThreshold('review', 60, 'local')
    const settings = stored() as Stored & { thresholdPending: Record<string, { revision: number; until: number }> }
    settings.thresholdPending.review!.until = Date.now() - 1
    // O anterior da nova aplicação é o último confirmado (70), não o 60 que nunca foi auditado (rodada 5).
    const next = await writeExecutionThreshold('review', 85, 'local')
    expect(next.before).toBe(70)
    expect(stored().defaults.review.threshold).toBe(85)
    expect(await revertExecutionThreshold('review', next.before, next.revision, 'local')).toBe(true)
    expect(stored().defaults.review.threshold).toBe(70)
  })

  it('conflito persistente responde 409 sem gravar', async () => {
    const original = state.settings.updateOne
    state.settings.updateOne = vi.fn(async () => ({ matchedCount: 0, upsertedCount: 0, modifiedCount: 0 }))
    await expect(writeExecutionThreshold('triage', 60, 'local')).rejects.toMatchObject({ status: 409, code: 'SENTINEL_SETTINGS_CONFLICT' })
    state.settings.updateOne = original
    expect(stored().defaults.triage.threshold).toBe(70)
  })
})

describe('"Usar como limiar" completo: configuração, histórico e auditoria (F4, rodada 2)', () => {
  it('mesma execução, primeira ainda sem histórico: a segunda é recusada e configuração e histórico ficam com a primeira', async () => {
    // A primeira grava a configuração e atrasa antes do histórico; a segunda encontra a execução travada (F9).
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const original = state.calibrations.findById
    let calls = 0
    state.calibrations.findById = ((id: string) => {
      const chain = original(id)
      calls++
      // 2ª leitura = a da primeira aplicação antes de gravar o histórico.
      if (calls === 2) {
        const lean = chain.lean
        chain.lean = async () => {
          await gate
          return lean()
        }
      }
      return chain
    }) as typeof original
    const first = applyCalibrationThreshold('c1', 60, 'review', 'local')
    await vi.waitFor(() => expect(calls).toBe(2))
    await expect(applyCalibrationThreshold('c1', 85, 'review', 'local')).rejects.toMatchObject({ code: 'SENTINEL_THRESHOLD_PENDING' })
    release()
    await first
    expect(stored().defaults.review.threshold).toBe(60)
    expect(calibration().appliedThresholds).toMatchObject({ review: 60 })
    // Concluída, a trava sai: a próxima aplicação passa e parte do 60 auditado.
    await applyCalibrationThreshold('c1', 85, 'review', 'local')
    expect(stored().defaults.review.threshold).toBe(85)
    expect(state.audit.mock.calls.at(-1)![0]).toMatchObject({ dadosAnteriores: { limiar: 60 }, dadosNovos: { limiar: 85 } })
  })

  const expirePending = () => {
    const settings = stored() as Stored & { thresholdPending: Record<string, { until: number }> }
    settings.thresholdPending.review!.until = Date.now() - 1
  }

  it('F9 (rodada 5): a trava da primeira vence e as duas auditorias falham — fica o último limiar auditado', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    state.audit.mockImplementationOnce(async () => {
      await gate
      throw new Error('auditoria fora do ar')
    })
    const first = applyCalibrationThreshold('c1', 60, 'review', 'local')
    await vi.waitFor(() => expect(state.audit).toHaveBeenCalledTimes(1))
    expirePending()
    state.audit.mockRejectedValueOnce(new Error('auditoria fora do ar'))
    await expect(applyCalibrationThreshold('c1', 85, 'review', 'local')).rejects.toThrow('auditoria fora do ar')
    expect(stored().defaults.review.threshold).toBe(70)
    release()
    await expect(first).rejects.toThrow('auditoria fora do ar')
    expect(stored().defaults.review.threshold).toBe(70)
    expect(calibration().appliedThresholds).toMatchObject({ review: null })
  })

  it('F9 (rodada 5): trava vencida e tomada — a auditoria atrasada da primeira não a efetiva e registra o desfazer', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    state.audit.mockImplementationOnce(async () => {
      await gate
    })
    const first = applyCalibrationThreshold('c1', 60, 'review', 'local')
    await vi.waitFor(() => expect(state.audit).toHaveBeenCalledTimes(1))
    expirePending()
    state.audit.mockRejectedValueOnce(new Error('auditoria fora do ar'))
    await expect(applyCalibrationThreshold('c1', 85, 'review', 'local')).rejects.toThrow('auditoria fora do ar')
    release()
    await expect(first).rejects.toMatchObject({ code: 'SENTINEL_THRESHOLD_EXPIRED' })
    expect(stored().defaults.review.threshold).toBe(70)
    expect(calibration().appliedThresholds).toMatchObject({ review: null })
    expect(state.audit.mock.calls.at(-1)![0]).toMatchObject({ dadosNovos: { limiar: 70, origem: 'calibração desfeita' } })
  })

  it('F9 (rodada 4): duas aplicações concorrentes com falha de auditoria — fica o último limiar auditado', async () => {
    // A conferência auditada em 70. A grava 60 e espera a auditoria; B tenta 85 no meio; a auditoria de A falha.
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    state.audit.mockImplementationOnce(async () => {
      await gate
      throw new Error('auditoria fora do ar')
    })
    const first = applyCalibrationThreshold('c1', 60, 'review', 'local')
    await vi.waitFor(() => expect(state.audit).toHaveBeenCalledTimes(1))
    state.audit.mockRejectedValueOnce(new Error('auditoria fora do ar'))
    await expect(applyCalibrationThreshold('c1', 85, 'review', 'local')).rejects.toMatchObject({ code: 'SENTINEL_THRESHOLD_PENDING' })
    release()
    await expect(first).rejects.toThrow('auditoria fora do ar')
    expect(stored().defaults.review.threshold).toBe(70)
    expect(calibration().appliedThresholds).toMatchObject({ review: null })
    // A reversão soltou a trava: a próxima aplicação passa.
    state.audit.mockReset()
    state.audit.mockResolvedValue(undefined)
    await applyCalibrationThreshold('c1', 85, 'review', 'local')
    expect(stored().defaults.review.threshold).toBe(85)
  })

  it('execuções distintas ao mesmo tempo: configuração e histórico com os dois limiares, duas auditorias', async () => {
    await Promise.all([applyCalibrationThreshold('c1', 60, 'triage', 'local'), applyCalibrationThreshold('c1', 85, 'review', 'local')])
    expect(stored().defaults).toMatchObject({ triage: { threshold: 60 }, review: { threshold: 85 } })
    expect(calibration().appliedThresholds).toEqual({ triage: 60, review: 85 })
    expect(state.audit).toHaveBeenCalledTimes(2)
  })

  it('F8 (rodada 3): falha ao gravar a auditoria no armazenamento (AuditLog.create): a configuração e o histórico voltam ao que eram', async () => {
    state.audit.mockRejectedValueOnce(new Error('auditoria fora do ar'))
    await expect(applyCalibrationThreshold('c1', 60, 'review', 'local')).rejects.toThrow('auditoria fora do ar')
    expect(stored().defaults.review.threshold).toBe(70)
    expect(calibration().appliedThresholds).toMatchObject({ review: null })
  })

  it('falha no histórico: a configuração volta ao que era e nada é auditado', async () => {
    const original = state.calibrations.updateOne
    state.calibrations.updateOne = vi.fn(async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: { upsert?: boolean }) => {
      if ('appliedRevisions.review' in filter) throw new Error('histórico fora do ar')
      return original(filter, update, options)
    })
    await expect(applyCalibrationThreshold('c1', 60, 'review', 'local')).rejects.toThrow('histórico fora do ar')
    state.calibrations.updateOne = original
    expect(stored().defaults.review.threshold).toBe(70)
    expect(state.audit).not.toHaveBeenCalled()
  })

  it('F4 (rodada 3): o histórico da conferência falha depois de a triagem ser aplicada no meio — a conferência volta, a triagem fica', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const findById = state.calibrations.findById
    let calls = 0
    state.calibrations.findById = ((id: string) => {
      const chain = findById(id)
      calls++
      if (calls === 2) {
        const lean = chain.lean
        chain.lean = async () => {
          await gate
          return lean()
        }
      }
      return chain
    }) as typeof findById
    const updateOne = state.calibrations.updateOne
    state.calibrations.updateOne = vi.fn(async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: { upsert?: boolean }) => {
      if ('appliedRevisions.review' in filter) throw new Error('histórico fora do ar')
      return updateOne(filter, update, options)
    })
    const review = applyCalibrationThreshold('c1', 60, 'review', 'local')
    await vi.waitFor(() => expect(calls).toBe(2))
    // A triagem conclui normalmente enquanto a conferência espera para gravar o histórico.
    await applyCalibrationThreshold('c1', 85, 'triage', 'local')
    release()
    await expect(review).rejects.toThrow('histórico fora do ar')
    state.calibrations.updateOne = updateOne
    expect(stored().defaults).toMatchObject({ triage: { threshold: 85 }, review: { threshold: 70 } })
    expect(calibration().appliedThresholds).toMatchObject({ triage: 85, review: null })
  })

  it('F4 (rodada 3): o salvar do formulário depois da aplicação vence a reversão', async () => {
    const applied = await writeExecutionThreshold('review', 60, 'local')
    // Salvar do formulário (a biblioteca grava `settings` inteiro, sem as revisões dos limiares).
    const { thresholdRevisions: _revisions, ...saved } = stored() as Stored & { thresholdRevisions?: unknown }
    void _revisions
    state.settings.docs[0]!.settings = { ...saved, defaults: { ...saved.defaults, review: { enabled: true, threshold: 60 } } }
    expect(await revertExecutionThreshold('review', applied.before, applied.revision, 'local')).toBe(false)
    expect(stored().defaults.review.threshold).toBe(60)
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
    await writeExecutionThreshold('review', 90, 'local')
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
    await expect(writeExecutionThreshold('triage', 60, 'local')).rejects.toMatchObject({ status: 409, code: 'SENTINEL_SETTINGS_UNREADABLE' })
    expect(state.settings.docs[0]!.settings).toEqual(before)
  })
})
