/** @vitest-environment happy-dom */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const motion = vi.hoisted(() => ({ reduce: false }))
vi.mock('framer-motion', () => ({ useReducedMotion: () => motion.reduce }))

import { useTabStripScroll } from '@/hooks/useTabStripScroll'

/** Faixa de 200 px com quatro abas de 100 px: cabem duas por vez. */
const layout = { clientWidth: 200, scrollLeft: 0 }
const TABS = ['a', 'b', 'c', 'd']
let resize: () => void = () => {}
const scrollTo = vi.fn()
const scrollIntoView = vi.fn()

function define(target: object, name: string, get: (this: HTMLElement) => unknown) {
  Object.defineProperty(target, name, { configurable: true, get })
}

function Harness({ value }: { value: string }) {
  const { listRef, edges, measure } = useTabStripScroll(value, TABS.length)
  return (
    <div ref={listRef} role="tablist" onScroll={measure} data-edges={`${edges.start}/${edges.end}`}>
      {TABS.map((tab) => (
        <button key={tab} role="tab" aria-selected={tab === value} data-index={TABS.indexOf(tab)} />
      ))}
    </div>
  )
}

const original = Object.fromEntries(
  ['clientWidth', 'scrollWidth', 'scrollLeft', 'offsetLeft', 'offsetWidth', 'scrollTo', 'scrollIntoView'].map((name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)]),
)

beforeEach(() => {
  motion.reduce = false
  Object.assign(layout, { clientWidth: 200, scrollLeft: 0 })
  scrollTo.mockReset()
  scrollIntoView.mockReset()
  const proto = HTMLElement.prototype
  define(proto, 'clientWidth', () => layout.clientWidth)
  define(proto, 'scrollWidth', () => 400)
  define(proto, 'scrollLeft', () => layout.scrollLeft)
  define(proto, 'offsetLeft', function () { return Number(this.dataset.index) * 100 })
  define(proto, 'offsetWidth', () => 100)
  define(proto, 'scrollTo', () => scrollTo)
  define(proto, 'scrollIntoView', () => scrollIntoView)
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe() {}
    disconnect() {}
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  for (const [name, descriptor] of Object.entries(original)) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor)
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name]
  }
})

describe('useTabStripScroll', () => {
  it('traz a aba escondida para a área visível, só na horizontal e sem rolar a página', () => {
    const { rerender } = render(<Harness value="a" />)
    rerender(<Harness value="d" />)
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ left: 200, behavior: 'smooth' })
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('não move a faixa quando a aba já está inteira à vista', () => {
    const { rerender } = render(<Harness value="a" />)
    rerender(<Harness value="b" />)
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('com movimento reduzido, rola sem animação', () => {
    motion.reduce = true
    render(<Harness value="c" />)
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ left: 100, behavior: 'auto' })
  })

  it('ao estreitar (girar o celular), reposiciona a aba ativa; sem mudança de largura, não mexe', () => {
    render(<Harness value="b" />)
    act(() => resize())
    expect(scrollTo).not.toHaveBeenCalled()
    layout.clientWidth = 150
    act(() => resize())
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ left: 50, behavior: 'auto' })
  })

  it('informa de que lado há abas escondidas conforme a rolagem', () => {
    render(<Harness value="a" />)
    const list = screen.getByRole('tablist')
    expect(list.dataset.edges).toBe('false/true')
    layout.scrollLeft = 200
    fireEvent.scroll(list)
    expect(list.dataset.edges).toBe('true/false')
  })
})
