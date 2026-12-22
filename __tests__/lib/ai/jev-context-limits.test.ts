import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * OPE-269: o JEV aceita 64 mil tokens por requisição e 32 mil para o estado com uma pergunta, e quem conta é o provedor.
 * A estimativa local do `decide()` (4 caracteres por token) não pode barrar um acervo que ele aceita.
 */

const mocks = vi.hoisted(() => ({ jev: vi.fn() }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/jev', () => ({ askJevSystemOne: mocks.jev }))

import { buildJevRouterQuestions } from '@/features/adversarial-agent/mentor/prompt'
import { decide } from '@nandobfer/integracoes/modules/integrations/ia/ai/decide'

beforeEach(() => vi.clearAllMocks())

describe('limites do JEV na chamada única', () => {
  it('Triador com acervo estimado acima de 32 mil tokens chega ao JEV', async () => {
    mocks.jev.mockResolvedValue({ model: 'jev-1.16.0', answers: { target: { type: 'choice', choice: 'developer-global', confidence: 0.9, probabilities: {} } }, usage: { input_tokens: 31_000, output_tokens: 0 } })
    const state = { listas: Array.from({ length: 1500 }, (_, index) => `Memória ${index}: ${'resumo '.repeat(12)}`) }
    expect(JSON.stringify(state).length / 4).toBeGreaterThan(32_000)
    const result = await decide({ provider: 'jev', model: 'jev-latest', state, questions: buildJevRouterQuestions(['developer-global', 'developer-central'], ''), tracking: { feature: 'adversarial-mentor-router', subject: 'reorg' } })
    expect(result.answers.target).toMatchObject({ type: 'choice', choice: 'developer-global' })
    expect(mocks.jev).toHaveBeenCalledWith(expect.objectContaining({ state }))
  })

  it('os demais provedores continuam com o limite conferido antes da chamada', async () => {
    await expect(decide({ provider: 'gemini', model: 'gemini-decision-2', state: 'x'.repeat(1_100_000), questions: { ok: { type: 'noul', instructions: 'Ok?' } }, tracking: { feature: 'teste', subject: null } })).rejects.toThrow('262144 tokens')
  })
})
