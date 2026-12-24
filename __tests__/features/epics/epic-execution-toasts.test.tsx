// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ handler: null as ((event: unknown) => Promise<void>) | null, info: vi.fn(), get: vi.fn() }))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { info: mocks.info, success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/api', () => ({ api: { get: mocks.get }, apiErrorMessage: String, unwrapApi: (body: { data: unknown }) => body.data }))
vi.mock('@/lib/pusher/client', () => ({
  isPusherClientAvailable: () => true,
  acquireChannel: () => ({ bind: (_: string, handler: typeof mocks.handler) => void (mocks.handler = handler), unbind: vi.fn() }),
  releaseChannel: vi.fn(),
}))

import { useEpicExecutionToasts } from '@/features/epics/hooks/useEpicExecution'

afterEach(cleanup)

it('o aviso repetido pelo servidor aparece uma vez; a liberação seguinte aparece de novo', async () => {
  mocks.get.mockImplementation(async (url: string) => ({
    data: { success: true, data: url.endsWith('/graph') ? { epic: { id: 'e1', code: 'APP-1' }, nodes: [{ task: { id: 't2' }, label: 'APP-2' }] } : { eligible: ['t2'], tasks: [] } },
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  renderHook(() => useEpicExecutionToasts(), { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
  await waitFor(() => expect(mocks.handler).not.toBeNull())
  const release = (key: string) => mocks.handler!({ epicId: 'e1', kind: 'released', key })
  await release('k1')
  await release('k1')
  expect(mocks.info).toHaveBeenCalledTimes(1)
  expect(mocks.info.mock.calls[0]![0]).toBe('APP-1: APP-2 já pode começar')
  await release('k2')
  expect(mocks.info).toHaveBeenCalledTimes(2)
})
