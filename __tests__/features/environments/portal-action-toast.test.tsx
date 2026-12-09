/** @vitest-environment happy-dom */

import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'

/** OPE-265 (revisão da v2, F6): o toast de sucesso de cada ação do portal diz o que aconteceu (Derrubar não é "reiniciado"). */

const mocks = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: { success: true, data: { started: false } } })), success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }))
vi.mock('@/features/orcamentos/portal/ClientePortalContext', () => ({ useClientePortal: () => ({ clientId: 'c1', api: { post: mocks.post } }) }))
vi.mock('@/lib/pusher/client', () => ({ acquireChannel: vi.fn(), releaseChannel: vi.fn(), isPusherClientAvailable: () => false }))

import { usePortalEnvironmentAction } from '@/features/environments/portal/hooks'
import { PORTAL_ACTION_SUCCESS, PORTAL_ENVIRONMENT_ACTIONS } from '@/features/environments/constants'

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>{children}</QueryClientProvider>

describe('usePortalEnvironmentAction: toast de sucesso', () => {
  it('derrubar avisa "Ambiente derrubado" pela rota do portal', async () => {
    const { result } = renderHook(() => usePortalEnvironmentAction(), { wrapper })
    await act(async () => result.current.mutate({ id: 'e1', action: 'down' }))
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith('Ambiente derrubado'))
    expect(mocks.post).toHaveBeenCalledWith('/cliente/ambientes/e1/actions', { action: 'down' })
  })

  it('cada ação tem o seu texto, sem repetir', () => {
    const texts = PORTAL_ENVIRONMENT_ACTIONS.map((action) => PORTAL_ACTION_SUCCESS[action])
    expect(texts).toEqual(['Deploy iniciado', 'Ambiente levantado', 'Ambiente derrubado', 'Ambiente reiniciado'])
  })
})
