/** @vitest-environment happy-dom */
import React from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: { get: mocks.get, post: vi.fn() }, unwrapApi: (body: { data: unknown }) => body.data, apiErrorMessage: () => '' }))
vi.unmock('@/features/delivery-guide/hooks/useDeliveryGuide')

import { useDeliveryGuide } from '@/features/delivery-guide/hooks/useDeliveryGuide'
import { DELIVERY_GUIDE_POLL_MS } from '@/features/delivery-guide/constants'

/** Releitura da aba aberta enquanto o guia está em andamento, sem nenhum evento da mesa. */

const respond = (guide: Record<string, unknown>) => mocks.get.mockResolvedValue({ data: { data: { checking: false, ...guide } } })
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

beforeEach(() => {
  vi.useFakeTimers()
  mocks.get.mockReset()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('releitura do guia', () => {
  it('geração órfã passa a "interrompida" só com o tempo, e a releitura para', async () => {
    respond({ state: 'generating' })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(() => useDeliveryGuide('w1'), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
    await wait(10)
    expect(result.current.data?.state).toBe('generating')
    // O batimento venceu no servidor; nenhum evento chega.
    respond({ state: 'interrupted', canGenerate: true })
    await wait(DELIVERY_GUIDE_POLL_MS + 10)
    expect(result.current.data).toMatchObject({ state: 'interrupted', canGenerate: true })
    const calls = mocks.get.mock.calls.length
    await wait(DELIVERY_GUIDE_POLL_MS * 4)
    expect(mocks.get).toHaveBeenCalledTimes(calls)
  })
})
