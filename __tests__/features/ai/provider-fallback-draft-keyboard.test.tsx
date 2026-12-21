// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Teclado no bloco "Adicionar fallback" (OPE-246) com as abas de provedor REAIS da lib: sem provedor escolhido, só a
 * primeira aba entra na ordem de tabulação. Com o primeiro provedor desconectado (desabilitado), nenhuma aba seria
 * alcançável; o rascunho põe os conectados primeiro e leva o foco à primeira aba habilitada ao abrir.
 */

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi', () => ({
  useAiModelsByModality: () => ({ data: [], isLoading: false, isError: false, error: null }), useAiModels: () => ({ data: [], isLoading: false, isError: false, error: null }),
}))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/ModelFields', () => ({
  ModelPickerField: ({ id }: { id: string }) => <div data-testid={id} />,
  VariantSelectField: () => null,
}))

import { ProviderFallbackModelsField } from '@/features/ai/components/shared/ProviderFallbackModelsField'
import { connectedProvidersFirst } from '@/features/ai/fallback-draft'

const PROVIDERS = [
  { id: 'gemini', integrationId: 'gemini', name: 'Gemini', configured: true, connected: false },
  { id: 'openai', integrationId: 'openai', name: 'OpenAI', configured: true, connected: true },
  { id: 'anthropic', integrationId: 'anthropic', name: 'Anthropic', configured: true, connected: true },
] as never

describe('rascunho de fallback pelo teclado (OPE-246)', () => {
  it('com o primeiro provedor desconectado, a primeira aba conectada recebe o foco e fica na ordem de tabulação', () => {
    render(<ProviderFallbackModelsField id="fb" providers={PROVIDERS} allowed={['gemini', 'openai', 'anthropic'] as never} value={[]} onChange={vi.fn()} primary={{ model: null, variant: null }} />)
    fireEvent.click(screen.getByRole('button', { name: /Adicionar fallback/ }))

    const radios = screen.getAllByRole('radio') as HTMLButtonElement[]
    const openai = radios.find((radio) => radio.textContent === 'OpenAI')!
    expect(document.activeElement).toBe(openai)
    expect(openai.tabIndex).toBe(0)
    expect(openai.disabled).toBe(false)
    // O desconectado continua oferecido, desabilitado e fora da tabulação.
    const gemini = radios.find((radio) => radio.disabled)!
    expect(gemini.tabIndex).toBe(-1)

    // As setas andam pelos conectados e escolhem o provedor (aparece o modelo).
    fireEvent.keyDown(openai, { key: 'ArrowRight' })
    expect(radios.find((radio) => radio.textContent === 'Anthropic')!.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('fb-new-model')).toBeTruthy()
  })

  it('Trocar um fallback de provedor desconectado: a referência aparece em "Atual" e um provedor conectado fica na tabulação', () => {
    render(
      <ProviderFallbackModelsField
        id="fb"
        providers={PROVIDERS}
        allowed={['gemini', 'openai', 'anthropic'] as never}
        value={[{ model: 'gemini/gemini-pro', variant: null }]}
        onChange={vi.fn()}
        primary={{ model: null, variant: null }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Trocar o fallback 1' }))

    expect(screen.getByTestId('fb-0-edit-current').textContent).toContain('Gemini · gemini-pro')
    const radios = screen.getAllByRole('radio') as HTMLButtonElement[]
    // Nenhuma aba marcada (a desconectada não pode ser a marcada): a primeira habilitada entra na tabulação.
    expect(radios.some((radio) => radio.getAttribute('aria-checked') === 'true')).toBe(false)
    const tabbable = radios.filter((radio) => radio.tabIndex === 0)
    expect(tabbable).toHaveLength(1)
    expect(tabbable[0]!.textContent).toBe('OpenAI')
    expect(tabbable[0]!.disabled).toBe(false)
    expect(document.activeElement).toBe(tabbable[0])
    expect((screen.getByRole('button', { name: 'Aplicar' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('connectedProvidersFirst: conectados antes, ordem preservada', () => {
    expect(connectedProvidersFirst(['gemini', 'openai', 'jev', 'anthropic'] as never, PROVIDERS)).toEqual(['openai', 'anthropic', 'gemini', 'jev'])
  })
})
