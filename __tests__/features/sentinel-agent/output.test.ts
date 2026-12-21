import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Saída ao vivo do Agente Sentinela na Saída da IA (OPE-235): cada chamada de modelo vira um bloco (título, modelo e
 * o texto chegando aos poucos), sempre fechado — também em erro; a nota por um modelo de decisão (OPE-268), que não gera texto, mostra o
 * andamento de cada lote. Sem destino (calibração), nada é publicado.
 */

const mocks = vi.hoisted(() => ({ decide: vi.fn(), stream: vi.fn() }))
vi.mock('@/lib/logger', () => ({ loggerFor: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/decide', () => ({ decide: mocks.decide }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/stream', () => ({
  streamAi: async function* streamAi(request: { provider: string; model: string; signal: AbortSignal }) {
    const result = mocks.stream(request) as { chunks?: string[]; error?: string; noDone?: boolean; hang?: boolean }
    for (const chunk of result.chunks ?? []) yield { type: 'delta', text: chunk }
    // Como o `streamAi` real: o abort (tempo ou cancelamento) encerra o stream em silêncio, sem `error` nem `done`.
    if (result.hang) {
      if (!request.signal.aborted) await new Promise((resolve) => request.signal.addEventListener('abort', resolve, { once: true }))
      return
    }
    if (result.noDone) return
    if (result.error) {
      yield { type: 'error', message: result.error }
      return
    }
    yield { type: 'done', usage: { costUsd: 0.01 } }
  },
}))

import { generateText, sentinelTimeoutMessage, UNFINISHED_RESPONSE_MESSAGE, type SentinelCall } from '@/features/sentinel-agent/server/generate'
import { scoreEntries } from '@/features/sentinel-agent/server/scorer'
import { hideModelBlocks, sentinelTurnModel, sentinelTurnOutcome, sentinelTurnTitle, sentinelUnavailableNotice, stepClosing, stepOpening, stepProgress, statusLine } from '@/features/sentinel-agent/output'
import { DEFAULT_SENTINEL_SETTINGS } from '@/features/sentinel-agent/schemas'

const call = (provider: string, model: string, onText?: (text: string) => void): SentinelCall => ({ provider: provider as SentinelCall['provider'], model, variant: null, modality: provider === 'jev' ? 'decision' : 'text', timeoutSeconds: 30, origin: 'sentinel-agent', decisionFeature: 'sentinel-agent-score', subject: 't1', ...(onText ? { onText } : {}) })

beforeEach(() => {
  vi.clearAllMocks()
})

describe('generateText ao vivo', () => {
  it('publica abertura, pedaços e fechamento na ordem; o texto devolvido não muda', async () => {
    mocks.stream.mockReturnValue({ chunks: ['{"items":', '[]}'] })
    const chunks: string[] = []
    const usage = { costUsd: 0 }
    const text = await generateText(call('anthropic', 'claude-haiku', (chunk) => chunks.push(chunk)), { instructions: 'i', prompt: 'p', step: 'Dividindo o plano em itens' }, usage)
    expect(text).toBe('{"items":[]}')
    expect(chunks).toEqual([stepOpening('Dividindo o plano em itens', 'anthropic/claude-haiku'), '{"items":', '[]}', stepClosing()])
    expect(chunks[0]).toContain('````json')
    expect(usage.costUsd).toBe(0.01)
  })

  it('erro no meio: o bloco fecha e o erro sobe', async () => {
    mocks.stream.mockReturnValue({ chunks: ['{"ite'], error: 'provedor fora do ar' })
    const chunks: string[] = []
    await expect(generateText(call('anthropic', 'claude-haiku', (chunk) => chunks.push(chunk)), { instructions: 'i', prompt: 'p', step: 'x' }, { costUsd: 0 })).rejects.toThrow('provedor fora do ar')
    expect(chunks.slice(1)).toEqual(['{"ite', stepClosing()])
  })

  it('OPE-244 (D1): stream sem `done` lança "o provedor encerrou a resposta sem concluir" e o bloco fecha', async () => {
    mocks.stream.mockReturnValue({ chunks: ['{"ca'], noDone: true })
    const chunks: string[] = []
    await expect(generateText(call('anthropic', 'claude-haiku', (chunk) => chunks.push(chunk)), { instructions: 'i', prompt: 'p', step: 'x' }, { costUsd: 0 })).rejects.toThrow(UNFINISHED_RESPONSE_MESSAGE)
    expect(chunks.at(-1)).toBe(stepClosing())
  })

  it('OPE-244 (D1): tempo esgotado lança a mensagem do prazo (para a corrente trocar de modelo)', async () => {
    mocks.stream.mockReturnValue({ hang: true })
    await expect(generateText({ ...call('anthropic', 'claude-haiku'), timeoutSeconds: 0.05 }, { instructions: 'i', prompt: 'p' }, { costUsd: 0 })).rejects.toThrow(sentinelTimeoutMessage(0.05))
  })

  it('OPE-244: cancelamento da mesa relança o motivo do abort, sem a mensagem do prazo', async () => {
    mocks.stream.mockReturnValue({ hang: true })
    const controller = new AbortController()
    const pending = generateText({ ...call('anthropic', 'claude-haiku'), signal: controller.signal }, { instructions: 'i', prompt: 'p' }, { costUsd: 0 })
    controller.abort(new Error('mesa parada'))
    await expect(pending).rejects.toThrow('mesa parada')
  })

  it('OPE-244 (D2): `done` com texto vazio não é falha (vai ao parser)', async () => {
    mocks.stream.mockReturnValue({ chunks: [] })
    expect(await generateText(call('anthropic', 'claude-haiku'), { instructions: 'i', prompt: 'p' }, { costUsd: 0 })).toBe('')
  })

  it('OPE-244: mensagem do prazo em minutos ou segundos', () => {
    expect(sentinelTimeoutMessage(600)).toBe('o modelo não terminou em 10 min (tempo máximo da configuração)')
    expect(sentinelTimeoutMessage(30)).toBe('o modelo não terminou em 30 s (tempo máximo da configuração)')
  })

  it('sem destino (calibração), nada é publicado', async () => {
    mocks.stream.mockReturnValue({ chunks: ['ok'] })
    expect(await generateText(call('anthropic', 'claude-haiku'), { instructions: 'i', prompt: 'p' }, { costUsd: 0 })).toBe('ok')
  })
})

/**
 * OPE-249 (F2 da revisão adversária): a conferência de desvios não repete na Saída da IA as notas e explicações por
 * trecho (ficam só na aba Sentinela): ao vivo só o andamento, e na reabertura de mesas antigas os blocos brutos somem.
 */
describe('OPE-249: conferência de desvios só com o andamento na Saída da IA', () => {
  it('`progressOnly`: publica o título do passo e o modelo, sem o texto do modelo; o texto devolvido não muda', async () => {
    const explanations = '{"items":[{"id":"H1","changed":"Criou a rota em src/app/api/x/route.ts"}]}'
    mocks.stream.mockReturnValue({ chunks: [explanations] })
    const chunks: string[] = []
    const text = await generateText({ ...call('anthropic', 'claude-haiku', (chunk) => chunks.push(chunk)), progressOnly: true }, { instructions: 'i', prompt: 'p', step: 'Explicando os desvios — lote 1 de 1' }, { costUsd: 0 })
    expect(text).toBe(explanations)
    expect(chunks).toEqual([stepProgress('Explicando os desvios — lote 1 de 1', 'anthropic/claude-haiku')])
    expect(chunks.join('')).not.toContain('route.ts')
    expect(chunks.join('')).not.toContain('````')
  })

  it('mesa gravada antes: os blocos de resposta (inclusive um aberto) somem e o andamento fica', () => {
    const raw = [
      statusLine('_Diff lido: 19 trechos em 7 arquivos._'),
      stepOpening('Nota dos trechos — lote 1 de 2', 'anthropic/claude-haiku'),
      '{"items":[{"id":"H1","reason":"src/a.ts"}]}',
      stepClosing(),
      stepOpening('Explicando os desvios — lote 1 de 1', 'anthropic/claude-haiku'),
      '{"items":[{"id":"H1","changed":"mexeu em src/b.ts',
    ].join('')
    const shown = hideModelBlocks(raw)
    expect(shown).toContain('Diff lido: 19 trechos em 7 arquivos.')
    expect(shown).toContain('**Nota dos trechos — lote 1 de 2**')
    expect(shown).toContain('**Explicando os desvios — lote 1 de 1**')
    for (const hidden of ['src/a.ts', 'src/b.ts', '````', '"items"']) expect(shown).not.toContain(hidden)
  })
})

describe('nota ao vivo', () => {
  const entries = [{ id: 'I1', state: { trecho: 'a' }, text: 'a' }, { id: 'I2', state: { trecho: 'b' }, text: 'b' }]
  const options = { topics: [], deviation: true, context: '# Tarefa', extra: '' }
  const textScores = JSON.stringify({ items: [{ id: 'I1', level: 5, categories: [], topics: [], reason: null, inPlan: 0.1 }, { id: 'I2', level: 1, categories: [], topics: [], reason: null, inPlan: 0.9 }] })

  it('modelo de texto: bloco com o título do lote ("Nota dos trechos — lote 1 de 1")', async () => {
    mocks.stream.mockReturnValue({ chunks: [textScores] })
    const chunks: string[] = []
    await scoreEntries([call('anthropic', 'claude-haiku', (chunk) => chunks.push(chunk))], entries, options, { costUsd: 0 })
    expect(chunks[0]).toBe(stepOpening('Nota dos trechos — lote 1 de 1', 'anthropic/claude-haiku'))
    expect(chunks.join('')).toContain(textScores)
  })

  it('JEV fora do ar: as linhas do lote aparecem e o fallback de texto abre o próprio bloco', async () => {
    mocks.decide.mockRejectedValue(new Error('JEV indisponível'))
    mocks.stream.mockReturnValue({ chunks: [textScores] })
    const chunks: string[] = []
    const sink = (chunk: string) => chunks.push(chunk)
    await scoreEntries([call('jev', 'jev-latest', sink), call('anthropic', 'claude-haiku', sink)], entries, options, { costUsd: 0 })
    const output = chunks.join('')
    expect(output).toContain('Nota por jev/jev-latest — lote 1 de 1 (2 itens)…')
    expect(output).toContain('0 de 2 com nota.')
    expect(output.indexOf('com nota.')).toBeLessThan(output.indexOf('**Nota dos trechos — lote 1 de 1** · `anthropic/claude-haiku`'))
  })
})

describe('cabeçalho e fim do turno', () => {
  it('títulos, modelo principal e desfecho', () => {
    expect(sentinelTurnTitle({ kind: 'triage', planVersion: 3 })).toBe('Agente Sentinela · triagem do plano v3')
    expect(sentinelTurnTitle({ kind: 'review', fix: true })).toBe('Agente Sentinela · conferência de desvios (correção)')
    const settings = { ...DEFAULT_SENTINEL_SETTINGS.triage, writer: { provider: 'anthropic' as const, model: 'claude-haiku', variant: null, fallbacks: [] } }
    expect(sentinelTurnModel(settings, 'writer')).toBe('anthropic/claude-haiku')
    expect(sentinelTurnModel(settings, 'scorer')).toBeNull()
  })

  it('OPE-248: aviso da execução ligada mas indisponível', () => {
    expect(sentinelUnavailableNotice('review', 'Conecte o provedor.')).toBe('Agente Sentinela: a conferência de desvios está ligada, mas indisponível (Conecte o provedor); a mesa seguiu sem ela.')
    expect(sentinelTurnModel(null, 'writer')).toBeNull()
    expect(sentinelTurnOutcome('review', false)).toBe('succeeded')
    expect(sentinelTurnOutcome('failed', false)).toBe('failed')
    expect(sentinelTurnOutcome('failed', true)).toBe('interrupted')
  })
})
