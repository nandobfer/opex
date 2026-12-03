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
import { applyCalibrationThreshold, getCalibration, listCalibrations } from '@/features/sentinel-agent/server/calibration'
import { DEFAULT_SENTINEL_SETTINGS } from '@/features/sentinel-agent/schemas'

type Stored = typeof DEFAULT_SENTINEL_SETTINGS & { defaults: { threshold?: number }; auditOutbox?: unknown[]; calibrationApplied?: Record<string, Record<string, number>> }
const stored = () => state.settings.docs[0]!.settings as Stored
const audits = () => state.audit.mock.calls.map(([entry]) => entry as { dadosAnteriores: { limiar: number }; dadosNovos: { limiar: number; execucao: string } })

const seed = (settings: unknown) => state.settings.docs.push({ _id: 'f1', feature: 'sentinel-agent', settings, updatedAt: new Date('2026-01-01T00:00:00Z'), updatedBy: 'local' })
const calibrationDoc = (id: string) => ({ _id: id, state: 'done', params: { sampleSize: 10, plans: true, deviations: true }, progress: { done: 1, total: 1, step: null }, report: null, appliedThreshold: null, appliedThresholds: null, createdAt: new Date(), finishedAt: new Date() })

/** `audit_logs` simulado: `_id` único (chave duplicada = 11000), como no Mongo. */
const auditLog = new Map<string, { timestamp: Date; dadosNovos: { limiar: number } }>()
const storeAudit = async (doc: { _id?: string; timestamp: Date; dadosNovos: { limiar: number } }) => {
  const id = doc._id ?? `auto-${auditLog.size}`
  if (auditLog.has(id)) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
  auditLog.set(id, doc)
}

/** `ai_feature_settings` com `feature` único, como na biblioteca: inserir de novo dá chave duplicada (11000). */
const uniqueFeature = (model: MemoryModel) => {
  const create = model.create
  model.create = async (doc: Record<string, unknown>) => {
    if (model.docs.some((item) => item.feature === doc.feature)) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
    return create(doc)
  }
  return model
}

beforeEach(() => {
  state.settings = uniqueFeature(memoryModel())
  state.calibrations = memoryModel()
  state.audit.mockReset()
  auditLog.clear()
  state.audit.mockImplementation(storeAudit)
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
    state.audit.mockImplementation(storeAudit)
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
    const { settings, revision } = await loadSentinelSettings()
    // Com o `AuditLog` fora do ar durante o salvar, a auditoria pendente continua na fila.
    state.audit.mockRejectedValue(new Error('auditoria fora do ar'))
    await saveSentinelSettings({ ...settings, instructions: 'Seja breve.' }, 'local', revision)
    expect(stored().instructions).toBe('Seja breve.')
    expect(stored().calibrationApplied).toMatchObject({ c1: { review: 60 }, c2: { triage: 80, review: 85 } })
    expect(stored().auditOutbox).toHaveLength(1)
  })

  it('F16: duas primeiras aplicações concorrentes sem documento salvo e SEM o índice de `feature` — um documento só, nenhuma sobrescreve a outra', async () => {
    // Só a unicidade do `_id` (que o Mongo sempre garante): o índice único de `feature` ainda não existe.
    const model = memoryModel()
    const create = model.create
    model.create = async (doc: Record<string, unknown>) => {
      if (doc._id !== undefined && model.docs.some((item) => String(item._id) === String(doc._id))) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
      return create(doc)
    }
    state.settings = model
    await Promise.all([applyCalibrationThreshold('c1', 60, 'triage', 'local'), applyCalibrationThreshold('c2', 85, 'review', 'local')])
    expect(state.settings.docs).toHaveLength(1)
    expect(stored().defaults).toMatchObject({ triage: { threshold: 60 }, review: { threshold: 85 } })
    expect(stored().calibrationApplied).toMatchObject({ c1: { triage: 60 }, c2: { review: 85 } })
    expect(audits().map((entry) => [entry.dadosNovos.execucao, entry.dadosNovos.limiar]).sort()).toEqual([['Conferência de desvios', 85], ['Triagem do plano', 60]])
    expect(stored().auditOutbox).toEqual([])
  })

  it('F17: salvar a triagem a partir de um formulário anterior ao limiar aplicado na conferência é recusado (409) e não desfaz o limiar', async () => {
    const loaded = await loadSentinelSettings()
    await applyCalibrationThreshold('c1', 85, 'review', 'local')
    const form = { ...loaded.settings, triage: { ...loaded.settings.triage, timeoutSeconds: 300 } }
    await expect(saveSentinelSettings(form, 'local', loaded.revision)).rejects.toMatchObject({ status: 409, code: 'SENTINEL_SETTINGS_STALE' })
    expect(stored().defaults.review.threshold).toBe(85)
    expect(stored().triage.timeoutSeconds).not.toBe(300)
    // Recarregado, o mesmo salvar passa e mantém os 85% da conferência.
    const fresh = await loadSentinelSettings()
    await saveSentinelSettings({ ...fresh.settings, triage: { ...fresh.settings.triage, timeoutSeconds: 300 } }, 'local', fresh.revision)
    expect(stored().triage.timeoutSeconds).toBe(300)
    expect(stored().defaults.review.threshold).toBe(85)
  })

  it('F17: a entrega da fila de auditoria não torna o formulário desatualizado', async () => {
    state.audit.mockRejectedValueOnce(new Error('auditoria fora do ar'))
    await applyCalibrationThreshold('c1', 85, 'review', 'local')
    const loaded = await loadSentinelSettings()
    expect(await flushSentinelAuditOutbox()).toBe(0)
    await saveSentinelSettings({ ...loaded.settings, instructions: 'Seja breve.' }, 'local', loaded.revision)
    expect(stored().instructions).toBe('Seja breve.')
  })

  it('conflito persistente responde 409 sem gravar', async () => {
    const original = state.settings.updateOne
    state.settings.updateOne = vi.fn(async () => ({ matchedCount: 0, upsertedCount: 0, modifiedCount: 0 }))
    await expect(applyExecutionThreshold('c1', 'triage', 60, 'local')).rejects.toMatchObject({ status: 409, code: 'SENTINEL_SETTINGS_CONFLICT' })
    state.settings.updateOne = original
    expect(stored().defaults.triage.threshold).toBe(70)
    expect(state.audit).not.toHaveBeenCalled()
  })

  it('F12: a reserva vence com o primeiro envio em andamento — o mesmo evento fica UMA vez em audit_logs', async () => {
    state.audit.mockRejectedValueOnce(new Error('auditoria fora do ar'))
    await applyExecutionThreshold('c1', 'review', 60, 'local')
    await flushSentinelAuditOutbox().catch(() => undefined)
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    state.audit.mockImplementationOnce(async (doc) => {
      await gate
      return storeAudit(doc)
    })
    const slow = flushSentinelAuditOutbox()
    await vi.waitFor(() => expect(state.audit).toHaveBeenCalledTimes(2))
    // A reserva do primeiro envio vence; outro envio assume e entrega.
    const outbox = stored().auditOutbox as { claimedUntil: number }[]
    outbox[0]!.claimedUntil = Date.now() - 1
    await flushSentinelAuditOutbox()
    release()
    await slow
    expect(auditLog.size).toBe(1)
    expect(stored().auditOutbox).toEqual([])
  })

  it('F14: a entrega atrasada da primeira não aparece como a mais recente — o instante é o da efetivação', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    state.audit.mockImplementationOnce(async (doc) => {
      await gate
      return storeAudit(doc)
    })
    const first = applyCalibrationThreshold('c1', 60, 'review', 'local')
    await vi.waitFor(() => expect(state.audit).toHaveBeenCalledTimes(1))
    await applyCalibrationThreshold('c2', 85, 'review', 'local')
    release()
    await first
    const trail = [...auditLog.values()].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime()).map((entry) => entry.dadosNovos.limiar)
    expect(trail).toEqual([60, 85])
    expect(stored().defaults.review.threshold).toBe(85)
  })

  it('F13: aplicar num relatório antigo depois dos 20 visíveis não apaga o aplicado de nenhum deles', async () => {
    state.calibrations = memoryModel()
    const base = Date.now()
    for (let index = 0; index <= 20; index++) state.calibrations.docs.push({ ...calibrationDoc(`k${index}`), createdAt: new Date(base + index * 1000) })
    // k1..k20 são os 20 mais recentes; k0 é o 21º (fora da lista).
    for (let index = 1; index <= 20; index++) await applyCalibrationThreshold(`k${index}`, 50 + index, 'review', 'local')
    await applyCalibrationThreshold('k0', 90, 'review', 'local')
    const list = await listCalibrations()
    expect(list.map((entry) => entry.id)).not.toContain('k0')
    for (const entry of list) expect(entry.appliedThresholds.review).toBe(50 + Number(entry.id.slice(1)))
  })

  it('F15: a lista lida antes da gravação não apaga a aplicação concorrente de uma calibração criada depois', async () => {
    state.calibrations = memoryModel()
    const base = Date.now() - 60_000
    for (let index = 1; index <= 20; index++) state.calibrations.docs.push({ ...calibrationDoc(`k${index}`), createdAt: new Date(base + index * 1000) })
    // A primeira requisição (k5) fica suspensa logo depois de ler a lista visível.
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const find = state.calibrations.find
    let suspended = false
    state.calibrations.find = ((filter?: Record<string, unknown>) => {
      const chain = find(filter)
      if (!suspended) {
        suspended = true
        const lean = chain.lean
        chain.lean = async () => {
          const result = await lean()
          await gate
          return result
        }
      }
      return chain
    }) as typeof find
    const first = applyCalibrationThreshold('k5', 60, 'review', 'local')
    await vi.waitFor(() => expect(suspended).toBe(true))
    // Outra aba: uma calibração nova conclui e tem o limiar aplicado.
    state.calibrations.docs.push({ ...calibrationDoc('k21'), createdAt: new Date(base + 21_000) })
    await applyCalibrationThreshold('k21', 85, 'review', 'local')
    release()
    await first
    state.calibrations.find = find
    const list = await listCalibrations()
    expect(list.find((entry) => entry.id === 'k21')!.appliedThresholds.review).toBe(85)
    expect(list.find((entry) => entry.id === 'k5')!.appliedThresholds.review).toBe(60)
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
