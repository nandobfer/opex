// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Aba "Sentinela" de `/integracoes/ia` (D6) com os "Modelos de fallback" (D12, dono em 01/12/2026): um bloco abaixo
 * do redator e outro abaixo de quem dá a nota, com o `FallbackModelsField` compartilhado dos outros agentes.
 */

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('@/features/sentinel-agent/hooks/useSentinel', async () => {
  const { DEFAULT_SENTINEL_SETTINGS } = await import('@/features/sentinel-agent/schemas')
  const settings = {
    ...DEFAULT_SENTINEL_SETTINGS,
    enabled: true,
    writer: { provider: 'anthropic', model: 'claude-haiku', variant: null, fallbacks: [{ model: 'openai/gpt-5', variant: null }] },
    scorer: { provider: 'jev', model: 'jev-latest', variant: null, fallbacks: [] },
  }
  // Objeto estável (o formulário reinicia quando `data` muda).
  const query = { isLoading: false, isError: false, data: { settings, isDefault: false, availability: { available: true, reason: null }, updatedAt: null } }
  return {
    useSentinelSettings: () => query,
    useSaveSentinelSettings: () => ({ mutateAsync: vi.fn(), isPending: false }),
  }
})
vi.mock('@/features/sentinel-agent/hooks/useSentinelModelCatalog', () => ({ useSentinelModelCatalog: () => ({ data: [], isLoading: false }) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi', () => ({ useAiProviderStatuses: () => ({ providers: [] }) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/shared/ProviderModelCard', () => ({ ProviderModelCard: ({ idPrefix }: { idPrefix: string }) => <div data-testid={`${idPrefix}-card`} /> }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/model-picker/FallbackModelsField', () => ({
  FallbackModelsField: ({ id, value, primary }: { id: string; value: { model: string }[]; primary: { model: string | null } }) => (
    <div data-testid={id} data-primary={primary.model ?? ''}>
      {value.map((item) => item.model).join(',')}
    </div>
  ),
}))
vi.mock('@/features/sentinel-agent/components/calibration/CalibrationSection', () => ({ CalibrationSection: () => null }))

import { SentinelAgentTab, SentinelAgentTabSkeleton } from '@/features/sentinel-agent/components/settings/SentinelAgentTab'

describe('aba Sentinela de /integracoes/ia — fallbacks (D12)', () => {
  it('"Modelos de fallback" logo abaixo do redator e de quem dá a nota, com o principal em provedor/modelo', () => {
    render(<SentinelAgentTab onDirtyChange={() => undefined} />)
    expect(screen.getAllByText('Modelos de fallback')).toHaveLength(2)
    const writer = screen.getByTestId('sentinel-writer-fallbacks')
    expect(writer.textContent).toBe('openai/gpt-5')
    expect(writer.getAttribute('data-primary')).toBe('anthropic/claude-haiku')
    expect(screen.getByTestId('sentinel-scorer-fallbacks').getAttribute('data-primary')).toBe('jev/jev-latest')
    // Ordem: card do redator, fallbacks do redator, card da nota, fallbacks da nota.
    const order = ['sentinel-writer-card', 'sentinel-writer-fallbacks', 'sentinel-scorer-card', 'sentinel-scorer-fallbacks'].map((id) => screen.getByTestId(id))
    for (let index = 1; index < order.length; index++) expect(order[index - 1]!.compareDocumentPosition(order[index]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('o skeleton acompanha a seção Geral (blocos do redator e da nota com os fallbacks)', () => {
    render(<SentinelAgentTabSkeleton />)
    expect(screen.getByTestId('sentinel-settings-skeleton')).toBeTruthy()
  })
})
