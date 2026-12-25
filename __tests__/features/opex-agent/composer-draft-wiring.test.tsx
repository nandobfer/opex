/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * OPE-195: a ligação real do rascunho — o `OpexChat` passa a aba da sessão ao campo e o `useAgentChat`
 * esquece os rascunhos das sessões que saíram da lista (os demais testes usam dublês desses pontos).
 */

const mocks = vi.hoisted(() => ({
  sessions: [] as { id: string; status: string; title: string }[],
  ready: [] as { localId: string; uploaded: { id: string } }[],
  clearSent: vi.fn(),
  sendOptions: null as null | { onSent: (input: { text: string; files?: { id: string }[] }) => void; onFailed: (text: string) => void },
}))

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
vi.mock('@/features/opex-agent/hooks/useOpexSessions', () => {
  const mutation = () => ({ mutate: vi.fn(), isPending: false })
  return {
    useOpexSessions: () => ({ data: mocks.sessions }),
    useOpexSession: () => ({ data: { session: { id: 's1', status: 'idle' }, messages: [] }, isLoading: false, isError: false }),
    useSendOpexMessage: (_id: string, options: typeof mocks.sendOptions) => ((mocks.sendOptions = options), mutation()),
    useInterruptOpex: mutation,
    useDecideOpexAction: mutation,
  }
})
vi.mock('@/features/opex-agent/hooks/useOpexStream', () => ({ useOpexStream: () => ({ live: null, settled: null, status: null, connected: true }) }))
vi.mock('@/features/opex-agent/hooks/useOpexUploads', () => ({
  useOpexUploads: () => ({ items: [], ready: mocks.ready, enqueue: vi.fn(), retry: vi.fn(), remove: vi.fn(), clearSent: mocks.clearSent }),
}))
// A faixa "Observando…" consulta a rota de observações: rede mockada (o rascunho não depende dela).
vi.mock('@/features/opex-agent/hooks/useOpexWatches', () => ({
  useOpexSessionWatches: () => ({ data: [], isLoading: false }),
  useCancelOpexWatch: () => ({ mutate: vi.fn(), isPending: false }),
  useOpexWatchesRealtime: () => {},
  activeWatches: () => [],
}))
vi.mock('@/features/opex-agent/hooks/useOpexSettings', () => ({
  useOpexView: () => ({ data: { availability: { available: true, reason: null }, files: { maxPerMessage: 5, maxSizeMb: 10 } }, isLoading: false }),
}))

import { OpexChat } from '@/features/opex-agent/components/chat/OpexChat'
import { useAgentChat } from '@/features/opex-agent/components/agents/AgentChatBody'
import { composerDraftsKey } from '@/features/opex-agent/hooks/useComposerDraft'
import { OPEX_DRAFT_TAB } from '@/features/opex-agent/hooks/useOpexTabs'
import { OPEX_TABS_STORAGE_KEY } from '@/features/opex-agent/constants'

const draftsKey = composerDraftsKey(OPEX_TABS_STORAGE_KEY)
const field = () => screen.getByLabelText('Mensagem para o Agente Opex') as HTMLTextAreaElement

/** O `OpexChat` real tem hooks do TanStack Query (observações de evento, OPE-194). */
function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  window.localStorage.clear()
  mocks.sessions = []
  mocks.ready = []
  mocks.clearSent.mockClear()
})
afterEach(cleanup)

describe('ligação do rascunho no chat real', () => {
  it('OpexChat: o texto digitado na sessão volta depois de desmontar e montar', () => {
    const first = render(<OpexChat sessionId="s1" />, { wrapper })
    fireEvent.change(field(), { target: { value: 'continua depois' } })
    expect(JSON.parse(window.localStorage.getItem(draftsKey) ?? '{}')).toEqual({ s1: 'continua depois' })
    first.unmount()
    render(<OpexChat sessionId="s1" />, { wrapper })
    expect(field().value).toBe('continua depois')
  })

  it('OPE-280: envio concluído com o chat fechado tira da fila só os anexos enviados; a falha devolve o texto', () => {
    mocks.ready = [{ localId: 'l1', uploaded: { id: 'f1' } }, { localId: 'l2', uploaded: { id: 'f2' } }]
    const first = render(<OpexChat sessionId="s1" />, { wrapper })
    first.unmount()
    mocks.sendOptions!.onSent({ text: 'veja', files: [{ id: 'f1' }] })
    expect(mocks.clearSent).toHaveBeenCalledWith(['l1'])
    mocks.sendOptions!.onFailed('perdido')
    render(<OpexChat sessionId="s1" />, { wrapper })
    expect(field().value).toBe('perdido')
  })

  it('useAgentChat esquece o rascunho de sessão que saiu da lista e mantém a "Nova sessão"', async () => {
    window.localStorage.setItem(draftsKey, JSON.stringify({ [OPEX_DRAFT_TAB]: 'nova', a: 'fica', gone: 'some' }))
    mocks.sessions = [{ id: 'a', status: 'idle', title: 'A' }]
    renderHook(() => useAgentChat())
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(draftsKey) ?? '{}')).toEqual({ [OPEX_DRAFT_TAB]: 'nova', a: 'fica' }))
  })
})
