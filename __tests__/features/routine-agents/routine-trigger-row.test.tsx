/** @vitest-environment happy-dom */
import { render, screen, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'
import { useForm } from 'react-hook-form'
import { framerMotionMock } from '../../helpers/framer-motion'

vi.mock('framer-motion', () => framerMotionMock())

import { RoutineTriggerRow } from '@/features/routine-agents/components/editor/RoutineTriggerRow'
import { DEFAULT_ROUTINE_AGENT_INPUT, type RoutineAgentInput, type RoutineTrigger } from '@/features/routine-agents/schemas'

function renderRow(trigger: RoutineTrigger) {
  function Harness() {
    const form = useForm<RoutineAgentInput>({ mode: 'onChange', defaultValues: { ...DEFAULT_ROUTINE_AGENT_INPUT, objective: 'x', triggers: [trigger], engine: 'opencode', opencode: { ...DEFAULT_ROUTINE_AGENT_INPUT.opencode, model: 'a/b' }, opex: { ...DEFAULT_ROUTINE_AGENT_INPUT.opex, provider: 'anthropic', model: 'claude' } } })
    return <RoutineTriggerRow form={form} index={0} onRemove={() => {}} webhookUrl={null} />
  }
  return render(<Harness />)
}

describe('RoutineTriggerRow — gatilho de intervalo com janela (OPE-1)', () => {
  it('mostra campos opcionais Das/Às (TimePicker HH:mm) mesmo sem janela', () => {
    renderRow({ id: 't1', enabled: true, kind: 'interval', every: 15, unit: 'minutes' })
    expect(screen.getByText('Das (opcional)')).toBeTruthy()
    expect(screen.getByText('Às (opcional)')).toBeTruthy()
    expect(screen.getAllByText('Sem janela').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByLabelText('Das')).toBeTruthy()
    expect(screen.getByLabelText('Às')).toBeTruthy()
    // sem janela, sem botão Limpar
    expect(screen.queryByLabelText("Limpar 'das'")).toBeNull()
    expect(screen.queryByLabelText("Limpar 'às'")).toBeNull()
  })

  it('com janela mostra os horários e permite Limpar', () => {
    renderRow({ id: 't1', enabled: true, kind: 'interval', every: 15, unit: 'minutes', from: '08:00', to: '20:00' })
    expect(screen.getByText('08:00')).toBeTruthy()
    expect(screen.getByText('20:00')).toBeTruthy()
    expect(screen.getByLabelText("Limpar 'das'")).toBeTruthy()
    expect(screen.getByLabelText("Limpar 'às'")).toBeTruthy()
    fireEvent.click(screen.getByLabelText("Limpar 'das'"))
  })
})
