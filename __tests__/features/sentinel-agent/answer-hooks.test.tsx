// @vitest-environment happy-dom

import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

/**
 * Revisão adversária (plano v3, F2): responder uma decisão ou um desvio relê a mesa (`WorkbenchDto.sentinel`) sem
 * depender do Pusher — Implementar, Aplicar, Aprovar e seguir e o contador da aba não ficam com os números antigos.
 */

const mocks = vi.hoisted(() => ({ put: vi.fn() }))
vi.mock('@/lib/pusher/client', () => ({ acquireChannel: vi.fn(), releaseChannel: vi.fn(), isPusherClientAvailable: () => false }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('@/lib/api', () => ({ api: { put: mocks.put }, unwrapApi: (body: { data: unknown }) => body.data, apiErrorMessage: (_error: unknown, fallback: string) => fallback }))

import { agenticKey } from '@/features/agentic/hooks/useAgentic'
import { useAnswerDecision, useAnswerDeviation } from '@/features/sentinel-agent/hooks/useSentinel'

const setup = () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { invalidate, wrapper }
}

describe('respostas do Sentinela relêem o resumo da mesa', () => {
  it('decisão respondida invalida a mesa', async () => {
    mocks.put.mockResolvedValue({ data: { data: { id: 'tr1' } } })
    const { invalidate, wrapper } = setup()
    const { result } = renderHook(() => useAnswerDecision('w1'), { wrapper })
    await act(() => result.current.mutateAsync({ triageId: 'tr1', decisionId: 'd1', answer: { optionIds: ['o2'], otherText: null, freeText: null } }))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: agenticKey('workbench') })
  })

  it('desvio respondido invalida a mesa', async () => {
    mocks.put.mockResolvedValue({ data: { data: { id: 'r1' } } })
    const { invalidate, wrapper } = setup()
    const { result } = renderHook(() => useAnswerDeviation('w1'), { wrapper })
    await act(() => result.current.mutateAsync({ reviewId: 'r1', deviationId: 'H1', answer: { answer: 'keep', text: null } }))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: agenticKey('workbench') })
  })
})
