// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Aba "Sentinela" de `/integracoes/ia` (D6) com os "Modelos de fallback" (D12, dono em 01/12/2026): um bloco abaixo
 * do redator e outro abaixo de quem dá a nota, com o `ProviderFallbackModelsField` (provedor → modelo → variante, OPE-246).
 * OPE-248 (D1): seções Geral | Triagem do plano | Conferência de desvios | Padrão das centrais | Calibração, cada
 * execução com ativação, limiar, modelos, fallbacks, tempo e instruções próprios.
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
      writer: { provider: 'anthropic', model: 'claude-haiku', variant: null, fallbacks: [{ model: 'openai/gpt-5', variant: null }] },
      scorer: { provider: 'jev', model: 'jev-latest', variant: null, fallbacks: [] },
    },
    review: {
      ...DEFAULT_EXECUTION_SETTINGS,
      timeoutSeconds: 300,
      writer: { provider: 'openai', model: 'gpt-5', variant: null, fallbacks: [] },
      scorer: { provider: 'openai', model: 'gpt-5-mini', variant: null, fallbacks: [{ model: 'jev/jev-latest', variant: null }] },
    },
    defaults: { ...DEFAULT_SENTINEL_SETTINGS.defaults, triage: { enabled: true, threshold: 70 }, review: { enabled: true, threshold: 85 } },
  }
  // Objeto estável (o formulário reinicia quando `data` muda).
  const available = { available: true, reason: null }
  const query = { isLoading: false, isError: false, data: { settings, isDefault: false, availability: available, executions: { triage: available, review: { available: false, reason: 'Conecte o provedor da nota da conferência.' } }, updatedAt: null, revision: 42 } }
  return {
    useSentinelSettings: () => query,
    useSaveSentinelSettings: () => ({ mutateAsync: save, isPending: false }),
  }
})
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi', () => {
  const providers = ['opencode', 'jev', 'openai', 'vercel-gateway'].map((id) => ({ id, integrationId: id, name: id, configured: true, connected: true }))
  return { useAiProviderStatuses: () => ({ providers }) }
})
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/shared/ProviderModelCard', () => ({ ProviderModelCard: ({ idPrefix }: { idPrefix: string }) => <div data-testid={`${idPrefix}-card`} /> }))
vi.mock('@/features/ai/components/shared/ProviderFallbackModelsField', () => ({
  ProviderFallbackModelsField: ({ id, value, primary, allowed }: { id: string; value: { model: string }[]; primary: { model: string | null }; allowed: string[] }) => (
    <div data-testid={id} data-primary={primary.model ?? ''} data-allowed={allowed.join(',')}>
      {value.map((item) => item.model).join(',')}
    </div>
  ),
}))
vi.mock('@/features/sentinel-agent/components/calibration/CalibrationSection', () => ({ CalibrationSection: () => null }))

import { SentinelAgentTab, SentinelAgentTabSkeleton, sectionWithErrors } from '@/features/sentinel-agent/components/settings/SentinelAgentTab'
import { SentinelExecutionSectionSkeleton } from '@/features/sentinel-agent/components/settings/SentinelExecutionSection'

const open = (name: string) => fireEvent.click(screen.getByRole('radio', { name }))

describe('aba Sentinela de /integracoes/ia — seções por execução (OPE-248)', () => {
  it('cinco seções; a Geral fica com a ativação e as instruções gerais', () => {
    render(<SentinelAgentTab onDirtyChange={() => undefined} />)
    expect(screen.getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['Geral', 'Triagem do plano', 'Conferência de desvios', 'Padrão das centrais', 'Calibração'])
    expect(screen.getByLabelText('Instruções adicionais')).toBeTruthy()
    expect(screen.queryByTestId('sentinel-triage-section')).toBeNull()
  })

  it('"Modelos de fallback" logo abaixo do redator e de quem dá a nota, com o principal em provedor/modelo (triagem)', () => {
    render(<SentinelAgentTab onDirtyChange={() => undefined} />)
    open('Triagem do plano')
    expect(screen.getAllByText('Modelos de fallback')).toHaveLength(2)
    const writer = screen.getByTestId('sentinel-triage-writer-fallbacks')
    expect(writer.textContent).toBe('openai/gpt-5')
    expect(writer.getAttribute('data-primary')).toBe('anthropic/claude-haiku')
    expect(screen.getByTestId('sentinel-triage-scorer-fallbacks').getAttribute('data-primary')).toBe('jev/jev-latest')
    // OPE-246: o campo recebe os provedores (escolha provedor → modelo), e não um catálogo achatado de modelos.
    // Redator: só texto (inclui o Vercel AI Gateway); nota: também o JEV; nunca o OpenCode de sessão.
    expect(writer.getAttribute('data-allowed')).toBe('openai,vercel-gateway')
    expect(screen.getByTestId('sentinel-triage-scorer-fallbacks').getAttribute('data-allowed')).toBe('jev,openai,vercel-gateway')
    // Ordem: card do redator, fallbacks do redator, card da nota, fallbacks da nota.
    const order = ['sentinel-triage-writer-card', 'sentinel-triage-writer-fallbacks', 'sentinel-triage-scorer-card', 'sentinel-triage-scorer-fallbacks'].map((id) => screen.getByTestId(id))
    for (let index = 1; index < order.length; index++) expect(order[index - 1]!.compareDocumentPosition(order[index]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('slider', { name: 'Limiar da triagem do plano (%)' }).getAttribute('aria-valuenow')).toBe('70')
  })

  it('a conferência mostra os próprios modelos, limiar, tempo e disponibilidade, sem herdar da triagem', () => {
    render(<SentinelAgentTab onDirtyChange={() => undefined} />)
    open('Conferência de desvios')
    expect(screen.getByTestId('sentinel-review-writer-fallbacks').getAttribute('data-primary')).toBe('openai/gpt-5')
    expect(screen.getByTestId('sentinel-review-scorer-fallbacks').textContent).toBe('jev/jev-latest')
    expect(screen.getByRole('slider', { name: 'Limiar da conferência de desvios (%)' }).getAttribute('aria-valuenow')).toBe('85')
    expect((screen.getByLabelText('Tempo máximo de cada chamada (segundos)') as HTMLInputElement).value).toBe('300')
    expect(screen.getByText('Conecte o provedor da nota da conferência.')).toBeTruthy()
    expect(screen.queryByTestId('sentinel-triage-writer-fallbacks')).toBeNull()
  })

  it('D6: o limiar da conferência é um slider de 0 a 100% em degraus de 5, com marcas; o da triagem também', () => {
    render(<SentinelAgentTab onDirtyChange={() => undefined} />)
    open('Conferência de desvios')
    const slider = screen.getByRole('slider', { name: 'Limiar da conferência de desvios (%)' })
    expect(slider.getAttribute('aria-valuemin')).toBe('0')
    expect(slider.getAttribute('aria-valuemax')).toBe('100')
    expect(slider.getAttribute('aria-valuetext')).toBe('85%')
    expect(screen.getByTestId('sentinel-review-threshold-value').textContent).toBe('85%')
    fireEvent.keyDown(slider, { key: 'ArrowLeft' })
    expect(slider.getAttribute('aria-valuenow')).toBe('80')
    fireEvent.keyDown(slider, { key: 'End' })
    expect(slider.getAttribute('aria-valuenow')).toBe('100')
    fireEvent.click(screen.getByText('50%'))
    expect(slider.getAttribute('aria-valuenow')).toBe('50')
    open('Triagem do plano')
    const triage = screen.getByRole('slider', { name: 'Limiar da triagem do plano (%)' })
    expect(triage.getAttribute('aria-valuetext')).toBe('70%')
    expect(screen.getByTestId('sentinel-triage-threshold-value').textContent).toBe('70%')
    fireEvent.keyDown(triage, { key: 'ArrowRight' })
    expect(triage.getAttribute('aria-valuenow')).toBe('75')
    expect(screen.queryByRole('slider', { name: 'Limiar da conferência de desvios (%)' })).toBeNull()
  })

  it('D6: trocar o limiar da triagem no slider não muda o da conferência; Salvar envia os dois', async () => {
    save.mockResolvedValue(null)
    render(<SentinelAgentTab onDirtyChange={() => undefined} />)
    open('Triagem do plano')
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Limiar da triagem do plano (%)' }), { key: 'ArrowRight' })
    const button = screen.getByRole('button', { name: /Salvar/ }) as HTMLButtonElement
    await vi.waitFor(() => expect(button.disabled).toBe(false))
    await act(async () => {
      fireEvent.click(button)
    })
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    const values = save.mock.calls[0]![0].settings as { defaults: { triage: unknown; review: unknown } }
    expect(values.defaults.triage).toEqual({ enabled: true, threshold: 75 })
    expect(values.defaults.review).toEqual({ enabled: true, threshold: 85 })
  })

  it('trocar o limiar da conferência não muda o da triagem; Salvar envia os dois', async () => {
    save.mockResolvedValue(null)
    render(<SentinelAgentTab onDirtyChange={() => undefined} />)
    open('Conferência de desvios')
    // D6: slider de 5 em 5 — 85% + duas setas = 95%.
    const slider = screen.getByRole('slider', { name: 'Limiar da conferência de desvios (%)' })
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    fireEvent.change(screen.getByLabelText('Instruções da conferência de desvios'), { target: { value: 'Testes do pedido não precisam de mim.' } })
    // O formulário marca o rascunho de forma assíncrona: o Salvar só vale depois de habilitar.
    const button = screen.getByRole('button', { name: /Salvar/ }) as HTMLButtonElement
    await vi.waitFor(() => expect(button.disabled).toBe(false))
    await act(async () => {
      fireEvent.click(button)
    })
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    // F17: o salvar leva a revisão que o formulário carregou.
    expect(save.mock.calls[0]![0].revision).toBe(42)
    const values = save.mock.calls[0]![0].settings as { defaults: { triage: unknown; review: unknown }; triage: { instructions: string }; review: { instructions: string } }
    expect(values.defaults.triage).toEqual({ enabled: true, threshold: 70 })
    expect(values.defaults.review).toEqual({ enabled: true, threshold: 95 })
    expect(values.review.instructions).toBe('Testes do pedido não precisam de mim.')
    expect(values.triage.instructions).toBe('')
  })

  it('erro ao salvar leva para a seção da execução com problema', () => {
    expect(sectionWithErrors({ review: { writer: { model: { type: 'custom', message: 'x' } } } } as never)).toBe('conferencia')
    expect(sectionWithErrors({ defaults: { triage: { threshold: { type: 'custom', message: 'x' } } } } as never)).toBe('triagem')
    expect(sectionWithErrors({ defaults: { alwaysOwner: { paths: { type: 'custom', message: 'x' } } } } as never)).toBe('padrao')
    expect(sectionWithErrors({ instructions: { type: 'custom', message: 'x' } } as never)).toBe('geral')
  })

  it('os skeletons acompanham a seção Geral e a seção de execução', () => {
    render(
      <>
        <SentinelAgentTabSkeleton />
        <SentinelExecutionSectionSkeleton />
      </>,
    )
    expect(screen.getByTestId('sentinel-settings-skeleton')).toBeTruthy()
    expect(screen.getByTestId('sentinel-execution-skeleton')).toBeTruthy()
  })
})
