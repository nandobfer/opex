/** @vitest-environment happy-dom */

import React, { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

vi.mock('framer-motion', () => framerMotionMock())

import { TimePicker, type TimePickerProps } from '@/components/ui/time-picker'

afterEach(() => cleanup())

function Harness({ initial = '08:00', onChange, ...props }: Partial<TimePickerProps> & { initial?: string }) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <TimePicker
        aria-label="Horário"
        step={5}
        {...props}
        value={value}
        onChange={(next) => {
          onChange?.(next)
          setValue(next)
        }}
      />
      <output data-testid="value">{value}</output>
    </>
  )
}

const field = () => screen.getByRole('combobox', { name: 'Horário' }) as HTMLInputElement
const type = (text: string) => fireEvent.change(field(), { target: { value: text } })

describe('TimePicker — digitação (OPE-253)', () => {
  it('digitar com máscara 24 h e sair do campo grava, inclusive fora do passo da lista', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    type('1437')
    expect(field().value).toBe('14:37')
    fireEvent.blur(field())
    expect(onChange).toHaveBeenCalledWith('14:37')
    expect(screen.getByTestId('value').textContent).toBe('14:37')
  })

  it('Enter grava e completa a forma curta', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    type('9')
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('09:00')
    expect(field().value).toBe('09:00')
  })

  it('horário inválido ou vazio volta ao valor anterior sem gravar', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    type('25:00')
    fireEvent.blur(field())
    expect(field().value).toBe('08:00')
    type('')
    fireEvent.blur(field())
    expect(field().value).toBe('08:00')
    type('14:3')
    fireEvent.blur(field())
    expect(field().value).toBe('08:00')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('Esc descarta a digitação', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    type('1500')
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(field().value).toBe('08:00')
    fireEvent.blur(field())
    expect(onChange).not.toHaveBeenCalled()
  })

  it('respeita min, max e isDisabled', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} min="08:00" max="18:00" isDisabled={(slot) => slot === '12:00'} />)
    for (const text of ['07:55', '18:05', '12:00']) {
      type(text)
      fireEvent.blur(field())
      expect(field().value).toBe('08:00')
    }
    expect(onChange).not.toHaveBeenCalled()
  })

  it('acompanha o valor quando ele muda por fora', () => {
    const { rerender } = render(<TimePicker aria-label="Horário" value="08:00" onChange={() => {}} />)
    expect(field().value).toBe('08:00')
    rerender(<TimePicker aria-label="Horário" value="" onChange={() => {}} placeholder="Sem janela" />)
    expect(field().value).toBe('')
    expect(field().getAttribute('placeholder')).toBe('Sem janela')
  })
})

describe('TimePicker — lista (OPE-253)', () => {
  it('é um combobox: clicar abre a lista e escolher grava e fecha', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    expect(field().getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(field())
    expect(field().getAttribute('aria-expanded')).toBe('true')
    const listbox = screen.getByRole('listbox')
    expect(field().getAttribute('aria-controls')).toBe(listbox.id)
    fireEvent.click(screen.getByRole('option', { name: '09:15' }))
    expect(onChange).toHaveBeenCalledWith('09:15')
    expect(field().value).toBe('09:15')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('digitação parcial antes de clicar numa opção não impede a escolha', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    type('1')
    fireEvent.blur(field())
    fireEvent.click(screen.getByRole('option', { name: '10:30' }))
    expect(onChange).toHaveBeenLastCalledWith('10:30')
  })

  it('seta para baixo abre a lista', () => {
    render(<Harness />)
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    expect(screen.getByRole('listbox')).toBeTruthy()
    expect(screen.getByRole('option', { name: '08:00' }).getAttribute('aria-selected')).toBe('true')
  })

  it('desligado não deixa digitar nem abrir', () => {
    render(<Harness disabled />)
    expect(field().disabled).toBe(true)
    expect((screen.getByLabelText('Abrir lista de horários') as HTMLButtonElement).disabled).toBe(true)
  })
})
