import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }))

vi.mock('@/features/adversarial-agent/server/settings', () => ({ getAdversarialSettings: mocks.get, saveAdversarialSettings: mocks.save }))

import { DEFAULT_ADVERSARIAL_SETTINGS } from '@/features/adversarial-agent/schemas'
import { maddoxIncludesOwnerTool } from '@/features/maddox-agent/catalog'
import { findOpexTool } from '@/features/opex-agent/server/tools/registry'

/** OPE-4: o Agente Adversário pelas ferramentas de features de IA. */

const context = { sessionId: 's1', actorId: 'local' }
const MODEL = 'commandcode/deepseek/deepseek-v4.1-flash'
const tool = (name: string) => findOpexTool(name)!
const update = (patch: object) => {
  const definition = tool('update_ai_feature_settings')
  return definition.execute(definition.input.parse({ feature: 'adversarial-agent', patchJson: JSON.stringify(patch) }), context)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.get.mockResolvedValue({ settings: DEFAULT_ADVERSARIAL_SETTINGS, isDefault: true, availability: { available: false, reason: 'desativado' }, updatedAt: null })
  mocks.save.mockImplementation(async (settings: unknown) => ({ settings, isDefault: false, availability: { available: true, reason: null }, updatedAt: '2027-01-02T00:00:00.000Z' }))
})

describe('Agente Adversário pelas ferramentas', () => {
  it('leitura e alteração chegam também ao Maddox', async () => {
    for (const name of ['get_ai_feature_settings', 'update_ai_feature_settings']) expect(maddoxIncludesOwnerTool(tool(name))).toBe(true)
    const read = tool('get_ai_feature_settings')
    expect(await read.execute(read.input.parse({ feature: 'adversarial-agent' }), context)).toMatchObject({ settings: { enabled: false }, availability: { available: false } })
  })

  it('liga para todas as centrais e preserva o resto da configuração', async () => {
    const result = await update({ enabled: true, agent: { model: MODEL, variant: 'high' } })
    expect(mocks.save).toHaveBeenCalledWith({ ...DEFAULT_ADVERSARIAL_SETTINGS, enabled: true, agent: { ...DEFAULT_ADVERSARIAL_SETTINGS.agent, model: MODEL, variant: 'high' } }, 'local')
    expect(result).toMatchObject({ availability: { available: true } })
  })

  it.each([
    ['sem modelo', { enabled: true }, /Selecione o modelo/],
    ['sem nenhuma central', { enabled: true, agent: { model: MODEL }, scope: { all: false } }, /Escolha ao menos uma central/],
  ])('recusa ligar %s, sem gravar', async (_case, patch, message) => {
    await expect(update(patch)).rejects.toThrow(message)
    expect(mocks.save).not.toHaveBeenCalled()
  })
})
