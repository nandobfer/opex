/**
 * @vitest-environment happy-dom
 */
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

/**
 * OPE-250: destino do redirecionamento de `/integracoes/ai_custom_<slug>[/<aba>]` na central REAL como o Opex a monta
 * (`OpexIntegrationsProvider`, sem roteador de abas). A página do provedor customizado abre pelo caminho
 * `provedores-ia/custom-<slug>` e a aba vem de `?aba=`; com a aba no caminho a central não acha a integração (por isso
 * a página catch-all redireciona para a query). O editor do provedor vira um marcador que lê a aba pelo hook real.
 */

vi.mock('framer-motion', async () => (await import('../../helpers/framer-motion')).framerMotionMock())

// Peças pesadas do registro de cliente do Opex (fora do caminho do provedor customizado).
vi.mock('@/features/github/components/GithubEditorForm', () => ({ GithubEditorForm: () => null }))
vi.mock('@/features/orcamentos/components/OrcamentosEditorForm', () => ({ OrcamentosEditorForm: () => null }))
vi.mock('@/features/orcamentos/components/clients/ClienteConfigPage', () => ({ ClienteConfigPage: () => null }))
vi.mock('@/features/local-docker/components/BuilderMachineEditorForm', () => ({ BuilderMachineEditorForm: () => null }))
vi.mock('@/features/engramind/components/integration/EngramindEditorForm', () => ({ EngramindEditorForm: () => null }))
vi.mock('@/features/evolution-api/components/EvolutionEditorForm', () => ({ EvolutionEditorForm: () => null }))
vi.mock('@/features/integrations/components/internal-api/ApiTokensCard', () => ({ ApiTokensCard: () => null }))
vi.mock('@/features/agentic/components/central/CentralPage', () => ({ CentralPage: () => null }))
vi.mock('@/features/opex-agent/components/jobs/OpexJobsTab', () => ({ OpexJobsTab: () => null }))
vi.mock('@/features/opex-agent/components/watches/OpexWatchesTab', () => ({ OpexWatchesTab: () => null }))
vi.mock('@/components/feedback/PreviewSchedulerNotice', () => ({ PreviewSchedulerNotice: () => null }))
vi.mock('@/features/ai/components/orcamentista/OrcamentistaTab', () => ({ OrcamentistaTab: () => null }))
vi.mock('@/features/ai/components/catalogador/CatalogadorTab', () => ({ CatalogadorTab: () => null }))
vi.mock('@/features/ai/components/task-refinement/TaskRefinementTab', () => ({ TaskRefinementTab: () => null }))
vi.mock('@/features/secretary-agent/components/SecretaryAgentTab', () => ({ SecretaryAgentTab: () => null }))
vi.mock('@/features/agentic/components/settings/AgenticTab', () => ({ AgenticTab: () => null }))
vi.mock('@/features/pr-review/components/PrReviewTab', () => ({ PrReviewTab: () => null }))
vi.mock('@/features/opex-agent/components/settings/OpexAgentTab', () => ({ OpexAgentTab: () => null }))
vi.mock('@/features/maddox-agent/components/settings/MaddoxAgentTab', () => ({ MaddoxAgentTab: () => null }))
vi.mock('@/features/adversarial-agent/components/settings/AdversarialAgentTab', () => ({ AdversarialAgentTab: () => null }))
vi.mock('@/features/adversarial-agent/components/mentor/MentorAgentTab', () => ({ MentorAgentTab: () => null }))
vi.mock('@/features/architect-agent/components/settings/ArchitectAgentTab', () => ({ ArchitectAgentTab: () => null }))
vi.mock('@/features/sentinel-agent/components/settings/SentinelAgentTab', () => ({ SentinelAgentTab: () => null }))
vi.mock('@/features/routine-agents/components/settings/RoutineAgentsTab', () => ({ RoutineAgentsTab: () => null }))
vi.mock('@/features/project-bootstrap/components/settings/ProjectBootstrapTab', () => ({ ProjectBootstrapTab: () => null }))
vi.mock('@/features/project-bootstrap/components/new/NewBootstrapPage', () => ({ NewBootstrapPage: () => null }))
vi.mock('@/features/project-bootstrap/components/page/ProjectBootstrapPage', () => ({ ProjectBootstrapPage: () => null }))
vi.mock('@/features/opencode-accounts/components/OpencodeAccountsCard', () => ({ OpencodeAccountsCard: () => null }))
vi.mock('@/features/opencode-resources/components/OpencodeResourceTab', () => ({ OpencodeResourceTab: () => null }))
vi.mock('@/features/opencode-service/components/OpencodeControlsTab', () => ({ OpencodeControlsTab: () => null }))
vi.mock('@/features/ai/hooks/useAi', () => ({ useAiFeatureRealtime: () => undefined }))

// Editor do provedor: marcador com a integração aberta e a aba lida pelo hook real da central (`?aba=`).
vi.mock('@nandobfer/integracoes/modules/integrations/ia/features/ai/components/AiProviderEditorForm', async () => {
  const { useIntegrationTab } = await import('@nandobfer/integracoes/modules/react/central/tabs/useIntegrationTab')
  const { AI_CUSTOM_PROVIDER_TAB_IDS } = await import('@/features/ai/constants')
  return {
    AiProviderEditorForm: function ProviderEditor({ def }: { def: { id: string } }) {
      const { tab } = useIntegrationTab(AI_CUSTOM_PROVIDER_TAB_IDS, 'configuracao', false, () => undefined)
      return <div data-testid="provider-editor" data-id={def.id} data-tab={tab} />
    },
  }
})

const custom = (slug: string, name: string) => {
  const def = { id: `ai_custom_${slug}`, kind: 'ai-custom-provider', name, description: `Provedor OpenAI compatible em https://${slug}.exemplo/v1`, parent: 'ai_providers', path: `provedores-ia/custom-${slug}`, streamsDebugOverPusher: true, publicFields: [], secretFields: [] }
  const health = { status: 'unknown', checkedAt: null, latencyMs: null, message: null }
  return {
    def,
    item: { id: def.id, name, description: def.description, source: 'library', health, parent: def.parent, kind: def.kind, path: `/integracoes/${def.path}`, configured: true },
    detail: { id: def.id, name, description: def.description, definition: def, publicValues: {}, secrets: {}, encryptionKeyConfigured: true, stored: true, health, swaggerUrl: null, explorerAuth: null },
  }
}
const providers = [custom('groq', 'Groq'), custom('openrouter', 'OpenRouter')]

vi.mock('@/lib/api', () => ({
  api: {
    get: vi.fn(async (url: string) => {
      if (url === '/integrations') return { data: { success: true, data: providers.map((p) => p.item) } }
      const found = providers.find((p) => url === `/integrations/${p.def.id}`)
      return { data: { success: true, data: found ? found.detail : [] } }
    }),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  apiErrorMessage: (_e: unknown, f: string) => f,
}))
vi.mock('@/lib/pusher/client', () => ({ acquireChannel: vi.fn(), releaseChannel: vi.fn(), isPusherClientAvailable: () => false }))
vi.mock('@/lib/pusher/useRealtimeConnection', () => ({ useRealtimeConnection: () => 'disabled' }))

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { IntegrationsCentral } from '@nandobfer/integracoes/react'
import { OpexIntegrationsProvider } from '@/features/integrations/registry/client'

afterEach(cleanup)

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <OpexIntegrationsProvider>{children}</OpexIntegrationsProvider>
    </QueryClientProvider>,
  )
}

const visit = (url: string) => window.history.replaceState(null, '', url)

beforeEach(() => visit('/integracoes'))

describe('central do Opex: página de provedor customizado (destino do redirecionamento, OPE-250)', () => {
  it.each([
    ['groq', 'ai_custom_groq'],
    ['openrouter', 'ai_custom_openrouter'],
  ])('provedores-ia/custom-%s abre a página de %s na aba padrão', async (slug, id) => {
    visit(`/integracoes/provedores-ia/custom-${slug}`)
    wrap(<IntegrationsCentral slug={['provedores-ia', `custom-${slug}`]} />)
    const editor = await screen.findByTestId('provider-editor')
    expect(editor.getAttribute('data-id')).toBe(id)
    expect(editor.getAttribute('data-tab')).toBe('configuracao')
  })

  it('?aba=modelos abre o provedor na aba Modelos', async () => {
    visit('/integracoes/provedores-ia/custom-groq?aba=modelos')
    wrap(<IntegrationsCentral slug={['provedores-ia', 'custom-groq']} />)
    const editor = await screen.findByTestId('provider-editor')
    expect(editor.getAttribute('data-id')).toBe('ai_custom_groq')
    expect(editor.getAttribute('data-tab')).toBe('modelos')
  })

  it('sem roteador de abas, a aba no caminho não acha a integração (por isso o redirecionamento usa ?aba=)', async () => {
    visit('/integracoes/provedores-ia/custom-groq/modelos')
    wrap(<IntegrationsCentral slug={['provedores-ia', 'custom-groq', 'modelos']} />)
    expect(await screen.findByText(/Integração não encontrada/)).toBeTruthy()
    expect(screen.queryByTestId('provider-editor')).toBeNull()
  })
})
