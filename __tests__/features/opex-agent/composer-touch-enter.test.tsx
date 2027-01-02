/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

/** OPE-3: no celular, o Enter do teclado virtual quebra a linha em vez de enviar. */

vi.mock('framer-motion', () => framerMotionMock())

import { OpexComposer } from '@/features/opex-agent/components/chat/OpexComposer'

const attachments = { items: [], onFiles: vi.fn(), onRetry: vi.fn(), onRemove: vi.fn() }
const field = () => screen.getByLabelText('Mensagem para o Agente Opex') as HTMLTextAreaElement

function setup(touch: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: touch && query.includes('pointer: coarse'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const onSend = vi.fn()
  render(<OpexComposer onSend={onSend} attachments={attachments} onStop={vi.fn()} running={false} sending={false} stopping={false} />)
  return onSend
}

/** Pressiona a tecla; `true` = o navegador ainda faz o padrão dela (no Enter, quebrar a linha). */
function press(init: KeyboardEventInit) {
  const event = createEvent.keyDown(field(), { key: 'Enter', ...init })
  fireEvent(field(), event)
  return !event.defaultPrevented
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Enter no campo do chat', () => {
  it('toque: quebra a linha e só o botão envia, com as linhas', () => {
    const onSend = setup(true)
    fireEvent.change(field(), { target: { value: 'primeira' } })
    expect(press({})).toBe(true)
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.change(field(), { target: { value: 'primeira\nsegunda' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar mensagem' }))
    expect(onSend).toHaveBeenCalledWith('primeira\nsegunda')
  })

  it.each([{ ctrlKey: true }, { metaKey: true }])('toque com teclado físico: %o envia', (init) => {
    const onSend = setup(true)
    fireEvent.change(field(), { target: { value: 'oi' } })
    expect(press(init)).toBe(false)
    expect(onSend).toHaveBeenCalledWith('oi')
  })

  it('toque: a ajuda e a tecla do teclado virtual dizem o que o Enter faz', () => {
    setup(true)
    expect(screen.getByText(/Enter quebra linha · toque na seta para enviar/)).toBeTruthy()
    expect(field().getAttribute('enterkeyhint')).toBe('enter')
    expect(screen.getByRole('button', { name: 'Enviar mensagem' }).getAttribute('title')).toBe('Enviar')
  })

  it('computador: Enter envia e Shift+Enter quebra a linha', () => {
    const onSend = setup(false)
    fireEvent.change(field(), { target: { value: 'oi' } })
    expect(press({ shiftKey: true })).toBe(true)
    expect(onSend).not.toHaveBeenCalled()
    expect(press({})).toBe(false)
    expect(onSend).toHaveBeenCalledWith('oi')
    expect(screen.getByText(/Enter envia · Shift\+Enter quebra linha/)).toBeTruthy()
  })
})
