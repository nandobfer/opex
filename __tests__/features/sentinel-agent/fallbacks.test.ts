import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Fallbacks do Agente Sentinela (D12, dono em 01/12/2026): uma lista para o redator e outra para a nota, de qualquer
 * provedor (`provedor/modelo`), tentados em ordem só em falha do provedor; a lista da nota aceita o JEV e modelos de
 * texto; só no padrão global.
 */

const mocks = vi.hoisted(() => ({ decide: vi.fn(), stream: vi.fn(), warn: vi.fn() }))
vi.mock('@/lib/logger', () => ({ loggerFor: () => ({ info: vi.fn(), warn: mocks.warn, error: vi.fn() }) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/decide', () => ({ decide: mocks.decide }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/stream', () => ({
  streamAi: async function* streamAi(request: { provider: string; model: string }) {
    const result = mocks.stream(request) as { error?: string; text?: string }
    if (result.error) {
      yield { type: 'error', message: result.error }
      return
    }
    yield { type: 'delta', text: result.text ?? '' }
    yield { type: 'done', usage: { costUsd: 0.01 } }
  },
}))

import { DEFAULT_EXECUTION_SETTINGS, DEFAULT_SENTINEL_SETTINGS, sentinelModelChain, sentinelSettingsSchema, splitModelRef, withSentinelDefaults, type SentinelSettings } from '@/features/sentinel-agent/schemas'
import { centralSentinelSchema } from '@/features/sentinel-agent/schemas'
import { CHAIN_EXHAUSTED_MESSAGE, mergeUsage, modelSwitchNotice, runSentinelChain } from '@/features/sentinel-agent/server/model-chain'
import { scoreEntries } from '@/features/sentinel-agent/server/scorer'
import { modelsUsedOf, type SentinelCall, type SentinelUsage } from '@/features/sentinel-agent/server/generate'

// OPE-248: os fallbacks são de cada execução; aqui a triagem recebe as listas e a conferência fica com os principais.
const models: Pick<SentinelSettings['triage'], 'writer' | 'scorer'> = {
  writer: { provider: 'anthropic', model: 'claude-haiku', variant: null, fallbacks: [] },
  scorer: { provider: 'jev', model: 'jev-latest', variant: null, fallbacks: [] },
}
const settings = (overrides: Partial<Pick<SentinelSettings['triage'], 'writer' | 'scorer'>> = {}): SentinelSettings => ({
  ...DEFAULT_SENTINEL_SETTINGS,
  enabled: true,
  triage: { ...DEFAULT_EXECUTION_SETTINGS, ...models, ...overrides },
  review: { ...DEFAULT_EXECUTION_SETTINGS, ...models },
})
const issues = (value: SentinelSettings) => {
  const parsed = sentinelSettingsSchema.safeParse(value)
  return parsed.success ? [] : parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
}
const call = (provider: string, model: string): SentinelCall => ({ provider: provider as SentinelCall['provider'], model, variant: null, modality: provider === 'jev' ? 'decision' : 'text', timeoutSeconds: 30, origin: 'sentinel-agent', decisionFeature: 'sentinel-agent-score', subject: 't1' })

beforeEach(() => {
  vi.clearAllMocks()
})

describe('configuração dos fallbacks (D12)', () => {
  it('até 5 itens por parte', () => {
    const many = Array.from({ length: 6 }, (_, index) => ({ model: `openai/gpt-${index}`, variant: null }))
    expect(issues(settings({ writer: { provider: 'anthropic', model: 'claude-haiku', variant: null, fallbacks: many } })).length).toBeGreaterThan(0)
  })

  it('igual ao principal e repetido são recusados', () => {
    const value = settings({ writer: { provider: 'anthropic', model: 'claude-haiku', variant: null, fallbacks: [{ model: 'anthropic/claude-haiku', variant: null }, { model: 'openai/gpt-5', variant: null }, { model: 'openai/gpt-5', variant: null }] } })
    const found = issues(value)
    expect(found.some((issue) => issue.startsWith('triage.writer.fallbacks.0'))).toBe(true)
    expect(found.some((issue) => issue.startsWith('triage.writer.fallbacks.2'))).toBe(true)
    expect(found.some((issue) => issue.startsWith('review.'))).toBe(false)
  })

  it('JEV é recusado no redator e aceito na nota (D12c); texto é aceito nas duas', () => {
    expect(issues(settings({ writer: { provider: 'anthropic', model: 'claude-haiku', variant: null, fallbacks: [{ model: 'jev/jev-latest', variant: null }] } }))).toEqual(['triage.writer.fallbacks.0.model: Provedor não permitido para este modelo (fallback 1)'])
    expect(issues(settings({ scorer: { provider: 'anthropic', model: 'claude-haiku', variant: null, fallbacks: [{ model: 'jev/jev-latest', variant: null }] } }))).toEqual([])
    expect(issues(settings({ scorer: { provider: 'jev', model: 'jev-latest', variant: null, fallbacks: [{ model: 'openai/gpt-5', variant: null }] } }))).toEqual([])
  })

  it('provedor desconhecido e o OpenCode de sessão são recusados', () => {
    expect(issues(settings({ writer: { provider: 'anthropic', model: 'claude-haiku', variant: null, fallbacks: [{ model: 'inventado/x', variant: null }] } }))).toHaveLength(1)
    expect(issues(settings({ scorer: { provider: 'jev', model: 'jev-latest', variant: null, fallbacks: [{ model: 'opencode/anthropic/claude', variant: null }] } }))).toHaveLength(1)
  })

  it('configuração salva antes dos fallbacks recebe listas vazias', () => {
    const old = { enabled: true, instructions: '', defaults: DEFAULT_SENTINEL_SETTINGS.defaults, timeoutSeconds: 120, writer: { provider: 'anthropic', model: 'claude-haiku', variant: null }, scorer: { provider: 'jev', model: 'jev-latest', variant: null } }
    const parsed = sentinelSettingsSchema.parse(withSentinelDefaults(old))
    for (const execution of ['triage', 'review'] as const) {
      expect(parsed[execution].writer.fallbacks).toEqual([])
      expect(parsed[execution].scorer.fallbacks).toEqual([])
    }
  })

  it('a corrente separa o provedor no primeiro "/" (ids do Vercel AI Gateway)', () => {
    expect(splitModelRef('vercel-gateway/anthropic/claude-sonnet')).toEqual({ provider: 'vercel-gateway', model: 'anthropic/claude-sonnet' })
    const chain = sentinelModelChain(settings({ scorer: { provider: 'jev', model: 'jev-latest', variant: null, fallbacks: [{ model: 'vercel-gateway/anthropic/claude-sonnet', variant: 'high' }] } }).triage, 'scorer')
    expect(chain).toEqual([
      { provider: 'jev', model: 'jev-latest', variant: null, modality: 'decision' },
      { provider: 'vercel-gateway', model: 'anthropic/claude-sonnet', variant: 'high', modality: 'text' },
    ])
  })

  it('só no padrão global: a política da central não tem fallbacks (D12e)', () => {
    expect(Object.keys(centralSentinelSchema.shape)).not.toContain('fallbacks')
    expect(Object.keys(centralSentinelSchema.shape)).not.toContain('writer')
  })
})

describe('corrente de modelos (D12d)', () => {
  it('falha do provedor troca para o próximo e registra a troca; a corrente fica "pegajosa"', async () => {
    const usage: SentinelUsage = { costUsd: 0 }
    const chain = [call('anthropic', 'claude-haiku'), call('openai', 'gpt-5')]
    const attempt = vi.fn(async (entry: SentinelCall) => {
      if (entry.provider === 'anthropic') throw new Error('429 limite de uso')
      return 'ok'
    })
    expect((await runSentinelChain('writer', chain, usage, attempt)).value).toBe('ok')
    expect(usage.switches).toEqual([expect.objectContaining({ part: 'writer', from: 'anthropic/claude-haiku', to: 'openai/gpt-5', reason: '429 limite de uso', index: 1, total: 1 })])
    expect(modelSwitchNotice(usage.switches![0]!)).toBe('Agente Sentinela (redator): anthropic/claude-haiku falhou (429 limite de uso): continuando com openai/gpt-5 — fallback 1 de 1.')
    attempt.mockClear()
    await runSentinelChain('writer', chain, usage, attempt)
    // A segunda chamada já começa pelo modelo que funcionou.
    expect(attempt.mock.calls.map(([entry]) => entry.provider)).toEqual(['openai'])
  })

  it('corrente esgotada falha com "Todos os modelos de fallback também falharam"', async () => {
    const chain = [call('anthropic', 'a'), call('openai', 'b')]
    await expect(runSentinelChain('writer', chain, { costUsd: 0 }, async () => Promise.reject(new Error('fora do ar')))).rejects.toThrow(CHAIN_EXHAUSTED_MESSAGE)
  })

  it('cancelamento da mesa não troca de modelo', async () => {
    const controller = new AbortController()
    const attempt = vi.fn(async () => {
      controller.abort()
      throw new Error('cancelado')
    })
    await expect(runSentinelChain('writer', [call('anthropic', 'a'), call('openai', 'b')], { costUsd: 0 }, attempt, controller.signal)).rejects.toThrow()
    expect(attempt).toHaveBeenCalledTimes(1)
  })

  it('OPE-248 (F6): registra os modelos que de fato responderam, por parte', async () => {
    const usage: SentinelUsage = { costUsd: 0 }
    await runSentinelChain('scorer', [call('anthropic', 'a'), call('openai', 'b')], usage, async (entry) => {
      if (entry.provider === 'anthropic') throw new Error('fora do ar')
      return 'ok'
    })
    expect(modelsUsedOf(usage)).toEqual({ writer: [], scorer: ['openai/b'] })
  })

  it('OPE-248 (F3): avaliações isoladas — o fallback da triagem não faz a conferência pular o principal; só custo e trocas somam', async () => {
    const total: SentinelUsage = { costUsd: 0 }
    const triage: SentinelUsage = { costUsd: 0.1 }
    await runSentinelChain('scorer', [call('anthropic', 't1'), call('openai', 't2')], triage, async (entry) => {
      if (entry.model === 't1') throw new Error('429')
      return 'ok'
    })
    mergeUsage(total, triage)
    const review: SentinelUsage = { costUsd: 0.2 }
    const attempt = vi.fn<(entry: SentinelCall) => Promise<string>>(async () => 'ok')
    await runSentinelChain('scorer', [call('jev', 'r1'), call('openai', 'r2')], review, attempt)
    mergeUsage(total, review)
    expect(attempt.mock.calls.map(([entry]) => entry.model)).toEqual(['r1'])
    expect(total.costUsd).toBeCloseTo(0.3)
    expect(total.switches).toHaveLength(1)
    expect(total.chainStart).toBeUndefined()
    expect(total.used).toEqual({ scorer: ['openai/t2', 'jev/r1'] })
  })
})

describe('nota com fallback (D12c/D12d)', () => {
  const entries = [{ id: 'I1', state: { trecho: 'a' }, text: 'a' }, { id: 'I2', state: { trecho: 'b' }, text: 'b' }]
  const options = { topics: [], deviation: false, context: '# Tarefa', extra: '' }
  const textScores = JSON.stringify({ items: [{ id: 'I1', level: 5, categories: [], topics: [], reason: 'decisão' }, { id: 'I2', level: 1, categories: [], topics: [], reason: null }] })

  it('JEV fora do ar: um modelo de texto dá a nota no mesmo formato', async () => {
    mocks.decide.mockRejectedValue(new Error('JEV indisponível'))
    mocks.stream.mockReturnValue({ text: textScores })
    const usage: SentinelUsage = { costUsd: 0 }
    const scores = await scoreEntries([call('jev', 'jev-latest'), call('anthropic', 'claude-haiku')], entries, options, usage)
    expect(scores.get('I1')).toMatchObject({ score: 100 })
    expect(scores.get('I2')).toMatchObject({ score: 0 })
    expect(usage.switches?.[0]).toMatchObject({ part: 'scorer', from: 'jev/jev-latest', to: 'anthropic/claude-haiku' })
  })

  it('resposta fora do formato não troca de modelo: os itens ficam sem nota', async () => {
    mocks.stream.mockReturnValueOnce({ text: 'não é JSON' })
    const usage: SentinelUsage = { costUsd: 0 }
    await expect(scoreEntries([call('anthropic', 'a'), call('openai', 'b')], entries, options, usage)).rejects.toThrow(/Nenhum item recebeu nota/)
    expect(mocks.stream).toHaveBeenCalledTimes(1)
    expect(usage.switches ?? []).toEqual([])
  })

  it('OPE-239: resposta da nota fora do formato registra só o diagnóstico, sem o texto', async () => {
    const answer = '{"itens":[{"id":"I1","level":5,"reason":"RESPOSTA-SECRETA"}]}'
    mocks.stream.mockReturnValueOnce({ text: answer })
    await expect(scoreEntries([call('anthropic', 'a')], entries, options, { costUsd: 0 })).rejects.toThrow(/Nenhum item recebeu nota/)
    const warned = mocks.warn.mock.calls.find(([, message]) => message === '[sentinela] resposta da nota sem a lista de itens')
    expect(warned?.[0]).toEqual({ reason: 'schema', candidates: 1, invalid: 0, issues: ['items:invalid_type'], length: answer.length })
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('RESPOSTA-SECRETA')
  })

  it('OPE-239: nota com crases dentro das strings é lida sem aviso', async () => {
    mocks.stream.mockReturnValueOnce({ text: '```json\n' + JSON.stringify({ items: [{ id: 'I1', level: 5, categories: [], topics: [], reason: 'Muda o bloco ```diff e `{`' }] }) + '\n```' })
    const scores = await scoreEntries([call('anthropic', 'a')], entries, options, { costUsd: 0 })
    expect(scores.get('I1')).toMatchObject({ score: 100, reason: 'Muda o bloco ```diff e `{`' })
    expect(mocks.warn).not.toHaveBeenCalledWith(expect.anything(), '[sentinela] resposta da nota sem a lista de itens')
  })

  it('todos os modelos falham: a avaliação falha com a mensagem da corrente esgotada', async () => {
    mocks.decide.mockRejectedValue(new Error('JEV indisponível'))
    mocks.stream.mockReturnValue({ error: 'provedor fora do ar' })
    await expect(scoreEntries([call('jev', 'jev-latest'), call('anthropic', 'a')], entries, options, { costUsd: 0 })).rejects.toThrow(CHAIN_EXHAUSTED_MESSAGE)
  })
})
