/** @vitest-environment happy-dom */
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'
import { useForm, useWatch } from 'react-hook-form'
import { framerMotionMock } from '../../helpers/framer-motion'

vi.mock('framer-motion', () => framerMotionMock())

import { RoutineTriggerRow } from '@/features/routine-agents/components/editor/RoutineTriggerRow'
import { DEFAULT_ROUTINE_AGENT_INPUT, type RoutineAgentInput, type RoutineTrigger } from '@/features/routine-agents/schemas'

function renderRow(trigger: RoutineTrigger) {
  const current: { trigger?: RoutineTrigger } = {}
  function Harness() {
    const form = useForm<RoutineAgentInput>({ mode: 'onChange', defaultValues: { ...DEFAULT_ROUTINE_AGENT_INPUT, objective: 'x', triggers: [trigger], engine: 'opencode', opencode: { ...DEFAULT_ROUTINE_AGENT_INPUT.opencode, model: 'a/b' }, opex: { ...DEFAULT_ROUTINE_AGENT_INPUT.opex, provider: 'anthropic', model: 'claude' } } })
    current.trigger = useWatch({ control: form.control, name: 'triggers.0' })
    return <RoutineTriggerRow form={form} index={0} onRemove={() => {}} webhookUrl={null} />
  }
  render(<Harness />)
  return current
}

const typeTime = (label: string, text: string) => {
  const input = screen.getByRole('combobox', { name: label })
  fireEvent.change(input, { target: { value: text } })
  fireEvent.blur(input)
}

describe('RoutineTriggerRow — gatilho de intervalo com janela (OPE-1)', () => {
  it('mostra campos opcionais Das/Às (TimePicker HH:mm) mesmo sem janela', () => {
    renderRow({ id: 't1', enabled: true, kind: 'interval', every: 15, unit: 'minutes' })
    expect(screen.getByText('Das (opcional)')).toBeTruthy()
    expect(screen.getByText('Às (opcional)')).toBeTruthy()
    expect(screen.getAllByPlaceholderText('Sem janela').length).toBe(2)
    expect(screen.getByLabelText('Das')).toBeTruthy()
    expect(screen.getByLabelText('Às')).toBeTruthy()
    // sem janela, sem botão Limpar
    expect(screen.queryByLabelText("Limpar 'das'")).toBeNull()
    expect(screen.queryByLabelText("Limpar 'às'")).toBeNull()
  })

  it('com janela mostra os horários e permite Limpar', () => {
    renderRow({ id: 't1', enabled: true, kind: 'interval', every: 15, unit: 'minutes', from: '08:00', to: '20:00' })
    expect(screen.getByDisplayValue('08:00')).toBeTruthy()
    expect(screen.getByDisplayValue('20:00')).toBeTruthy()
    expect(screen.getByLabelText("Limpar 'das'")).toBeTruthy()
    expect(screen.getByLabelText("Limpar 'às'")).toBeTruthy()
    fireEvent.click(screen.getByLabelText("Limpar 'das'"))
  })
})

describe('RoutineTriggerRow — horário digitado (OPE-253)', () => {
  it('janela do intervalo: digitar Das/Às grava a janela e Limpar continua funcionando', () => {
    const current = renderRow({ id: 't1', enabled: true, kind: 'interval', every: 15, unit: 'minutes' })
    typeTime('Das', '0730')
    typeTime('Às', '1807')
    expect(current.trigger).toMatchObject({ from: '07:30', to: '18:07' })
    fireEvent.click(screen.getByLabelText("Limpar 'às'"))
    expect(current.trigger).toMatchObject({ from: '07:30', to: undefined })
    expect((screen.getByRole('combobox', { name: 'Às' }) as HTMLInputElement).value).toBe('')
  })

  it('diário e semanal: digitar grava o horário; inválido mantém o anterior', () => {
    const daily = renderRow({ id: 't1', enabled: true, kind: 'daily', time: '08:00' })
    typeTime('Horário', '2213')
    expect(daily.trigger).toMatchObject({ time: '22:13' })
    typeTime('Horário', '99')
    expect(daily.trigger).toMatchObject({ time: '22:13' })
    cleanup()
    const weekly = renderRow({ id: 't1', enabled: true, kind: 'weekly', days: [1], time: '08:00' })
    typeTime('Horário', '6:45')
    expect(weekly.trigger).toMatchObject({ time: '06:45', days: [1] })
  })

  it('único: digitar o horário mantém a data', () => {
    const current = renderRow({ id: 't1', enabled: true, kind: 'once', at: '2026-12-10T08:00' })
    typeTime('Horário', '1742')
    expect(current.trigger).toMatchObject({ at: '2026-12-10T17:42' })
  })
})
