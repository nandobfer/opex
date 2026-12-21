/** @vitest-environment happy-dom */
import '../../helpers/integrations-render'


import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { framerMotionMock } from '../../helpers/framer-motion'
import { modelFavoritesMock } from '../../helpers/model-favorites'

/**
 * Aba "Agente Mentor" montada inteira, com a configuração salva (decisor e redator com provedor,
 * modelo e variante), depois de salvar e dentro da página Agentes (AiEditorForm, num <form>):
 * cobre crash de render e o bug do Radix Select que apaga o valor salvo ao carregar (MT-3).
 */

const mocks = vi.hoisted(() => ({
  settingsQuery: null as unknown,
  mutateAsync: vi.fn(),
}))

vi.mock('framer-motion', () => framerMotionMock())
// O hub "Agentes" leva `?aba=provedores` para Provedores de IA pelo roteador (OPE-230).
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/integracoes/ia', useSearchParams: () => new URLSearchParams() }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAiModelFavorites", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => modelFavoritesMock())(importOriginal)) as Record<string, unknown>), }))
vi.mock("@/features/ai/hooks/useAi", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({
  AI_QUERY_KEY: 'ai',
  useAiFeatureRealtime: vi.fn(),
  // Como o hook real: o JEV (decisão estruturada) só entra com `includeAll`.
  useAiProviderStatuses: (includeAll = false) => ({
    providers: (includeAll ? ['gemini', 'anthropic', 'jev'] : ['gemini', 'anthropic']).map((id) => ({ id, name: id === 'jev' ? 'JEV' : id, configured: true, connected: true })),
  }),
  useAiModelsByModality: (provider: string | null) => ({
    data:
      provider === 'gemini'
        ? [{ id: 'flash', name: 'Gemini Flash', variants: ['low', 'high'], group: null, contextWindow: null, free: false }]
        : provider === 'anthropic'
          ? [{ id: 'claude', name: 'Claude Sonnet', variants: ['medium', 'high'], group: null, contextWindow: null, free: false }]
          : [],
    isLoading: false,
    isError: false,
    error: null,
  }), useAiModels: (provider: string | null) => ({
    data:
      provider === 'gemini'
        ? [{ id: 'flash', name: 'Gemini Flash', variants: ['low', 'high'], group: null, contextWindow: null, free: false }]
        : provider === 'anthropic'
          ? [{ id: 'claude', name: 'Claude Sonnet', variants: ['medium', 'high'], group: null, contextWindow: null, free: false }]
          : [],
    isLoading: false,
    isError: false,
    error: null,
  }),
}))(importOriginal)) as Record<string, unknown>) }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({
  AI_QUERY_KEY: 'ai',
  useAiFeatureRealtime: vi.fn(),
  // Como o hook real: o JEV (decisão estruturada) só entra com `includeAll`.
  useAiProviderStatuses: (includeAll = false) => ({
    providers: (includeAll ? ['gemini', 'anthropic', 'jev'] : ['gemini', 'anthropic']).map((id) => ({ id, name: id === 'jev' ? 'JEV' : id, configured: true, connected: true })),
  }),
  useAiModelsByModality: (provider: string | null) => ({
    data:
      provider === 'gemini'
        ? [{ id: 'flash', name: 'Gemini Flash', variants: ['low', 'high'], group: null, contextWindow: null, free: false }]
        : provider === 'anthropic'
          ? [{ id: 'claude', name: 'Claude Sonnet', variants: ['medium', 'high'], group: null, contextWindow: null, free: false }]
          : [],
    isLoading: false,
    isError: false,
    error: null,
  }), useAiModels: (provider: string | null) => ({
    data:
      provider === 'gemini'
        ? [{ id: 'flash', name: 'Gemini Flash', variants: ['low', 'high'], group: null, contextWindow: null, free: false }]
        : provider === 'anthropic'
          ? [{ id: 'claude', name: 'Claude Sonnet', variants: ['medium', 'high'], group: null, contextWindow: null, free: false }]
          : [],
    isLoading: false,
    isError: false,
    error: null,
  }),
}))(importOriginal)) as Record<string, unknown>) }))(importOriginal)) as Record<string, unknown>), }))
vi.mock('@/features/agentic/hooks/useAgentic', () => ({ useCentrals: () => ({ data: [], isLoading: false }) }))
vi.mock('@/features/adversarial-agent/hooks/useMentorReorg', () => ({
  useMentorReorgs: () => ({ data: { items: [], centrals: [] }, isLoading: false, isError: false, refetch: vi.fn() }),
  useMentorReorg: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }),
  useMentorReorgDecision: () => ({ mutate: vi.fn(), isPending: false }),
  useMentorReorgRealtime: vi.fn(),
  useMentorReorgPreview: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }),
  useStartMentorReorg: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/features/adversarial-agent/hooks/useMentor', () => ({
  useMentorSettings: () => mocks.settingsQuery,
  useSaveMentorSettings: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
  useMentorRuns: () => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() }),
  useMentorRealtime: vi.fn(),
  useMentorRunDecision: () => ({ mutate: vi.fn(), isPending: false }),
}))

// Demais abas e peças da página: fora do escopo deste teste.
const { stub } = vi.hoisted(() => ({ stub: (name: string) => ({ [name]: () => null }) }))
vi.mock("@nandobfer/integracoes/modules/react/central/detail/DetailHeader", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => stub('DetailHeader'))(importOriginal)) as Record<string, unknown>), }))
vi.mock("@nandobfer/integracoes/modules/react/central/detail/DetailActions", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => stub('DetailActions'))(importOriginal)) as Record<string, unknown>), }))
vi.mock("@nandobfer/integracoes/modules/react/central/detail/GeneralCard", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => stub('GeneralCard'))(importOriginal)) as Record<string, unknown>), }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/ai/components/AiProvidersTab", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => stub('AiProvidersTab'))(importOriginal)) as Record<string, unknown>), }))
vi.mock('@/features/ai/components/task-summary/TaskSummaryTab', () => stub('TaskSummaryTab'))
vi.mock('@/features/ai/components/task-tags/TaskTagsTab', () => stub('TaskTagsTab'))
vi.mock('@/features/ai/components/budget-preview/BudgetPreviewTab', () => stub('BudgetPreviewTab'))
vi.mock('@/features/ai/components/estimate-hours/EstimateHoursTab', () => stub('EstimateHoursTab'))
vi.mock('@/features/ai/components/task-refinement/TaskRefinementTab', () => stub('TaskRefinementTab'))
vi.mock('@/features/agentic/components/settings/AgenticTab', () => stub('AgenticTab'))
vi.mock('@/features/pr-review/components/PrReviewTab', () => stub('PrReviewTab'))
vi.mock('@/features/maddox-agent/components/settings/MaddoxAgentTab', () => ({ MaddoxAgentTab: () => null }))
vi.mock('@/features/opex-agent/components/settings/OpexAgentTab', () => ({ OpexAgentTab: () => null, OPEX_AI_TAB_DEF: { id: 'agente-opex', label: 'Agente Opex', icon: () => null } }))
vi.mock('@/features/adversarial-agent/components/settings/AdversarialAgentTab', () => ({
  AdversarialAgentTab: () => null,
  ADVERSARIAL_AI_TAB_DEF: { id: 'agente-adversario', label: 'Agente Adversário', icon: () => null },
}))

import { opexEditor } from '../../helpers/opex-editors'
import { FULL_CAPABILITIES } from '@nandobfer/integracoes/modules/core/dto'
const AiEditorForm = await opexEditor('ai')
import { MentorAgentTab } from '@/features/adversarial-agent/components/mentor/MentorAgentTab'
import { DEFAULT_MENTOR_SETTINGS, type MentorSettings } from '@/features/adversarial-agent/mentor/schemas'
import type { MentorSettingsDto } from '@/features/adversarial-agent/mentor/types'

const SAVED: MentorSettings = {
  ...structuredClone(DEFAULT_MENTOR_SETTINGS),
  enabled: true,
  decider: { provider: 'gemini', model: 'flash', variant: 'high' },
  level: 'selective',
  router: { ...DEFAULT_MENTOR_SETTINGS.router, provider: 'jev', model: 'jev-latest' },
  writer: { ...DEFAULT_MENTOR_SETTINGS.writer, provider: 'anthropic', model: 'claude', variant: 'medium' },
  digest: { ...DEFAULT_MENTOR_SETTINGS.digest, provider: 'gemini', model: 'flash', budgetUsd: 0.4 },
}
const dto = (settings: MentorSettings): MentorSettingsDto => ({ settings, isDefault: false, availability: { available: true, reason: null }, updatedAt: '2026-10-29T12:00:00.000Z' })

const trigger = (id: string) => document.getElementById(id) as HTMLElement
const saveButton = () => screen.getByRole('button', { name: /Salvar/ }) as HTMLButtonElement
const dirtyCalls = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.filter(([dirty]) => dirty === true)

/** Dentro de um <form>, como na página (AiEditorForm usa um motion.form). */
const renderTab = (onDirtyChange = vi.fn()) => ({ onDirtyChange, ...render(<form><MentorAgentTab onDirtyChange={onDirtyChange} /></form>) })

function expectSavedValuesShown() {
  expect(trigger('mentor-decider-model').textContent).toContain('Gemini Flash')
  expect(trigger('mentor-decider-variant').textContent).toContain('high')
  expect(trigger('mentor-writer-model').textContent).toContain('Claude Sonnet')
  expect(trigger('mentor-writer-variant').textContent).toContain('medium')
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('Seletivo')
}

beforeEach(() => {
  mocks.settingsQuery = { data: dto(SAVED), isLoading: false, isError: false, refetch: vi.fn() }
  mocks.mutateAsync.mockReset()
})

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

describe('aba Agente Mentor com a configuração salva', () => {
  it('a seção Reorganização fica acessível pela aba e mostra o botão "Reorganizar memórias"', () => {
    renderTab()
    fireEvent.click(screen.getByRole('radio', { name: 'Reorganização' }))
    expect(screen.getByRole('button', { name: /Reorganizar memórias/ })).toBeTruthy()
  })

  it('monta a tela inteira com provedor, modelo e variante salvos, sem nascer alterada', () => {
    const { onDirtyChange } = renderTab()
    expectSavedValuesShown()
    // OPE-165: sem cards de gatilho, de contexto nem o modo Sugerir; com o funcionamento na conclusão e o digestor.
    expect(screen.queryByText('Gatilhos')).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Contexto' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Sugerir e aguardar aprovação' })).toBeNull()
    expect(screen.getByText('Aprendizado na conclusão da mesa')).toBeTruthy()
    expect(screen.getByText('Redator e sanitizador')).toBeTruthy()
    expect(trigger('mentor-digest-model').textContent).toContain('Gemini Flash')
    expect((screen.getByLabelText(/Orçamento por execução/) as HTMLInputElement).value).toBe('0.4')
    expect(dirtyCalls(onDirtyChange)).toEqual([])
    expect(saveButton().disabled).toBe(true)
  })

  it('salvar envia os valores salvos intactos e, com a resposta, volta ao estado limpo mostrando os mesmos valores', async () => {
    const next = { ...SAVED, digest: { ...SAVED.digest, budgetUsd: 0.5 } }
    mocks.mutateAsync.mockResolvedValue(dto(next))
    const { onDirtyChange } = renderTab()
    const budget = screen.getByLabelText(/Orçamento por execução/) as HTMLInputElement
    fireEvent.change(budget, { target: { value: '0.5' } })
    expect(budget.value).toBe('0.5')
    await vi.waitFor(() => expect(saveButton().disabled).toBe(false))
    await act(async () => {
      fireEvent.click(saveButton())
    })
    expect(mocks.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ decider: SAVED.decider, writer: SAVED.writer, level: 'selective', learnOnDone: true, digest: expect.objectContaining({ provider: 'gemini', budgetUsd: 0.5 }) }))
    expect(mocks.mutateAsync.mock.calls[0]![0]).not.toHaveProperty('triggers')
    expect(onDirtyChange.mock.calls.at(-1)).toEqual([false])
    expect(saveButton().disabled).toBe(true)
    expectSavedValuesShown()
  })

  it('decisor: o JEV conectado pode ser escolhido (não aparece como "não conectado")', () => {
    renderTab()
    // O JEV aparece no decisor e no Triador; o primeiro é o do decisor.
    const jev = screen.getAllByRole('radio', { name: 'JEV' })[0]!
    expect(jev.hasAttribute('disabled') || jev.getAttribute('aria-disabled') === 'true').toBe(false)
    expect(jev.getAttribute('title') ?? '').not.toContain('não conectado')
  })

  it('a seção Execuções monta com o estado salvo', () => {
    renderTab()
    fireEvent.click(screen.getByRole('radio', { name: 'Execuções' }))
    expect(screen.getByText('Nenhuma execução ainda')).toBeTruthy()
  })
})

describe('página Agentes (AiEditorForm)', () => {
  const page = () => (
    <AiEditorForm def={{ name: "Agentes" } as never} data={{} as never} draft={{} as never} setDraft={vi.fn()} dirty={false} pending={false} onSave={vi.fn(async () => true)} onUndo={vi.fn()} readOnly={false} capabilities={FULL_CAPABILITIES} />
  )

  it('?aba=agente-mentor monta a aba com a configuração salva, logo depois do Revisor (OPE-122) e antes dos Rotineiros (OPE-130)', () => {
    window.history.replaceState(null, '', '/integracoes/ia?aba=agente-mentor')
    render(page())
    expect(screen.getByRole('tab', { name: /^Mentor/ })).toBeTruthy()
    const names = screen.getAllByRole('tab').map((tab) => tab.textContent?.trim())
    expect(names.indexOf('Mentor')).toBe(names.indexOf('Revisor') + 1)
    // Depois dos Rotineiros, só a aba do Agente de Bootstrap (OPE-215, fora do catálogo de agentes).
    expect(names.slice(-2)).toEqual(['Rotineiros', 'Bootstrap'])
    expectSavedValuesShown()
  })

  it('a aba do desenvolvimento agêntico se chama "Desenvolvedor" (sem "Agente") e usa o ícone </> (code-xml)', () => {
    window.history.replaceState(null, '', '/integracoes/ia?aba=agente-mentor')
    render(page())
    expect(screen.getByRole('tablist', { name: 'Seções de Agentes' })).toBeTruthy()
    const tab = screen.getByRole('tab', { name: /^Desenvolvedor/ })
    expect(tab.querySelector('svg')?.getAttribute('class')).toContain('lucide-code-xml')
    expect(screen.queryByRole('tab', { name: /Desenvolvimento agêntico/ })).toBeNull()
  })
})
