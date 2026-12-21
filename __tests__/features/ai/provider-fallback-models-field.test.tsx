// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Campo "Modelos de fallback" de vários provedores (OPE-246, Agente Sentinela): "Adicionar fallback" abre o fluxo do
 * modelo principal (provedor → modelo → variante → Adicionar), e não uma busca solta de modelos misturados.
 */

vi.mock('framer-motion', () => framerMotionMock())

type Model = { id: string; name: string; variants: string[]; modality?: 'decision' }
const CATALOG: Record<string, Model[]> = {
  openai: [
    { id: 'gpt-5', name: 'GPT-5', variants: ['low', 'high'] },
    { id: 'gpt-4o', name: 'GPT-4o', variants: [] },
  ],
  // OPE-268: o mesmo id em texto e em decisão (só entram com `modalities`).
  'openai-decision': [
    { id: 'gpt-6-luna', name: 'GPT-6 Luna', variants: ['high'] },
    { id: 'gpt-6-luna', name: 'GPT-6 Luna', variants: [], modality: 'decision' },
  ],
  anthropic: [{ id: 'claude-haiku', name: 'Claude Haiku', variants: [] }],
  'vercel-gateway': [{ id: 'openai/gpt-5', name: 'GPT-5 (Gateway)', variants: [] }],
}

// F9: catálogo de decisão em falha (só a entrada de texto do mesmo id responde).
const catalogState = vi.hoisted(() => ({ decisionDown: false }))

vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi', () => ({
  useAiModelsByModality: (provider: string | null, modalities?: readonly string[]) => ({ data: provider ? ((modalities?.includes('decision') ? CATALOG[`${provider}-decision`] : null) ?? CATALOG[provider] ?? []).filter((model) => !catalogState.decisionDown || model.modality !== 'decision') : undefined, isLoading: false, isError: false, error: null }), useAiModels: (provider: string | null) => ({ data: provider ? CATALOG[provider] ?? [] : undefined, isLoading: false, isError: false, error: null }),
}))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/AiProviderTabs', () => ({
  REMOVED_AI_PROVIDER_LABEL: 'Provedor removido',
  AiProviderTabs: ({ id, allowed, onChange }: { id: string; allowed: string[]; onChange: (next: string) => void }) => (
    <div data-testid={id}>
      {allowed.map((provider) => (
        <button key={provider} type="button" onClick={() => onChange(provider)}>
          provedor:{provider}
        </button>
      ))}
    </div>
  ),
}))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/ModelFields', () => ({
  modelModalityOf: (model: Model) => (model.modality === 'decision' ? 'decision' : 'text'),
  ModelPickerField: ({ id, models, modelId, onPick }: { id: string; models: { data?: Model[] }; modelId: string | null; onPick: (model: Model) => void }) => (
    <div data-testid={id} data-model={modelId ?? ''}>
      {(models.data ?? []).map((model) => (
        <button key={`${model.modality ?? 'text'}:${model.id}`} type="button" onClick={() => onPick(model)}>
          {`${id}:${model.id}${model.modality === 'decision' ? ' (decisão)' : ''}`}
        </button>
      ))}
    </div>
  ),
  VariantSelectField: ({ id, variants, onChange }: { id: string; variants: string[]; onChange: (value: string | null) => void }) => (
    <div data-testid={id}>
      {variants.map((variant) => (
        <button key={variant} type="button" onClick={() => onChange(variant)}>
          {`${id}:${variant}`}
        </button>
      ))}
    </div>
  ),
}))

import { ProviderFallbackModelsField } from '@/features/ai/components/shared/ProviderFallbackModelsField'

const PROVIDERS = [
  { id: 'openai', integrationId: 'openai', name: 'OpenAI', configured: true, connected: true },
  { id: 'anthropic', integrationId: 'anthropic', name: 'Anthropic', configured: true, connected: true },
  { id: 'vercel-gateway', integrationId: 'vercel-gateway', name: 'Vercel AI Gateway', configured: true, connected: true },
] as never

const PRIMARY = { model: 'anthropic/claude-haiku', variant: null }

function setup(value: { model: string; variant: string | null }[] = [], allowed = ['openai', 'anthropic'], modalities?: readonly ('text' | 'decision')[]) {
  const onChange = vi.fn()
  render(<ProviderFallbackModelsField id="fb" providers={PROVIDERS} allowed={allowed as never} value={value} onChange={onChange} primary={PRIMARY} modalities={modalities} />)
  return { onChange }
}

const addButton = () => screen.getByRole('button', { name: 'Adicionar' }) as HTMLButtonElement

describe('ProviderFallbackModelsField (OPE-246)', () => {
  it('Adicionar fallback abre provedor → modelo → variante e grava provedor/modelo com a variante', () => {
    const { onChange } = setup()
    expect(screen.queryByTestId('fb-new-provider')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Adicionar fallback/ }))

    // Primeiro só o provedor, e só os permitidos.
    expect(screen.getByTestId('fb-new-provider')).toBeTruthy()
    expect(screen.queryByText('provedor:vercel-gateway')).toBeNull()
    expect(screen.queryByTestId('fb-new-model')).toBeNull()
    expect(addButton().disabled).toBe(true)

    fireEvent.click(screen.getByText('provedor:openai'))
    fireEvent.click(screen.getByText('fb-new-model:gpt-5'))
    fireEvent.click(screen.getByText('fb-new-variant:high'))
    fireEvent.click(addButton())

    expect(onChange).toHaveBeenCalledWith([{ model: 'openai/gpt-5', variant: 'high' }])
    expect(screen.queryByTestId('fb-new-draft')).toBeNull()
  })

  it('OPE-268: com modelos de decisão, o escolhido grava a modalidade; o mesmo id em texto continua texto', () => {
    const { onChange } = setup([], ['openai'], ['text', 'decision'])
    fireEvent.click(screen.getByRole('button', { name: /Adicionar fallback/ }))
    fireEvent.click(screen.getByText('provedor:openai'))
    fireEvent.click(screen.getByText('fb-new-model:gpt-6-luna (decisão)'))
    expect(screen.queryByTestId('fb-new-variant')).toBeNull()
    fireEvent.click(addButton())
    expect(onChange).toHaveBeenLastCalledWith([{ model: 'openai/gpt-6-luna', variant: null, modality: 'decision' }])

    fireEvent.click(screen.getByRole('button', { name: /Adicionar fallback/ }))
    fireEvent.click(screen.getByText('provedor:openai'))
    fireEvent.click(screen.getByText('fb-new-model:gpt-6-luna'))
    fireEvent.click(addButton())
    expect(onChange).toHaveBeenLastCalledWith([{ model: 'openai/gpt-6-luna', variant: null }])
  })

  it('OPE-268 (F9): fallback salvo em decisão com o catálogo de decisão em falha não mostra as variantes do mesmo id em texto', () => {
    catalogState.decisionDown = true
    try {
      setup([{ model: 'openai/gpt-6-luna', variant: null, modality: 'decision' } as never], ['openai'], ['text', 'decision'])
      expect(screen.getByTestId('fb-0-model').getAttribute('data-model')).toBe('gpt-6-luna')
      expect(screen.queryByTestId('fb-0-variant')).toBeNull()
    } finally {
      catalogState.decisionDown = false
    }
    cleanup()
    // Salvo em texto, com o mesmo id nos dois catálogos: as variantes são as da entrada de texto.
    setup([{ model: 'openai/gpt-6-luna', variant: null }], ['openai'], ['text', 'decision'])
    expect(screen.getByText('fb-0-variant:high')).toBeTruthy()
  })

  it('sem variante no modelo, não mostra o campo de variante; Cancelar não altera a lista', () => {
    const { onChange } = setup()
    fireEvent.click(screen.getByRole('button', { name: /Adicionar fallback/ }))
    fireEvent.click(screen.getByText('provedor:openai'))
    fireEvent.click(screen.getByText('fb-new-model:gpt-4o'))
    expect(screen.queryByTestId('fb-new-variant')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.queryByTestId('fb-new-draft')).toBeNull()
  })

  it('recusa o igual ao principal e o repetido', () => {
    setup([{ model: 'openai/gpt-4o', variant: null }])
    fireEvent.click(screen.getByRole('button', { name: /Adicionar fallback/ }))
    fireEvent.click(screen.getByText('provedor:anthropic'))
    fireEvent.click(screen.getByText('fb-new-model:claude-haiku'))
    expect(screen.getByText('Igual ao modelo principal')).toBeTruthy()
    expect(addButton().disabled).toBe(true)

    fireEvent.click(screen.getByText('provedor:openai'))
    fireEvent.click(screen.getByText('fb-new-model:gpt-4o'))
    expect(screen.getByText('Modelo repetido')).toBeTruthy()
    expect(addButton().disabled).toBe(true)
  })

  it('com 5 itens não oferece mais adicionar', () => {
    setup(['a', 'b', 'c', 'd', 'e'].map((name) => ({ model: `openai/${name}`, variant: null })))
    expect(screen.queryByRole('button', { name: /Adicionar fallback/ })).toBeNull()
    expect(screen.getByText('Limite de 5 modelos de fallback.')).toBeTruthy()
  })

  it('a linha mostra o provedor e o modelo depois do primeiro "/"; remover tira o item', () => {
    const { onChange } = setup([
      { model: 'vercel-gateway/openai/gpt-5', variant: null },
      { model: 'openai/gpt-4o', variant: null },
    ])
    expect(screen.getByTestId('fb-0-provider').textContent).toBe('Vercel AI Gateway')
    expect(screen.getByTestId('fb-0-model').getAttribute('data-model')).toBe('openai/gpt-5')
    fireEvent.click(screen.getByRole('button', { name: 'Remover o fallback 1' }))
    expect(onChange).toHaveBeenCalledWith([{ model: 'openai/gpt-4o', variant: null }])
  })

  it('Trocar abre provedor → modelo na própria linha e aplica a troca de provedor na mesma posição', () => {
    const { onChange } = setup(
      [
        { model: 'openai/gpt-4o', variant: null },
        { model: 'openai/gpt-5', variant: 'low' },
      ],
      ['openai', 'anthropic', 'vercel-gateway'],
    )
    fireEvent.click(screen.getByRole('button', { name: 'Trocar o fallback 1' }))
    const draft = screen.getByTestId('fb-0-edit-draft')
    // Começa com a escolha atual (provedor e modelo do item).
    expect(within(draft).getByTestId('fb-0-edit-model').getAttribute('data-model')).toBe('gpt-4o')
    expect((within(draft).getByRole('button', { name: 'Aplicar' }) as HTMLButtonElement).disabled).toBe(false)

    // Trocar só o provedor ainda não é uma escolha válida: nada é aplicado sem o modelo.
    fireEvent.click(within(draft).getByText('provedor:vercel-gateway'))
    expect((within(draft).getByRole('button', { name: 'Aplicar' }) as HTMLButtonElement).disabled).toBe(true)
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.click(within(draft).getByText('fb-0-edit-model:openai/gpt-5'))
    fireEvent.click(within(draft).getByRole('button', { name: 'Aplicar' }))
    expect(onChange).toHaveBeenCalledWith([
      { model: 'vercel-gateway/openai/gpt-5', variant: null },
      { model: 'openai/gpt-5', variant: 'low' },
    ])
    expect(screen.queryByTestId('fb-0-edit-draft')).toBeNull()
  })

  it('Trocar recusa o item que repetiria outro da lista', () => {
    setup([
      { model: 'openai/gpt-4o', variant: null },
      { model: 'openai/gpt-5', variant: null },
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Trocar o fallback 1' }))
    const draft = screen.getByTestId('fb-0-edit-draft')
    fireEvent.click(within(draft).getByText('fb-0-edit-model:gpt-5'))
    expect(within(draft).getByText('Modelo repetido')).toBeTruthy()
    expect((within(draft).getByRole('button', { name: 'Aplicar' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('arrastar pelo teclado reordena a lista', async () => {
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const row = this.closest('li')
      const index = row ? Array.from(row.parentElement?.children ?? []).indexOf(row) : 0
      const top = index * 60
      return { x: 0, y: top, top, left: 0, right: 300, bottom: top + 50, width: 300, height: 50, toJSON: () => ({}) } as DOMRect
    })
    try {
      const { onChange } = setup([
        { model: 'openai/gpt-4o', variant: null },
        { model: 'openai/gpt-5', variant: 'high' },
      ])
      const handle = screen.getByRole('button', { name: 'Arrastar o fallback 1' })
      handle.focus()
      // O sensor de teclado do dnd-kit só passa a ouvir o documento no próximo tick.
      const press = async (target: Element | Document, key: string, code: string) => {
        await act(async () => {
          fireEvent.keyDown(target, { key, code })
          await new Promise((resolve) => setTimeout(resolve, 0))
        })
      }
      await press(handle, ' ', 'Space')
      await press(document, 'ArrowDown', 'ArrowDown')
      await press(document, ' ', 'Space')
      expect(onChange).toHaveBeenCalledWith([
        { model: 'openai/gpt-5', variant: 'high' },
        { model: 'openai/gpt-4o', variant: null },
      ])
    } finally {
      rect.mockRestore()
    }
  })

  it('trocar o modelo de uma linha mantém o provedor dela e zera a variante', () => {
    const { onChange } = setup([{ model: 'openai/gpt-5', variant: 'high' }])
    fireEvent.click(screen.getByText('fb-0-model:gpt-4o'))
    expect(onChange).toHaveBeenCalledWith([{ model: 'openai/gpt-4o', variant: null }])
  })
})
