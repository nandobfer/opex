/** @vitest-environment happy-dom */

import { useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useForm, type UseFormReturn } from 'react-hook-form'
import { framerMotionMock } from '../../helpers/framer-motion'
import { modelFavoritesMock } from '../../helpers/model-favorites'

/**
 * OPE-269: os consumidores que só ofereciam o JEV usam o seletor da aba Sentinela. Os modelos de decisão do provedor
 * aparecem com o selo "Decisão", a escolha grava a modalidade e a tela mostra só os campos que valem para ela.
 */

const { hooks, stable } = vi.hoisted(() => {
  const stable: { tags: unknown; estimate: unknown } = { tags: undefined, estimate: undefined }
  const text = [{ id: 'gpt-6-luna', name: 'Luna texto', variants: ['high'], group: null, contextWindow: null, free: false }]
  const decision = [{ id: 'gpt-6-luna', name: 'Luna decisora', variants: [], group: null, contextWindow: null, free: false, modality: 'decision' }]
  const both = [...text, ...decision]
  const result = (data: unknown[]) => ({ data, isPending: false, isLoading: false, isError: false, error: null, refetch: () => undefined })
  const providers = ['openai', 'jev'].map((id) => ({ id, integrationId: `ai_${id}`, name: id === 'jev' ? 'JEV' : 'OpenAI', configured: true, connected: true }))
  const hooks = () => ({
    useAiProviderStatuses: (includeAll?: boolean) => ({ providers: includeAll ? providers : providers.slice(0, 1) }),
    useAiModels: () => result(text),
    useAiModelsByModality: (provider: string | null, modalities?: string[]) => result(provider === 'openai' ? (modalities?.includes('decision') ? both : text) : provider === 'jev' ? decision : []),
    useAiAgents: () => ({ data: [], isError: false }),
    useTaskTagsSettings: () => ({ data: stable.tags, isLoading: false, isError: false }),
    useSaveTaskTagsSettings: () => ({ mutateAsync: () => Promise.resolve(null), isPending: false }),
    useEstimateHoursSettings: () => ({ data: stable.estimate, isLoading: false, isError: false }),
    useSaveEstimateHoursSettings: () => ({ mutateAsync: () => Promise.resolve(null), isPending: false }),
  })
  return { hooks, stable }
})

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('@/features/ai/hooks/useAi', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...hooks() }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...hooks() }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAiModelFavorites', () => modelFavoritesMock())
vi.mock('@/features/ai/components/task-tags/TaxonomyEditor', () => ({ TaxonomyEditor: () => null }))

import { DEFAULT_ESTIMATE_HOURS_SETTINGS, DEFAULT_TASK_TAGS_SETTINGS } from '@/features/ai/schemas'
import { TaskTagsSection } from '@/features/ai/components/task-tags/TaskTagsSection'
import { EstimateHoursSection } from '@/features/ai/components/estimate-hours/EstimateHoursSection'
import { DecisionModelCard } from '@/features/secretary-agent/components/criteria/DecisionModelCard'
import { SecretaryModelCard } from '@/features/secretary-agent/components/SecretaryModelCard'
import { DEFAULT_SECRETARY_SETTINGS, type SecretarySettings } from '@/features/secretary-agent/schemas'
import { MentorDeciderCard } from '@/features/adversarial-agent/components/mentor/MentorDeciderCard'
import { MentorRouterCard } from '@/features/adversarial-agent/components/mentor/MentorRouterCard'
import { MentorWriterCard } from '@/features/adversarial-agent/components/mentor/MentorWriterCard'
import { DEFAULT_MENTOR_SETTINGS, type MentorSettings } from '@/features/adversarial-agent/mentor/schemas'

const available = { available: true, reason: null }
const loaded = (settings: unknown) => ({ settings, isDefault: false, availability: available, updatedAt: null })
const PROVIDERS = hooks().useAiProviderStatuses(true).providers as never

afterEach(cleanup)

const openModels = (id: string) => {
  fireEvent.click(document.getElementById(id)!)
  return screen.getAllByRole('option')
}
const pick = (id: string, name: string) => fireEvent.click(openModels(id).find((option) => option.textContent?.includes(name))!)

describe('Tags de tarefas e Estimar prazos', () => {
  it('Tags: o modelo de decisão tem o selo, mostra o limiar e esconde temperatura e tokens; trocar de provedor limpa a escolha', () => {
    stable.tags = loaded({ ...DEFAULT_TASK_TAGS_SETTINGS, enabled: true, provider: 'openai', model: null, modality: 'text' })
    render(<TaskTagsSection onStateChange={() => undefined} />)
    expect(screen.queryByLabelText('Limiar do modelo de decisão (probabilidade)')).toBeNull()
    expect(screen.getByLabelText('Máximo de tokens na resposta')).toBeTruthy()
    const options = openModels('ai-model')
    expect(options.map((option) => option.textContent?.includes('Decisão'))).toEqual([false, true])
    fireEvent.click(options[1]!)
    expect(screen.getByLabelText('Limiar do modelo de decisão (probabilidade)')).toBeTruthy()
    expect(screen.queryByLabelText('Máximo de tokens na resposta')).toBeNull()
    expect(document.getElementById('ai-model')!.textContent).toContain('Luna decisora')
    fireEvent.click(screen.getByRole('radio', { name: 'JEV' }))
    expect(document.getElementById('ai-model')!.textContent).not.toContain('Luna')
    // O JEV só tem decisão: o limiar continua valendo.
    expect(screen.getByLabelText('Limiar do modelo de decisão (probabilidade)')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'OpenAI' }))
    expect(screen.queryByLabelText('Limiar do modelo de decisão (probabilidade)')).toBeNull()
  })

  it('Estimar prazos: com o mesmo id, a modalidade decide os campos', () => {
    stable.estimate = loaded({ ...DEFAULT_ESTIMATE_HOURS_SETTINGS, enabled: true, provider: 'openai', model: 'gpt-6-luna', modality: 'text' })
    render(<EstimateHoursSection onStateChange={() => undefined} />)
    expect(screen.getByLabelText('Máximo de tokens na resposta')).toBeTruthy()
    pick('ai-model', 'Luna decisora')
    expect(screen.queryByLabelText('Máximo de tokens na resposta')).toBeNull()
    pick('ai-model', 'Luna texto')
    expect(screen.getByLabelText('Máximo de tokens na resposta')).toBeTruthy()
  })
})

describe('Secretário', () => {
  let form: UseFormReturn<SecretarySettings>
  function Host({ target }: { target: 'decision' | 'main' }) {
    const current = useForm<SecretarySettings>({ defaultValues: { ...DEFAULT_SECRETARY_SETTINGS, main: { ...DEFAULT_SECRETARY_SETTINGS.main, provider: 'openai' }, decision: { model: { ...DEFAULT_SECRETARY_SETTINGS.decision.model, sameAsAgent: false, provider: 'openai' } } } })
    useEffect(() => { form = current }, [current])
    return target === 'decision' ? <DecisionModelCard form={current} /> : <SecretaryModelCard form={current} prefix="main" idPrefix="main" providers={PROVIDERS} />
  }
  const fieldId = () => document.querySelector<HTMLElement>('[id$="-model"][role="combobox"], button[id$="-model"]')!.id

  it('quem decide aceita o modelo de decisão, grava a modalidade e mostra as faixas', () => {
    render(<Host target="decision" />)
    expect(screen.queryByText(/Faixas do modelo de decisão/)).toBeNull()
    pick(fieldId(), 'Luna decisora')
    expect(form.getValues('decision.model')).toMatchObject({ provider: 'openai', model: 'gpt-6-luna', modality: 'decision' })
    expect(screen.getByText(/Faixas do modelo de decisão/)).toBeTruthy()
    expect(document.body.textContent).not.toContain('Faixas do JEV')
  })

  it('o modelo principal só oferece texto', () => {
    render(<Host target="main" />)
    expect(openModels(fieldId()).map((option) => option.textContent?.includes('Luna texto'))).toEqual([true])
  })
})

describe('Mentor', () => {
  let form: UseFormReturn<MentorSettings>
  function Host({ part }: { part: 'decider' | 'router' | 'writer' }) {
    const base = DEFAULT_MENTOR_SETTINGS
    const current = useForm<MentorSettings>({ defaultValues: { ...base, decider: { ...base.decider, provider: 'openai' }, router: { ...base.router, provider: 'openai' }, writer: { ...base.writer, provider: 'openai' } } })
    useEffect(() => { form = current }, [current])
    const Card = part === 'decider' ? MentorDeciderCard : part === 'router' ? MentorRouterCard : MentorWriterCard
    return <Card form={current} providers={PROVIDERS} />
  }

  it.each(['decider', 'router'] as const)('%s: grava a modalidade da escolha e a redefine ao trocar de provedor', (part) => {
    render(<Host part={part} />)
    pick(`mentor-${part}-model`, 'Luna decisora')
    expect(form.getValues(part)).toMatchObject({ provider: 'openai', model: 'gpt-6-luna', modality: 'decision' })
    fireEvent.click(screen.getByRole('radio', { name: 'JEV' }))
    expect(form.getValues(part)).toMatchObject({ provider: 'jev', model: null, modality: 'decision' })
    fireEvent.click(screen.getByRole('radio', { name: 'OpenAI' }))
    expect(form.getValues(part)).toMatchObject({ provider: 'openai', model: null, modality: 'text' })
  })

  it('o redator só oferece texto', () => {
    render(<Host part="writer" />)
    expect(openModels('mentor-writer-model')).toHaveLength(1)
  })
})
