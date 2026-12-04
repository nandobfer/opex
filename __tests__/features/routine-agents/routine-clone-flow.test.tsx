/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Clonar a partir de "Arquivados" com o hook e o QueryClient reais (OPE-252, F2): só o HTTP é simulado. O POST fica
 * pendente, o dono fecha o diálogo e só então a resposta chega — a lista precisa voltar para "Ativos e pausados" e
 * mostrar o clone, pelo `onSuccess` do próprio `useCloneRoutineAgent`.
 */

const http = vi.hoisted(() => ({
  current: [] as unknown[],
  archived: [] as unknown[],
  resolvePost: null as null | ((value: unknown) => void),
  posts: [] as { url: string; body: unknown }[],
}))
vi.mock('framer-motion', () => framerMotionMock())
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/' }))
vi.mock('@/lib/api', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>()
  const ok = (data: unknown) => ({ data: { success: true, data } })
  const api = {
    get: vi.fn(async (url: string, config?: { params?: Record<string, string> }) => {
      if (url === '/routine-agents') return ok(config?.params?.filtro === 'arquivados' ? http.archived : http.current)
      if (url.endsWith('/clone')) return ok({ suggestedName: 'Vagas 2', takenNameKeys: ['vagas'], secretNames: [] })
      throw new Error(`GET inesperado: ${url}`)
    }),
    post: vi.fn(
      (url: string, body: unknown) =>
        new Promise((resolve) => {
          http.posts.push({ url, body })
          http.resolvePost = resolve
        }),
    ),
  }
  return { ...original, api, default: api }
})

import { RoutineAgentsSection } from '@/features/routine-agents/components/settings/RoutineAgentsSection'
import { EMPTY_ROUTINE_LIMITS } from '@/features/routine-agents/schemas'
import type { RoutineAgentDto } from '@/features/routine-agents/types'

const agent = (id: string, extra: Partial<RoutineAgentDto>): RoutineAgentDto => ({
  id,
  name: 'Vagas',
  title: 'Agente Vagas',
  generated: { name: false, objective: false },
  slug: 'vagas',
  objective: 'Candidatar-se',
  instructions: '',
  engine: 'opex',
  opex: { provider: 'anthropic', model: 'claude', variant: null, enabledTools: [], enabledMcpServers: [], enabledSkills: [] },
  opencode: { model: '', variant: null, agent: null, enabledMcps: [], enabledSkills: [] },
  confirmIrreversible: true,
  limits: EMPTY_ROUTINE_LIMITS,
  triggers: [],
  schedule: [],
  status: 'active',
  provisioning: { status: 'ok', error: null, at: null, channels: [], extras: [], blocked: [], warnings: [], steps: { agent: true, token: true, channels: true, extras: true, workdir: true } },
  webhookEnabled: false,
  workdir: null,
  engramindAgent: 'opex/rotineiro-vagas',
  channel: 'agentes/rotineiros/vagas',
  lastRun: null,
  nextFireAt: null,
  activeRuns: 0,
  clonedFrom: null,
  missingSecrets: [],
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  ...extra,
})

const ORIGINAL = agent('a'.repeat(24), { status: 'archived' })
const CLONE = agent('c'.repeat(24), { name: 'Vagas 2', title: 'Agente Vagas 2', slug: 'vagas-2', status: 'paused', clonedFrom: { id: ORIGINAL.id, name: 'Vagas', manualWhilePaused: true } })

beforeEach(() => {
  http.current = []
  http.archived = [ORIGINAL]
  http.resolvePost = null
  http.posts = []
})
afterEach(() => cleanup())

describe('clonar a partir de "Arquivados" (hook e QueryClient reais)', () => {
  it('fechar o diálogo antes da resposta não impede a lista de voltar para "Ativos e pausados" com o clone', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <RoutineAgentsSection onEdit={() => {}} onNew={() => {}} />
      </QueryClientProvider>,
    )
    await waitFor(() => expect(screen.getByText('Nenhum agente rotineiro')).toBeTruthy())
    fireEvent.click(screen.getByRole('radio', { name: 'Arquivados' }))
    await waitFor(() => expect(screen.getByRole('link', { name: 'Agente Vagas' })).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: 'Clonar' }))
    await waitFor(() => expect((screen.getByLabelText('Nome do agente novo') as HTMLInputElement).value).toBe('Vagas 2'))
    fireEvent.click(screen.getByRole('button', { name: 'Clonar' }))
    await waitFor(() => expect(http.posts).toHaveLength(1))
    expect(http.posts[0]).toEqual({ url: `/routine-agents/${ORIGINAL.id}/clone`, body: { name: 'Vagas 2' } })

    // O dono fecha o diálogo enquanto o POST está pendente.
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.queryByLabelText('Nome do agente novo')).toBeNull())
    expect(screen.getByRole('radio', { name: 'Arquivados' }).getAttribute('aria-checked')).toBe('true')

    // A resposta chega depois: o servidor já criou o clone.
    http.current = [CLONE]
    await act(async () => {
      http.resolvePost!({ data: { success: true, data: CLONE } })
    })
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Ativos e pausados' }).getAttribute('aria-checked')).toBe('true'))
    await waitFor(() => expect(screen.getByRole('link', { name: 'Agente Vagas 2' })).toBeTruthy())
  })
})
