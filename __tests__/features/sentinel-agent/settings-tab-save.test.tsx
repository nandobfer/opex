// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Aba "Sentinela" com o `ProviderFallbackModelsField` REAL (OPE-246): adicionar um fallback em cada papel pelo fluxo
 * provedor → modelo → variante, reordenar e trocar um item na mesma posição; Salvar envia as listas na ordem e com a
 * variante escolhidas, em `triage.writer.fallbacks` e `triage.scorer.fallbacks` (OPE-248: as listas são de cada
 * execução; a conferência fica como estava). As abas de provedor e as buscas de modelo da lib (popovers) viram botões
 * simples.
 */

const save = vi.hoisted(() => vi.fn())

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('@/features/sentinel-agent/hooks/useSentinel', async () => {
  const { DEFAULT_EXECUTION_SETTINGS, DEFAULT_SENTINEL_SETTINGS } = await import('@/features/sentinel-agent/schemas')
  const settings = {
    ...DEFAULT_SENTINEL_SETTINGS,
    enabled: true,
    triage: {
      ...DEFAULT_EXECUTION_SETTINGS,
      writer: { provider: 'anthropic', model: 'claude-haiku', variant: null, fallbacks: [{ model: 'openai/gpt-4o', variant: null }] },
      scorer: { provider: 'jev', model: 'jev-latest', variant: null, fallbacks: [] },
    },
    review: {
      ...DEFAULT_EXECUTION_SETTINGS,
      writer: { provider: 'openai', model: 'gpt-5', variant: null, fallbacks: [] },
      scorer: { provider: 'jev', model: 'jev-latest', variant: null, fallbacks: [] },
    },
  }
  const available = { available: true, reason: null }
  const query = { isLoading: false, isError: false, data: { settings, isDefault: false, availability: available, executions: { triage: available, review: available }, updatedAt: null, revision: 42 } }
  return {
    useSentinelSettings: () => query,
    useSaveSentinelSettings: () => ({ mutateAsync: save, isPending: false }),
  }
})

type Model = { id: string; name: string; variants: string[] }
const CATALOG: Record<string, Model[]> = {
  openai: [
    { id: 'gpt-5', name: 'GPT-5', variants: ['low', 'high'] },
    { id: 'gpt-4o', name: 'GPT-4o', variants: [] },
  ],
  jev: [{ id: 'jev-mini', name: 'JEV mini', variants: [] }],
  'vercel-gateway': [{ id: 'openai/gpt-5', name: 'GPT-5 (Gateway)', variants: [] }],
}

vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi', () => {
  const providers = ['opencode', 'jev', 'openai', 'vercel-gateway'].map((id) => ({ id, integrationId: id, name: id, configured: true, connected: true }))
  return {
    useAiProviderStatuses: () => ({ providers }),
    useAiModelsByModality: (provider: string | null) => ({ data: provider ? CATALOG[provider] ?? [] : undefined, isLoading: false, isError: false, error: null }), useAiModels: (provider: string | null) => ({ data: provider ? CATALOG[provider] ?? [] : undefined, isLoading: false, isError: false, error: null }),
  }
})
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/shared/ProviderModelCard', () => ({ ProviderModelCard: () => null }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/AiProviderTabs', () => ({
  REMOVED_AI_PROVIDER_LABEL: 'Provedor removido',
  AiProviderTabs: ({ allowed, onChange }: { allowed: string[]; onChange: (next: string) => void }) => (
    <div>
      {allowed.map((provider) => (
        <button key={provider} type="button" onClick={() => onChange(provider)}>
          provedor:{provider}
        </button>
      ))}
    </div>
  ),
}))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/ModelFields', () => ({
  modelModalityOf: (model: { modality?: string }) => (model.modality === 'decision' ? 'decision' : 'text'),
  ModelPickerField: ({ id, models, onPick }: { id: string; models: { data?: Model[] }; onPick: (model: Model) => void }) => (
    <div>
      {(models.data ?? []).map((model) => (
        <button key={model.id} type="button" onClick={() => onPick(model)}>
          {`${id}:${model.id}`}
        </button>
      ))}
    </div>
  ),
  VariantSelectField: ({ id, variants, onChange }: { id: string; variants: string[]; onChange: (value: string | null) => void }) => (
    <div>
      {variants.map((variant) => (
        <button key={variant} type="button" onClick={() => onChange(variant)}>
          {`${id}:${variant}`}
        </button>
      ))}
    </div>
  ),
}))
vi.mock('@/features/sentinel-agent/components/calibration/CalibrationSection', () => ({ CalibrationSection: () => null }))

import { SentinelAgentTab } from '@/features/sentinel-agent/components/settings/SentinelAgentTab'

/** Retângulos por posição na lista (o sensor de teclado do dnd-kit mede as linhas para achar a vizinha). */
function mockRowRects() {
  return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const row = this.closest('li')
    const index = row ? Array.from(row.parentElement?.children ?? []).indexOf(row) : 0
    const top = index * 60
    return { x: 0, y: top, top, left: 0, right: 300, bottom: top + 50, width: 300, height: 50, toJSON: () => ({}) } as DOMRect
  })
}

async function press(target: Element | Document, key: string, code: string) {
  await act(async () => {
    fireEvent.keyDown(target, { key, code })
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe('aba Sentinela — gravar os fallbacks (OPE-246)', () => {
  it('adiciona em cada papel, reordena e troca na mesma posição; Salvar envia as listas escolhidas', async () => {
    save.mockResolvedValue(null)
    const rect = mockRowRects()
    try {
      render(<SentinelAgentTab onDirtyChange={() => undefined} />)
      fireEvent.click(screen.getByRole('radio', { name: 'Triagem do plano' }))

      // Redator: + openai/gpt-5 (high), pelo fluxo provedor → modelo → variante.
      const [addWriter] = screen.getAllByRole('button', { name: /Adicionar fallback/ })
      fireEvent.click(addWriter!)
      const writerDraft = screen.getByTestId('sentinel-triage-writer-fallbacks-new-draft')
      expect(within(writerDraft).queryByText('provedor:jev')).toBeNull()
      expect(within(writerDraft).queryByText('provedor:opencode')).toBeNull()
      fireEvent.click(within(writerDraft).getByText('provedor:openai'))
      fireEvent.click(within(writerDraft).getByText('sentinel-triage-writer-fallbacks-new-model:gpt-5'))
      fireEvent.click(within(writerDraft).getByText('sentinel-triage-writer-fallbacks-new-variant:high'))
      fireEvent.click(within(writerDraft).getByRole('button', { name: 'Adicionar' }))

      // Nota: + jev/jev-mini (a nota aceita o JEV).
      const [, addScorer] = screen.getAllByRole('button', { name: /Adicionar fallback/ })
      fireEvent.click(addScorer!)
      const scorerDraft = screen.getByTestId('sentinel-triage-scorer-fallbacks-new-draft')
      fireEvent.click(within(scorerDraft).getByText('provedor:jev'))
      fireEvent.click(within(scorerDraft).getByText('sentinel-triage-scorer-fallbacks-new-model:jev-mini'))
      fireEvent.click(within(scorerDraft).getByRole('button', { name: 'Adicionar' }))

      // Redator: arrasta o primeiro (gpt-4o) para baixo do gpt-5.
      const handle = screen.getAllByRole('button', { name: 'Arrastar o fallback 1' })[0]!
      handle.focus()
      await press(handle, ' ', 'Space')
      await press(document, 'ArrowDown', 'ArrowDown')
      await press(document, ' ', 'Space')

      // Redator: troca o 2º (agora gpt-4o) pelo GPT-5 do Gateway, na mesma posição.
      fireEvent.click(screen.getAllByRole('button', { name: 'Trocar o fallback 2' })[0]!)
      const edit = screen.getByTestId('sentinel-triage-writer-fallbacks-1-edit-draft')
      fireEvent.click(within(edit).getByText('provedor:vercel-gateway'))
      fireEvent.click(within(edit).getByText('sentinel-triage-writer-fallbacks-1-edit-model:openai/gpt-5'))
      fireEvent.click(within(edit).getByRole('button', { name: 'Aplicar' }))

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Salvar/ }))
      })
      expect(save).toHaveBeenCalledTimes(1)
      type Execution = { writer: { model: string; fallbacks: unknown[] }; scorer: { fallbacks: unknown[] } }
      // F17: o salvar leva a revisão que o formulário carregou.
      expect(save.mock.calls[0]![0].revision).toBe(42)
      const values = save.mock.calls[0]![0].settings as { triage: Execution; review: Execution }
      expect(values.triage.writer.fallbacks).toEqual([
        { model: 'openai/gpt-5', variant: 'high' },
        { model: 'vercel-gateway/openai/gpt-5', variant: null },
      ])
      expect(values.triage.scorer.fallbacks).toEqual([{ model: 'jev/jev-mini', variant: null }])
      // 1.2 (OPE-248): mexer na triagem não muda a conferência.
      expect(values.review.writer).toEqual({ provider: 'openai', model: 'gpt-5', variant: null, fallbacks: [] })
      expect(values.review.scorer.fallbacks).toEqual([])
    } finally {
      rect.mockRestore()
    }
  })
})
