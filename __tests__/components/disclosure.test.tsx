// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { framerMotionMock } from '../helpers/framer-motion'

/** Bloco recolhível compartilhado (OPE-238, "Ver código" do card de desvio). */

vi.mock('framer-motion', () => framerMotionMock())

import { Disclosure } from '@/components/ui/disclosure'

describe('Disclosure', () => {
  it('começa fechado, abre e fecha pelo botão, que aponta para o painel', () => {
    render(<Disclosure label="Ver código" openLabel="Ocultar código"><p>conteúdo</p></Disclosure>)
    const button = screen.getByRole('button', { name: 'Ver código' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('conteúdo')).toBeNull()
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(button.textContent).toContain('Ocultar código')
    const panel = document.getElementById(button.getAttribute('aria-controls')!)
    expect(panel?.textContent).toBe('conteúdo')
    fireEvent.click(button)
    expect(screen.queryByText('conteúdo')).toBeNull()
  })

  it('defaultOpen começa aberto; sem openLabel o rótulo não muda', () => {
    render(<Disclosure label="Detalhes" defaultOpen><p>aberto</p></Disclosure>)
    expect(screen.getByText('aberto')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Detalhes' }).getAttribute('aria-expanded')).toBe('true')
  })
})
