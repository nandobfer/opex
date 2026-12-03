/** @vitest-environment happy-dom */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

/** OPE-241 (F11): a página Servidores relê os servidores ao reinscrever no canal depois de uma queda. */

const h = vi.hoisted(() => ({ handlers: new Map<string, () => void>(), released: vi.fn() }))

vi.mock('@/lib/pusher/channel-names', () => ({ appChannel: () => 'private-app' }))
vi.mock('@/lib/pusher/client', () => ({
  isPusherClientAvailable: () => true,
  acquireChannel: () => ({ bind: (event: string, handler: () => void) => h.handlers.set(event, handler), unbind: (event: string) => h.handlers.delete(event) }),
  releaseChannel: h.released,
}))

import { useEnvironmentServersRealtime } from '@/features/environments/hooks/useEnvironmentServers'

afterEach(() => {
  cleanup()
  h.handlers.clear()
})

function setup() {
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { invalidate, ...renderHook(() => useEnvironmentServersRealtime(), { wrapper }) }
}

describe('useEnvironmentServersRealtime', () => {
  it('reinscrição no canal (reconexão) relê os servidores sem precisar de outro evento', () => {
    const { invalidate } = setup()
    h.handlers.get('pusher:subscription_succeeded')!()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['environment-servers'] })
  })

  it('o evento do domínio também relê; na desmontagem os dois listeners saem', () => {
    const { invalidate, unmount } = setup()
    h.handlers.get('environment-servers-updated')!()
    expect(invalidate).toHaveBeenCalledTimes(1)
    unmount()
    expect(h.handlers.size).toBe(0)
    expect(h.released).toHaveBeenCalledWith('private-app')
  })
})
