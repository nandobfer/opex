/** @vitest-environment happy-dom */

import { useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useForm, type UseFormReturn } from 'react-hook-form'
import type { AiProviderStatusDto } from '@nandobfer/integracoes/modules/integrations/ia/ai/providers'
import { framerMotionMock } from '../../helpers/framer-motion'
import { modelFavoritesMock } from '../../helpers/model-favorites'

/**
 * OPE-250 (reaberta): o provedor customizado (`custom-<slug>`) aparece nos seletores de provedor dos agentes que
 * aceitam API, pela lista compartilhada `src/features/ai/provider-choices.ts`, com o nome cadastrado. Conectado
 * pode ser escolhido; não conectado fica desabilitado ("X: não conectado"), como os fixos.
 */

const { statuses, hooks, stable } = vi.hoisted(() => {
  // Dados estáveis entre renderizações: as telas fazem `form.reset(query.data)` num efeito que depende deles.
  const stable: { refinement: unknown; routine: unknown } = { refinement: undefined, routine: { provider: null, model: '', variant: null, agent: null } }
  const statuses: AiProviderStatusDto[] = [
    { id: 'opencode', integrationId: 'ai_opencode', name: 'OpenCode', configured: true, connected: true },
    { id: 'anthropic', integrationId: 'ai_anthropic', name: 'Anthropic', configured: true, connected: true },
    { id: 'jev', integrationId: 'ai_jev', name: 'JEV', configured: true, connected: true },
    { id: 'custom-groq', integrationId: 'ai_custom_groq', name: 'Groq', configured: true, connected: true },
    { id: 'custom-lento', integrationId: 'ai_custom_lento', name: 'Lento', configured: true, connected: false },
  ]
  const hooks = () => ({
    useAiProviderStatuses: (includeAll?: boolean) => ({ providers: includeAll ? statuses : statuses.filter((item) => item.id !== 'jev') }),
    useAiModelsByModality: () => ({ data: [], isPending: false, isLoading: false, isError: false, refetch: () => undefined }), useAiModels: () => ({ data: [], isPending: false, isLoading: false, isError: false, refetch: () => undefined }),
    useAiAgents: () => ({ data: [], isError: false }),
    useTaskRefinementSettings: () => ({ data: stable.refinement, isLoading: false, isError: false }),
    useSaveTaskRefinementSettings: () => ({ mutateAsync: () => Promise.resolve(null), isPending: false }),
  })
  return { statuses, hooks, stable }
})

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('@/features/ai/hooks/useAi', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...hooks() }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...hooks() }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAiModelFavorites', () => modelFavoritesMock())
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/ModelFields', () => ({ ModelPickerField: () => null, VariantSelectField: () => null }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/model-picker/FallbackModelsField', () => ({ FallbackModelsField: () => null }))
vi.mock('@/features/agentic/hooks/useAgentic', () => ({ useCentrals: () => ({ data: [], isLoading: false }) }))
vi.mock('@/features/agentic/components/settings/AgentConfigFields', () => ({ AgentConfigFields: () => null }))
vi.mock('@/features/routine-agents/hooks/useRoutineAgents', () => ({
  useRoutineAgentSettings: () => ({ data: stable.routine, isLoading: false }),
  useSaveRoutineAgentSettings: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

import { OpexModelCard } from '@/features/opex-agent/components/settings/OpexModelCard'
import { DEFAULT_OPEX_AGENT_SETTINGS, type OpexAgentSettings } from '@/features/opex-agent/schemas'
import { AgentCard, type AgentFormShape } from '@/features/ai/components/agent-settings/AgentCard'
import { MentorDigestCard } from '@/features/adversarial-agent/components/mentor/MentorDigestCard'
import { MentorDeciderCard } from '@/features/adversarial-agent/components/mentor/MentorDeciderCard'
import { MentorRouterCard } from '@/features/adversarial-agent/components/mentor/MentorRouterCard'
import { MentorWriterCard } from '@/features/adversarial-agent/components/mentor/MentorWriterCard'
import { DEFAULT_MENTOR_SETTINGS, type MentorSettings } from '@/features/adversarial-agent/mentor/schemas'
import { RoutineEngineFields } from '@/features/routine-agents/components/editor/RoutineEngineFields'
import { RoutineProvisioningModelCard } from '@/features/routine-agents/components/settings/RoutineProvisioningModelCard'
import { DEFAULT_ROUTINE_AGENT_INPUT, type RoutineAgentInput } from '@/features/routine-agents/schemas'
import { DecisionModelCard } from '@/features/secretary-agent/components/criteria/DecisionModelCard'
import { DEFAULT_SECRETARY_SETTINGS, type SecretarySettings } from '@/features/secretary-agent/schemas'
import { TaskRefinementTab } from '@/features/ai/components/task-refinement/TaskRefinementTab'
import { DEFAULT_TASK_REFINEMENT_SETTINGS } from '@/features/ai/schemas'

stable.refinement = { settings: DEFAULT_TASK_REFINEMENT_SETTINGS, availability: { available: true, reason: null }, skill: null }

afterEach(cleanup)

/** Rótulos das abas de provedor do grupo (o desabilitado tem o aviso como nome acessível). */
function providerTabs(group?: HTMLElement) {
  const scope = group ?? document.body
  return [...scope.querySelectorAll<HTMLButtonElement>('[role="radio"]')].map((button) => ({ label: button.textContent?.trim(), disabled: button.disabled, title: button.getAttribute('title') }))
}

function expectCustomProviders(group?: HTMLElement) {
  const tabs = providerTabs(group)
  expect(tabs).toContainEqual({ label: 'Groq', disabled: false, title: null })
  expect(tabs).toContainEqual({ label: 'Lento', disabled: true, title: 'Lento: não conectado' })
  return tabs
}

function OpexCard() {
  const form = useForm<OpexAgentSettings>({ defaultValues: DEFAULT_OPEX_AGENT_SETTINGS })
  return <OpexModelCard form={form} target="main" providers={statuses} title="Modelo" description="d" />
}

function ArchitectCard() {
  const form = useForm<AgentFormShape>({ defaultValues: { provider: 'anthropic', agent: { agent: null, model: null, variant: null, fallbacks: [] }, timeoutMinutes: 10, instructions: '' } as AgentFormShape })
  return <AgentCard form={form} copy={{ id: 'arq', description: 'd', timeoutLabel: 'Tempo', timeoutMin: 1, timeoutMax: 60, placeholder: '', notice: '', directNotice: '' }} providerSelect />
}

function MentorCards() {
  const form = useForm<MentorSettings>({ defaultValues: DEFAULT_MENTOR_SETTINGS })
  return (
    <>
      <div data-testid="digest"><MentorDigestCard form={form} providers={statuses} /></div>
      <div data-testid="decider"><MentorDeciderCard form={form} providers={statuses} /></div>
    </>
  )
}

const mentorForm: { current: UseFormReturn<MentorSettings> | null } = { current: null }

/** Triador e Redator, com dois destinos ativos (sem isso o Triador não aparece). */
function MentorRouterWriter() {
  const form = useForm<MentorSettings>({ defaultValues: { ...DEFAULT_MENTOR_SETTINGS, targets: { adversarial: true, 'developer-global': true, 'developer-central': false } } })
  useEffect(() => {
    mentorForm.current = form
  }, [form])
  return (
    <>
      <div data-testid="router"><MentorRouterCard form={form} providers={statuses} /></div>
      <div data-testid="writer"><MentorWriterCard form={form} providers={statuses} /></div>
    </>
  )
}

function RoutineEngine() {
  const form = useForm<RoutineAgentInput>({ defaultValues: { ...DEFAULT_ROUTINE_AGENT_INPUT, engine: 'opex' } })
  return <RoutineEngineFields form={form} editing={false} />
}

function Decision() {
  const form = useForm<SecretarySettings>({ defaultValues: { ...DEFAULT_SECRETARY_SETTINGS, decision: { ...DEFAULT_SECRETARY_SETTINGS.decision, model: { ...DEFAULT_SECRETARY_SETTINGS.decision.model, sameAsAgent: false } } } })
  return <DecisionModelCard form={form} />
}

describe('provedor customizado nos seletores dos agentes (OPE-250)', () => {
  it('Agente Opex: aparece com o nome cadastrado e o OpenCode continua de fora', () => {
    render(<OpexCard />)
    const tabs = expectCustomProviders()
    expect(tabs.map((tab) => tab.label)).not.toContain('OpenCode')
  })

  it('Agente Arquiteto (provedor direto): aparece', () => {
    render(<ArchitectCard />)
    expectCustomProviders()
  })

  it('Agente Mentor: aparece no digestor e no decisor (junto do JEV)', () => {
    render(<MentorCards />)
    expectCustomProviders(screen.getByTestId('digest'))
    const decider = expectCustomProviders(screen.getByTestId('decider'))
    expect(decider.map((tab) => tab.label)).toContain('JEV')
  })

  it('Agente Mentor: o provedor customizado pode ser escolhido no Triador (com dois destinos) e no Redator', () => {
    render(<MentorRouterWriter />)
    for (const part of ['router', 'writer'] as const) {
      const group = screen.getByTestId(part)
      expectCustomProviders(group)
      const groq = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((button) => button.textContent?.trim() === 'Groq')!
      fireEvent.click(groq)
      expect(mentorForm.current?.getValues(`${part}.provider`)).toBe('custom-groq')
    }
  })

  it('agentes rotineiros (motor Opex) e subagente de provisionamento: aparece', () => {
    render(<RoutineEngine />)
    const engine = expectCustomProviders()
    expect(engine.map((tab) => tab.label)).not.toContain('OpenCode')
    cleanup()
    render(<RoutineProvisioningModelCard />)
    expectCustomProviders()
  })

  it('Secretário, "Quem decide o assunto": aparece junto do JEV', () => {
    render(<Decision />)
    const tabs = expectCustomProviders()
    expect(tabs.map((tab) => tab.label)).toContain('JEV')
  })

  it('isolamento: o Refinador (só OpenCode) continua sem seletor de provedor', () => {
    render(<TaskRefinementTab onDirtyChange={() => undefined} />)
    expect(screen.getByText('Provedor e modelo')).toBeTruthy()
    const labels = providerTabs().map((tab) => tab.label)
    for (const name of ['Groq', 'Lento', 'Anthropic', 'OpenCode']) expect(labels).not.toContain(name)
    expect(screen.queryByText('Groq')).toBeNull()
  })
})
