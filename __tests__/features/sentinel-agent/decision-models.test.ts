import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Modelos de decisão na nota do Agente Sentinela (OPE-268): a nota aceita `{ provider, model }` de decisão (Gemini,
 * OpenAI, Vercel AI Gateway, JEV) pela chamada única `decide()` da lib, no principal e nos fallbacks; o redator continua
 * só texto; a configuração salva com `provider: "jev"` continua valendo (vira decisão); o custo de cada chamada de
 * decisão soma no custo da avaliação; os modelos de decisão são conferidos no catálogo de decisão.
 */

const mocks = vi.hoisted(() => ({ decide: vi.fn(), stream: vi.fn(), connection: vi.fn(), list: vi.fn() }))
vi.mock('@/lib/logger', () => ({ loggerFor: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/decide', () => ({ decide: mocks.decide }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/stream', () => ({
  streamAi: async function* streamAi(request: { provider: string; model: string }) {
    yield { type: 'delta', text: mocks.stream(request) as string }
    yield { type: 'done', usage: { costUsd: 0.01 } }
  },
}))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/connection', () => ({ confirmAiProviderConnection: mocks.connection }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/catalog', () => ({ listAiModels: mocks.list }))

import { DEFAULT_EXECUTION_SETTINGS, DEFAULT_SENTINEL_SETTINGS, modelRefLabel, sentinelModelChain, sentinelSettingsSchema, withSentinelDefaults, type SentinelSettings } from '@/features/sentinel-agent/schemas'
import { scoreEntries } from '@/features/sentinel-agent/server/scorer'
import { assertScorerDecisionCatalog } from '@/features/sentinel-agent/server/decision-catalog'
import type { SentinelCall, SentinelUsage } from '@/features/sentinel-agent/server/generate'

const writer = { provider: 'anthropic' as const, model: 'claude-haiku', variant: null, fallbacks: [] }
const settings = (scorer: SentinelSettings['triage']['scorer'], writerOverride: Partial<SentinelSettings['triage']['writer']> = {}): SentinelSettings => ({
  ...DEFAULT_SENTINEL_SETTINGS,
  enabled: true,
  triage: { ...DEFAULT_EXECUTION_SETTINGS, writer: { ...writer, ...writerOverride }, scorer },
  review: { ...DEFAULT_EXECUTION_SETTINGS, writer, scorer },
})
const issues = (value: SentinelSettings) => {
  const parsed = sentinelSettingsSchema.safeParse(value)
  return parsed.success ? [] : parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
}
const call = (provider: string, model: string, modality: 'text' | 'decision'): SentinelCall => ({ provider: provider as SentinelCall['provider'], model, variant: null, modality, timeoutSeconds: 30, origin: 'sentinel-agent', decisionFeature: 'sentinel-agent-score', subject: 't1' })
// `score` do formato do JEV é a posição na escala (0 = nível 1, 4 = nível 5).
const answer = (position: number) => ({ model: 'x', answers: { level: { type: 'score', score: position } }, usage: { inputTokens: 100 }, costUsd: 0.002, apiKeyId: null })

beforeEach(() => {
  vi.clearAllMocks()
})

describe('configuração da nota por modalidade', () => {
  it('a configuração antiga com o JEV (principal e fallback) continua valendo, como decisão', () => {
    const old = { enabled: true, writer, scorer: { provider: 'anthropic', model: 'claude-haiku', variant: null, fallbacks: [{ model: 'jev/jev-latest', variant: null }] }, instructions: '', timeoutSeconds: 120 }
    const parsed = sentinelSettingsSchema.parse(withSentinelDefaults(old))
    expect(parsed.triage.scorer).toMatchObject({ provider: 'anthropic', modality: 'text', fallbacks: [{ model: 'jev/jev-latest', modality: 'decision' }] })
    const jev = sentinelSettingsSchema.parse(withSentinelDefaults({ ...old, scorer: { provider: 'jev', model: 'jev-latest', variant: null } }))
    expect(sentinelModelChain(jev.triage, 'scorer')).toEqual([{ provider: 'jev', model: 'jev-latest', variant: null, modality: 'decision' }])
  })

  it('Gemini, OpenAI e Vercel AI Gateway dão a nota com modelos de decisão, no principal e nos fallbacks', () => {
    const scorer = { provider: 'gemini' as const, model: 'gemini-decision-2', variant: null, modality: 'decision' as const, fallbacks: [{ model: 'openai/gpt-6-luna', variant: null, modality: 'decision' as const }, { model: 'vercel-gateway/google/gemini-decision-2', variant: null, modality: 'decision' as const }, { model: 'openai/gpt-6-luna', variant: null }] }
    expect(issues(settings(scorer))).toEqual([])
    // O mesmo id em texto e em decisão são modelos diferentes da corrente.
    expect(sentinelModelChain(settings(scorer).triage, 'scorer').map((ref) => `${ref.provider}/${ref.model}:${ref.modality}`)).toEqual([
      'gemini/gemini-decision-2:decision',
      'openai/gpt-6-luna:decision',
      'vercel-gateway/google/gemini-decision-2:decision',
      'openai/gpt-6-luna:text',
    ])
  })

  it('decisão num provedor sem modelos de decisão é recusada, com a posição do fallback; o redator não aceita decisão', () => {
    const anthropic = { provider: 'anthropic' as const, model: 'claude-haiku', variant: null, modality: 'decision' as const, fallbacks: [] }
    expect(issues(settings(anthropic))).toContain('triage.scorer.model: Este provedor não tem modelo desta modalidade')
    const fallback = { provider: 'gemini' as const, model: 'gemini-decision-2', variant: null, modality: 'decision' as const, fallbacks: [{ model: 'openai/gpt-5', variant: null }, { model: 'deepseek/deepseek-chat', variant: null, modality: 'decision' as const }] }
    expect(issues(settings(fallback))).toContain('triage.scorer.fallbacks.1.model: Provedor não permitido para este modelo (fallback 2)')
    const scorer = { provider: 'jev' as const, model: 'jev-latest', variant: null, modality: 'decision' as const, fallbacks: [] }
    expect(issues(settings(scorer, { fallbacks: [{ model: 'gemini/gemini-decision-2', variant: null, modality: 'decision' }] }))).toEqual(['triage.writer.fallbacks.0.model: Provedor não permitido para este modelo (fallback 1)'])
  })
})

describe('nota por decide()', () => {
  const entries = [{ id: 'I1', state: { trecho: 'a' }, text: 'a' }, { id: 'I2', state: { trecho: 'b' }, text: 'b' }]
  const options = { topics: [], deviation: false, context: '# Tarefa', extra: '' }

  it('chama decide() com o provedor e o modelo de decisão e soma o custo de cada chamada na avaliação', async () => {
    mocks.decide.mockResolvedValueOnce(answer(4)).mockResolvedValueOnce(answer(0))
    const usage: SentinelUsage = { costUsd: 0.1 }
    const scores = await scoreEntries([call('gemini', 'gemini-decision-2', 'decision')], entries, options, usage)
    expect(mocks.decide).toHaveBeenCalledTimes(2)
    expect(mocks.decide.mock.calls[0]![0]).toMatchObject({ provider: 'gemini', model: 'gemini-decision-2', state: { trecho: 'a' }, tracking: { feature: 'sentinel-agent-score', subject: 't1' } })
    expect(scores.get('I1')).toMatchObject({ score: 100 })
    expect(scores.get('I2')).toMatchObject({ score: 0 })
    expect(usage.costUsd).toBeCloseTo(0.104)
    expect(mocks.stream).not.toHaveBeenCalled()
  })

  it('um item que falha sozinho fica sem nota, sem trocar de modelo', async () => {
    mocks.decide.mockResolvedValueOnce(answer(4)).mockRejectedValueOnce(new Error('Acima do limite do modelo'))
    const usage: SentinelUsage = { costUsd: 0 }
    const scores = await scoreEntries([call('openai', 'gpt-6-luna', 'decision'), call('anthropic', 'claude-haiku', 'text')], entries, options, usage)
    expect(scores.get('I1')).toMatchObject({ score: 100 })
    expect(scores.get('I2')).toBeNull()
    expect(usage.switches ?? []).toEqual([])
  })

  it('o lote inteiro sem resposta troca para o próximo modelo de decisão da corrente', async () => {
    mocks.decide.mockImplementation(async (request: { provider: string }) => {
      if (request.provider === 'gemini') throw new Error('429')
      return answer(2)
    })
    const usage: SentinelUsage = { costUsd: 0 }
    await scoreEntries([call('gemini', 'gemini-decision-2', 'decision'), call('vercel-gateway', 'openai/gpt-6-luna-decisions', 'decision')], entries, options, usage)
    expect(usage.switches?.[0]).toMatchObject({ part: 'scorer', from: 'gemini/gemini-decision-2 (decisão)', to: 'vercel-gateway/openai/gpt-6-luna-decisions (decisão)' })
  })

  it('o mesmo id em decisão e em texto aparecem diferentes na troca e nos modelos usados (F3)', async () => {
    mocks.decide.mockRejectedValue(new Error('429'))
    mocks.stream.mockReturnValue(JSON.stringify({ items: [{ id: 'I1', level: 3, categories: [], topics: [], reason: null }, { id: 'I2', level: 3, categories: [], topics: [], reason: null }] }))
    const usage: SentinelUsage = { costUsd: 0 }
    await scoreEntries([call('openai', 'gpt-6-luna', 'decision'), call('openai', 'gpt-6-luna', 'text')], entries, options, usage)
    expect(usage.switches?.[0]).toMatchObject({ part: 'scorer', from: 'openai/gpt-6-luna (decisão)', to: 'openai/gpt-6-luna' })
    expect(usage.switches?.[0]!.from).not.toBe(usage.switches?.[0]!.to)
    expect(usage.used?.scorer).toEqual(['openai/gpt-6-luna'])
  })

  it('o JEV continua com o rótulo de sempre (sem a marca de decisão)', () => {
    expect(modelRefLabel({ provider: 'jev', model: 'jev-latest', variant: null, modality: 'decision' })).toBe('jev/jev-latest')
    expect(modelRefLabel({ provider: 'openai', model: 'gpt-6-luna', variant: 'high', modality: 'text' })).toBe('openai/gpt-6-luna (high)')
  })
})

describe('conferência no catálogo de decisão', () => {
  it('confere o principal e os fallbacks de decisão, com a posição do item; modelos de texto ficam de fora', async () => {
    mocks.connection.mockResolvedValue({ connected: true, detail: null })
    mocks.list.mockResolvedValue([{ id: 'gemini-decision-2' }])
    const scorer = { provider: 'gemini' as const, model: 'gemini-decision-2', variant: null, modality: 'decision' as const, fallbacks: [{ model: 'gemini/gemini-2.5-flash', variant: null }, { model: 'gemini/gemini-decision-9', variant: null, modality: 'decision' as const }] }
    await expect(assertScorerDecisionCatalog(true, scorer)).rejects.toThrow('Fallback 2: modelo de decisão gemini-decision-9 não está disponível')
    expect(mocks.list).toHaveBeenCalledWith('gemini', { kind: 'decision' })
    expect(mocks.list).toHaveBeenCalledTimes(1)
  })

  it('provedor desconectado só recusa com o Sentinela ligado', async () => {
    mocks.connection.mockResolvedValue({ connected: false, detail: null })
    const scorer = { provider: 'openai' as const, model: 'gpt-6-luna', variant: null, modality: 'decision' as const, fallbacks: [] }
    await expect(assertScorerDecisionCatalog(false, scorer)).resolves.toBeUndefined()
    await expect(assertScorerDecisionCatalog(true, scorer)).rejects.toThrow(/não está conectado/)
  })
})
