// @vitest-environment happy-dom

import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

/**
 * Revisão da prévia (01/12/2026): o tempo real do Sentinela vale para a mesa inteira. Quando o resumo
 * `WorkbenchDto.sentinel` muda (vem por `agentic-updated`), as avaliações da mesa são relidas mesmo com a aba
 * Sentinela fechada — os cards da Saída da IA e do plano não ficam presos no cache.
 */

vi.mock('@/lib/pusher/client', () => ({ acquireChannel: vi.fn(), releaseChannel: vi.fn(), isPusherClientAvailable: () => false }))

import { sentinelWorkbenchKey, useSentinelSummarySync } from '@/features/sentinel-agent/hooks/useSentinel'
import type { WorkbenchSentinelDto } from '@/features/sentinel-agent/types'

const summary = (pending: number): WorkbenchSentinelDto => ({ applies: true, executions: { triage: true, review: true }, triage: { id: 't1', planVersion: 1, state: 'done', outcome: 'review', total: 2, pending, differs: 0 }, review: null })

describe('useSentinelSummarySync', () => {
  it('invalida as avaliações da mesa quando o resumo muda, e só então', () => {
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { rerender } = renderHook(({ sentinel }) => useSentinelSummarySync({ id: 'w1', sentinel }), { wrapper, initialProps: { sentinel: summary(2) } })
    expect(invalidate).not.toHaveBeenCalled()
    rerender({ sentinel: summary(2) })
    expect(invalidate).not.toHaveBeenCalled()
    rerender({ sentinel: summary(1) })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: sentinelWorkbenchKey('w1') })
  })
})
