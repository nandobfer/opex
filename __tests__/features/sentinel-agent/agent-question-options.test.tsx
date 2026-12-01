// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

/** Variante `cards` do AgentQuestionOptions (OPE-232): as linhas atuais continuam iguais. */

import { framerMotionMock } from '../../helpers/framer-motion'

vi.mock('framer-motion', () => framerMotionMock())

import { AgentQuestionOptions } from '@/components/agent-questions/AgentQuestionOptions'

const OPTIONS = [
  { value: 'o1', label: 'api:v1:x', description: 'Escopo só desta rota' },
  { value: 'o2', label: 'api:v1:*' },
]

describe('AgentQuestionOptions', () => {
  it('cards: escolha única com o selo "Recomendada" e a opção marcada', () => {
    const onChange = vi.fn()
    render(<AgentQuestionOptions id="q1" options={OPTIONS} value="o1" multiple={false} variant="cards" recommended={['o1']} onChange={onChange} />)
    const group = screen.getByRole('radiogroup')
    expect(group.getAttribute('class')).toContain('grid')
    const radios = screen.getAllByRole('radio')
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual(['true', 'false'])
    expect(screen.getByText('Recomendada')).toBeTruthy()
    expect(screen.queryAllByText('Recomendada')).toHaveLength(1)
    fireEvent.click(radios[1]!)
    expect(onChange).toHaveBeenCalledWith('o2')
  })

  it('cards: múltipla usa checkbox e acumula as escolhas', () => {
    const onChange = vi.fn()
    render(<AgentQuestionOptions id="q2" options={OPTIONS} value={['o1']} multiple variant="cards" onChange={onChange} />)
    const boxes = screen.getAllByRole('checkbox')
    expect(boxes[0]!.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(boxes[1]!)
    expect(onChange).toHaveBeenCalledWith(['o1', 'o2'])
    fireEvent.click(boxes[0]!)
    expect(onChange).toHaveBeenCalledWith([])
  })

  it('sem a variante (linhas atuais da mesa e do refinamento): empilhadas e sem selo', () => {
    render(<AgentQuestionOptions id="q3" options={OPTIONS} value="" multiple={false} recommended={['o1']} onChange={() => undefined} />)
    expect(screen.getByRole('radiogroup').getAttribute('class')).toBe('space-y-1.5')
    expect(screen.queryByText('Recomendada')).toBeNull()
    expect(screen.queryByRole('radio', { checked: true })).toBeNull()
  })

  it('desabilitado não dispara a escolha', () => {
    const onChange = vi.fn()
    render(<AgentQuestionOptions id="q4" options={OPTIONS} value="" multiple={false} variant="cards" disabled onChange={onChange} />)
    fireEvent.click(screen.getAllByRole('radio')[0]!)
    expect(onChange).not.toHaveBeenCalled()
  })
})
