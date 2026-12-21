// @vitest-environment happy-dom

import React, { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'

/**
 * Editor de fallback em saída (OPE-246): o `AnimatePresence` mantém o bloco montado durante a animação de saída.
 * Aqui ele fica montado para sempre (`useIsPresent` = false), com as props antigas: Aplicar nele não pode gravar a
 * lista anterior à remoção (o item removido voltaria).
 */

vi.mock('framer-motion', () => {
  const Presence = React.createContext(true)
  const passthrough = (tag: string) =>
    function Motion({ children, ...props }: Record<string, unknown> & { children?: React.ReactNode }) {
      const skip = new Set(['initial', 'animate', 'exit', 'transition', 'layout'])
      return React.createElement(tag, Object.fromEntries(Object.entries(props).filter(([key]) => !skip.has(key))), children)
    }
  const cache: Record<string, React.FC<Record<string, unknown>>> = {}
  function AnimatePresence({ children }: { children?: React.ReactNode }) {
    // Registro mutável dos filhos já vistos (o mock nunca termina a saída).
    const [seen] = React.useState(() => new Map<React.Key, React.ReactElement>())
    const current = React.Children.toArray(children).filter(React.isValidElement)
    const keys = new Set(current.map((child) => child.key))
    const departed = [...seen.entries()].filter(([key]) => !keys.has(key)).map(([, element]) => element)
    for (const child of current) seen.set(child.key!, child)
    return (
      <>
        {current.map((child) => (
          <Presence.Provider key={child.key} value={true}>
            {child}
          </Presence.Provider>
        ))}
        {departed.map((child) => (
          <Presence.Provider key={child.key} value={false}>
            {child}
          </Presence.Provider>
        ))}
      </>
    )
  }
  return {
    AnimatePresence,
    motion: new Proxy({}, { get: (_, tag: string) => (cache[tag] ??= passthrough(tag)) }),
    useReducedMotion: () => true,
    useIsPresent: () => React.useContext(Presence),
  }
})

type Model = { id: string; name: string; variants: string[] }
const CATALOG: Record<string, Model[]> = {
  openai: [
    { id: 'gpt-5', name: 'GPT-5', variants: [] },
    { id: 'gpt-4o', name: 'GPT-4o', variants: [] },
    { id: 'o3', name: 'o3', variants: [] },
  ],
}

vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi', () => ({
  useAiModelsByModality: (provider: string | null) => ({ data: provider ? CATALOG[provider] ?? [] : undefined, isLoading: false, isError: false, error: null }), useAiModels: (provider: string | null) => ({ data: provider ? CATALOG[provider] ?? [] : undefined, isLoading: false, isError: false, error: null }),
}))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/AiProviderTabs', () => ({
  REMOVED_AI_PROVIDER_LABEL: 'Provedor removido',
  AiProviderTabs: () => null,
}))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/ModelFields', () => ({
  ModelPickerField: ({ id, models, disabled, onPick }: { id: string; models: { data?: Model[] }; disabled?: boolean; onPick: (model: Model) => void }) => (
    <div>
      {(models.data ?? []).map((model) => (
        <button key={model.id} type="button" disabled={disabled} onClick={() => onPick(model)}>
          {`${id}:${model.id}`}
        </button>
      ))}
    </div>
  ),
  VariantSelectField: () => null,
}))

import { ProviderFallbackModelsField } from '@/features/ai/components/shared/ProviderFallbackModelsField'
import type { ModelChoice } from '@nandobfer/integracoes/modules/integrations/ia/features/ai/model-fallbacks'

const PROVIDERS = [{ id: 'openai', integrationId: 'openai', name: 'OpenAI', configured: true, connected: true }] as never

function Harness({ onChange }: { onChange: (next: ModelChoice[]) => void }) {
  const [value, setValue] = useState<ModelChoice[]>([
    { model: 'openai/gpt-4o', variant: null },
    { model: 'openai/gpt-5', variant: null },
  ])
  return (
    <ProviderFallbackModelsField
      id="fb"
      providers={PROVIDERS}
      allowed={['openai'] as never}
      value={value}
      onChange={(next) => {
        onChange(next)
        setValue(next)
      }}
      primary={{ model: null, variant: null }}
    />
  )
}

describe('editor de fallback em saída (OPE-246)', () => {
  it('remover outro item fecha o editor; Aplicar no editor que sai fica desabilitado e não restaura o removido', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Trocar o fallback 1' }))
    const draft = screen.getByTestId('fb-0-edit-draft')
    fireEvent.click(within(draft).getByText('fb-0-edit-model:o3'))
    expect((within(draft).getByRole('button', { name: 'Aplicar' }) as HTMLButtonElement).disabled).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Remover o fallback 2' }))
    expect(onChange).toHaveBeenLastCalledWith([{ model: 'openai/gpt-4o', variant: null }])

    // O editor continua montado (saindo), com os controles desabilitados.
    const exiting = screen.getByTestId('fb-0-edit-draft')
    const apply = within(exiting).getByRole('button', { name: 'Aplicar' }) as HTMLButtonElement
    expect(apply.disabled).toBe(true)
    expect((within(exiting).getByRole('button', { name: 'Cancelar' }) as HTMLButtonElement).disabled).toBe(true)
    // Mesmo forçando o clique (o React ignora em botão desabilitado; o campo também recusa a lista antiga).
    fireEvent.click(apply)
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
