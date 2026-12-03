import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryModel, type MemoryModel } from '../../helpers/memory-model'

/**
 * Revisão adversária da OPE-248 (F4): "Usar como limiar" grava só o limiar de uma execução por compara-e-grava; duas
 * aplicações simultâneas (triagem e conferência) não perdem nenhum dos dois, e a reversão de falha parcial só desfaz o
 * limiar que ainda é o gravado.
 */

const state = vi.hoisted(() => ({ model: null as unknown as MemoryModel }))

vi.mock('@/lib/db/models/Ai', () => ({
  get AiFeatureSetting() {
    return state.model
  },
}))
vi.mock('@/features/ai/server/settings', () => ({ assertCatalog: vi.fn(), availability: vi.fn(), loadFeature: vi.fn(), persistFeature: vi.fn() }))

import { writeExecutionThreshold } from '@/features/sentinel-agent/server/settings'
import { DEFAULT_SENTINEL_SETTINGS } from '@/features/sentinel-agent/schemas'

const stored = () => state.model.docs[0]!.settings as typeof DEFAULT_SENTINEL_SETTINGS & { defaults: { threshold?: number } }

beforeEach(() => {
  state.model = memoryModel()
  state.model.docs.push({ _id: 'f1', feature: 'sentinel-agent', settings: { ...DEFAULT_SENTINEL_SETTINGS, defaults: { ...DEFAULT_SENTINEL_SETTINGS.defaults, triage: { enabled: true, threshold: 70 }, review: { enabled: true, threshold: 70 } } }, updatedAt: new Date('2026-01-01T00:00:00Z'), updatedBy: 'local' })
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

  it('a reversão da falha parcial só desfaz o limiar que ainda é o desta operação', async () => {
    await writeExecutionThreshold('review', 85, 'local')
    await writeExecutionThreshold('review', 90, 'local')
    // Reverter "85 → 70" não desfaz o 90 gravado depois por outra aplicação.
    await writeExecutionThreshold('review', 70, 'local', 85)
    expect(stored().defaults.review.threshold).toBe(90)
    await writeExecutionThreshold('review', 70, 'local', 90)
    expect(stored().defaults.review.threshold).toBe(70)
  })

  it('conflito persistente responde 409 sem gravar', async () => {
    const original = state.model.updateOne
    state.model.updateOne = vi.fn(async () => ({ matchedCount: 0, upsertedCount: 0, modifiedCount: 0 }))
    await expect(writeExecutionThreshold('triage', 60, 'local')).rejects.toMatchObject({ status: 409, code: 'SENTINEL_SETTINGS_CONFLICT' })
    state.model.updateOne = original
    expect(stored().defaults.triage.threshold).toBe(70)
  })
})
