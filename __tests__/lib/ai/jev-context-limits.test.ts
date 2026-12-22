import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * OPE-269: o JEV aceita 64 mil tokens por requisição e 32 mil para o estado com uma pergunta, e quem conta é o provedor.
 * A estimativa local do `decide()` (4 caracteres por token) não pode barrar um acervo que ele aceita. O adaptador do JEV
 * é o real (o do patch em `patches/`): só a chave, o registro de uso e a resposta HTTP são simulados.
 */

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), usage: vi.fn() }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/api-keys', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchWithKeyFailover: async (_id: string, _label: string, call: (key: { id: string; name: string; apiKey: string }) => Promise<Response>) => {
    const key = { id: 'key_jev', name: 'Principal', apiKey: 'segredo' }
    return { response: await call(key), key }
  },
}))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/record-jev-usage', () => ({ recordJevUsage: mocks.usage }))

import { buildJevRouterQuestions } from '@/features/adversarial-agent/mentor/prompt'
import { decide } from '@nandobfer/integracoes/modules/integrations/ia/ai/decide'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const ask = (state: Record<string, unknown>) => decide({ provider: 'jev', model: 'jev-latest', state, questions: buildJevRouterQuestions(['developer-global', 'developer-central'], ''), tracking: { feature: 'adversarial-mentor-router', subject: 'reorg' } })
const failureOf = (call: Promise<unknown>) => call.then(() => { throw new Error('deveria falhar') }, (error: Error) => error.message)

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', mocks.fetch)
})
afterEach(() => vi.unstubAllGlobals())

describe('limites do JEV na chamada única', () => {
  it('Triador com acervo estimado acima de 64 mil tokens chega ao JEV, que decide se aceita', async () => {
    mocks.fetch.mockResolvedValue(json({ model: 'jev-1.16.0', answers: { target: { type: 'choice', choice: 'developer-global', confidence: 0.9, probabilities: {} } }, usage: { input_tokens: 31_000, output_tokens: 0 } }))
    const state = { listas: Array.from({ length: 3500 }, (_, index) => `Memória ${index}: ${'resumo '.repeat(12)}`) }
    expect(JSON.stringify(state).length / 4).toBeGreaterThan(64_000)
    const result = await ask(state)
    expect(result.answers.target).toMatchObject({ type: 'choice', choice: 'developer-global' })
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    const [url, init] = mocks.fetch.mock.calls[0]!
    expect(String(url)).toBe('https://api.typesafe.ai/v1/systemone')
    expect(JSON.parse(init.body).state).toEqual(state)
  })

  it('recusa do JEV por tamanho informa os dois limites, sem copiar o corpo da resposta', async () => {
    mocks.fetch.mockResolvedValue(json({ error: { code: 'max_tokens_exceeded', message: 'trecho privado do acervo' } }, 400))
    const message = await failureOf(ask({ listas: ['resumo'] }))
    expect(message).toContain('64 mil tokens por requisição')
    expect(message).toContain('32 mil para o estado com uma pergunta')
    expect(message).not.toMatch(/trecho privado|max_tokens_exceeded/)
    expect(mocks.usage).toHaveBeenCalledWith(expect.objectContaining({ ok: false, error: expect.not.stringContaining('trecho privado') }))
  })

  it('outro HTTP 400 do JEV mantém a mensagem genérica', async () => {
    mocks.fetch.mockResolvedValue(json({ error: { code: 'invalid_question', message: 'trecho privado do acervo' } }, 400))
    const message = await failureOf(ask({ listas: ['resumo'] }))
    expect(message).toContain('O JEV recusou a requisição (HTTP 400): confira o modelo e as perguntas')
    expect(message).not.toMatch(/64 mil|trecho privado/)
  })

  it('os demais provedores continuam com o limite conferido antes da chamada', async () => {
    await expect(decide({ provider: 'gemini', model: 'gemini-decision-2', state: 'x'.repeat(1_100_000), questions: { ok: { type: 'noul', instructions: 'Ok?' } }, tracking: { feature: 'teste', subject: null } })).rejects.toThrow('262144 tokens')
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
})
