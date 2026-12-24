/** @vitest-environment happy-dom */

import { createRef, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { framerMotionMock } from '../../helpers/framer-motion'

/** OPE-280: campo e mensagens do chat com o agente trabalhando. */

const mocks = vi.hoisted(() => ({ post: vi.fn(), toastError: vi.fn() }))

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('sonner', () => ({ toast: { error: mocks.toastError, success: vi.fn() } }))
vi.mock('@/lib/api', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), api: { post: mocks.post, get: vi.fn(() => new Promise(() => {})) } }))

import { OpexComposer, type OpexComposerHandle } from '@/features/opex-agent/components/chat/OpexComposer'
import { AssistantMessage, UserMessage } from '@/features/opex-agent/components/chat/OpexMessageItem'
import { opexSessionKey, useSendOpexMessage } from '@/features/opex-agent/hooks/useOpexSessions'
import { composerDraftsKey, returnedDraftsKey, returnToComposer } from '@/features/opex-agent/hooks/useComposerDraft'
import { OPEX_MESSAGE_MAX, OPEX_TABS_STORAGE_KEY } from '@/features/opex-agent/constants'
import type { OpexFileDto, OpexMessageDto, OpexPart, OpexSessionDetailDto } from '@/features/opex-agent/types'

const field = () => screen.getByLabelText('Mensagem para o Agente Opex') as HTMLTextAreaElement
const attachments = { items: [], onFiles: vi.fn(), onRetry: vi.fn(), onRemove: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
})
afterEach(cleanup)

describe('campo com o agente respondendo', () => {
  it('Enter envia, e Parar e Enviar ficam juntos', () => {
    const onSend = vi.fn()
    const onStop = vi.fn()
    render(<OpexComposer onSend={onSend} attachments={attachments} onStop={onStop} running sending={false} stopping={false} />)
    fireEvent.change(field(), { target: { value: 'só as abertas' } })
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(onSend).toHaveBeenCalledWith('só as abertas')
    expect(field().value).toBe('')
    expect(screen.getByRole('button', { name: 'Enviar mensagem' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Parar resposta' }))
    expect(onStop).toHaveBeenCalledTimes(1)
  })

  it('sem execução, Parar não aparece', () => {
    render(<OpexComposer onSend={vi.fn()} attachments={attachments} onStop={vi.fn()} running={false} sending={false} stopping={false} />)
    expect(screen.queryByRole('button', { name: 'Parar resposta' })).toBeNull()
  })

  it('o texto do envio que falhou volta sem apagar o que foi digitado depois', () => {
    const ref = createRef<OpexComposerHandle>()
    render(<OpexComposer ref={ref} onSend={vi.fn()} attachments={attachments} onStop={vi.fn()} running sending={false} stopping={false} />)
    fireEvent.change(field(), { target: { value: 'novo' } })
    act(() => ref.current!.restoreText('perdido'))
    expect(field().value).toBe('perdido\nnovo')
  })

  it('os dois textos não cabem no campo: o recusado fica acima dele, inteiro, e troca de lugar com o rascunho', () => {
    const ref = createRef<OpexComposerHandle>()
    const refused = 'r'.repeat(OPEX_MESSAGE_MAX)
    const stored = () => (JSON.parse(window.localStorage.getItem(returnedDraftsKey(OPEX_TABS_STORAGE_KEY)) ?? '{}') as Record<string, string[]>).s1
    const view = <OpexComposer ref={ref} draftId="s1" onSend={vi.fn()} attachments={attachments} onStop={vi.fn()} running sending={false} stopping={false} />
    const first = render(view)
    fireEvent.change(field(), { target: { value: 'rascunho novo' } })
    act(() => ref.current!.restoreText(refused))
    expect(field().value).toBe('rascunho novo')
    expect(stored()).toEqual([refused])
    // Fechar e reabrir o chat não perde nenhum dos dois.
    first.unmount()
    render(view)
    expect(field().value).toBe('rascunho novo')
    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao campo' }))
    expect(field().value).toBe(refused)
    expect(stored()).toEqual(['rascunho novo'])
    fireEvent.click(screen.getByRole('button', { name: 'Descartar mensagem não enviada' }))
    expect(stored()).toBeUndefined()
    expect(field().value).toBe(refused)
  })

  it('falha com o chat fechado: o texto volta ao campo ao reabrir', () => {
    window.localStorage.setItem(composerDraftsKey(OPEX_TABS_STORAGE_KEY), JSON.stringify({ s1: 'novo' }))
    returnToComposer(OPEX_TABS_STORAGE_KEY, 's1', 'perdido')
    render(<OpexComposer draftId="s1" onSend={vi.fn()} attachments={attachments} onStop={vi.fn()} running sending={false} stopping={false} />)
    expect(field().value).toBe('perdido\nnovo')
    expect(screen.queryByTestId('opex-returned-message')).toBeNull()
  })
})

describe('mensagem na conversa', () => {
  const part = (state: 'pending' | 'delivered'): OpexPart => ({ type: 'steer', id: 'u2', text: 'só as abertas', files: [], state })

  it('fica dentro da resposta com a marca discreta; a espera some na entrega', () => {
    const { rerender } = render(<AssistantMessage parts={[{ type: 'text', text: 'Vou listar.' }, part('pending')]} streaming />)
    expect(screen.getByTestId('opex-steer-message').textContent).toContain('só as abertas')
    expect(screen.getByTestId('opex-steer-note').textContent).toContain('aguardando a próxima etapa')
    rerender(<AssistantMessage parts={[{ type: 'text', text: 'Vou listar.' }, part('delivered')]} streaming />)
    expect(screen.getByTestId('opex-steer-note').textContent).toContain('Enviada durante a execução')
    expect(screen.getByTestId('opex-steer-note').textContent).not.toContain('aguardando')
  })

  it('sem turno que a responda, mostra o motivo', () => {
    render(<UserMessage message={{ id: 'u2', role: 'user', kind: 'message', text: 'oi', files: [], parts: [], steer: { turnId: 'a1', state: 'failed', error: 'Agente desativado' } } as unknown as OpexMessageDto} />)
    expect(screen.getByRole('alert').textContent).toContain('Agente desativado')
  })
})

describe('envio', () => {
  function setup(onFailed = vi.fn(), onSent = vi.fn()) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = renderHook(() => useSendOpexMessage('s1', { onFailed, onSent }), { wrapper })
    return { hook, client, onFailed, onSent }
  }

  it('falha: devolve o texto com aviso, e repetir usa a mesma chave de envio', async () => {
    const { hook, onFailed } = setup()
    mocks.post.mockRejectedValueOnce(new Error('rede')).mockResolvedValueOnce({ data: { success: true, data: { id: 'u2' } } })
    act(() => hook.result.current.mutate({ text: 'oi', turnId: 'a1' }))
    await waitFor(() => expect(onFailed).toHaveBeenCalledWith('oi'))
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
    act(() => hook.result.current.mutate({ text: 'oi', turnId: 'a1' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2))
    const ids = mocks.post.mock.calls.map((call) => (call[1] as { clientId: string }).clientId)
    expect(ids[0]).toBeTruthy()
    expect(ids[1]).toBe(ids[0])
  })

  it('outra mensagem usa outra chave', async () => {
    const { hook } = setup()
    mocks.post.mockResolvedValue({ data: { success: true, data: { id: 'u2' } } })
    act(() => hook.result.current.mutate({ text: 'oi' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    act(() => hook.result.current.mutate({ text: 'oi' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2))
    const ids = mocks.post.mock.calls.map((call) => (call[1] as { clientId: string }).clientId)
    expect(ids[1]).not.toBe(ids[0])
  })

  const stored = (id: string, over: Partial<OpexMessageDto> = {}) => ({ id, role: 'user', kind: 'message', text: 'oi', files: [], parts: [], ...over }) as unknown as OpexMessageDto
  const reply = stored('a1', { role: 'assistant', parts: [{ type: 'steer', id: 'u2', text: 'oi', files: [], state: 'delivered' }] })

  it.each([
    ['a releitura chega antes da resposta do envio', false],
    ['repetição depois do fim do turno', true],
  ])('mensagem já gravada dentro da resposta não aparece de novo (%s)', async (_, before) => {
    const { hook, client } = setup()
    const cacheKey = opexSessionKey('opex-agent', 's1')
    const detail = { session: { id: 's1', status: 'idle' }, messages: [stored('u1'), reply] } as unknown as OpexSessionDetailDto
    client.setQueryData(cacheKey, before ? detail : { ...detail, messages: [stored('u1')] })
    let answer: (value: unknown) => void = () => {}
    mocks.post.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    act(() => hook.result.current.mutate({ text: 'oi', turnId: 'a1' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalled())
    if (!before) client.setQueryData(cacheKey, detail)
    await act(async () => answer({ data: { success: true, data: stored('u2') } }))
    await waitFor(() => expect(client.getQueryData<OpexSessionDetailDto>(cacheKey)!.messages.map((item) => item.id)).toEqual(['u1', 'a1']))
  })

  it('chat fechado durante o envio: o sucesso ainda avisa quais anexos saíram; a recusa não', async () => {
    const { hook, onSent } = setup()
    const input = { text: 'veja', files: [{ id: 'f1' } as OpexFileDto] }
    let answer: (value: unknown) => void = () => {}
    mocks.post.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    act(() => hook.result.current.mutate(input))
    await waitFor(() => expect(mocks.post).toHaveBeenCalled())
    hook.unmount()
    answer({ data: { success: true, data: stored('u2') } })
    await waitFor(() => expect(onSent).toHaveBeenCalledWith(input))

    const other = setup()
    mocks.post.mockRejectedValueOnce(new Error('rede'))
    act(() => other.hook.result.current.mutate(input))
    await waitFor(() => expect(other.onFailed).toHaveBeenCalled())
    expect(other.onSent).not.toHaveBeenCalled()
  })

  it('falha tira só a otimista: o que chegou no meio do envio continua', async () => {
    const { hook, client } = setup()
    const cacheKey = opexSessionKey('opex-agent', 's1')
    client.setQueryData(cacheKey, { session: { id: 's1', status: 'running' }, messages: [] } as unknown as OpexSessionDetailDto)
    let fail: (error: Error) => void = () => {}
    mocks.post.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
    act(() => hook.result.current.mutate({ text: 'oi', turnId: 'a1' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalled())
    expect(client.getQueryData<OpexSessionDetailDto>(cacheKey)!.messages.map((item) => item.steer?.state)).toEqual(['pending'])
    client.setQueryData<OpexSessionDetailDto>(cacheKey, (current) => current && { ...current, messages: [{ id: 'a0', role: 'assistant' } as OpexMessageDto, ...current.messages] })
    await act(async () => fail(new Error('rede')))
    await waitFor(() => expect(client.getQueryData<OpexSessionDetailDto>(cacheKey)!.messages.map((item) => item.id)).toEqual(['a0']))
  })
})
