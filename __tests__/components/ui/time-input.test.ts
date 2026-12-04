import { describe, expect, it } from 'vitest'
import { maskTimeInput, nearestSlot, parseTypedTime } from '@/components/ui/time-input'
import { buildTimeSlots } from '@/components/ui/time-slot-list'

describe('maskTimeInput (OPE-253)', () => {
  it('insere o ":" sozinho e limita a 4 dígitos', () => {
    expect(maskTimeInput('1430')).toBe('14:30')
    expect(maskTimeInput('143')).toBe('14:3')
    expect(maskTimeInput('14')).toBe('14')
    expect(maskTimeInput('143055')).toBe('14:30')
  })

  it('completa a hora de um dígito e descarta letras', () => {
    expect(maskTimeInput('9')).toBe('09')
    expect(maskTimeInput('930')).toBe('09:30')
    expect(maskTimeInput('1a4b:3c0')).toBe('14:30')
    expect(maskTimeInput('abc')).toBe('')
  })

  it('com o ":" presente não completa a hora: editar só a hora preserva os minutos', () => {
    expect(maskTimeInput('9:')).toBe('9:')
    expect(maskTimeInput('2:45')).toBe('2:45')
    expect(maskTimeInput('20:45')).toBe('20:45')
    expect(maskTimeInput(':45')).toBe(':45')
    expect(maskTimeInput('123:456')).toBe('12:45')
  })
})

describe('parseTypedTime (OPE-253)', () => {
  it('aceita as formas de digitação e devolve HH:mm', () => {
    expect(parseTypedTime('14:37')).toBe('14:37')
    expect(parseTypedTime('9:05')).toBe('09:05')
    expect(parseTypedTime('9')).toBe('09:00')
    expect(parseTypedTime('14')).toBe('14:00')
    expect(parseTypedTime('09:')).toBe('09:00')
    expect(parseTypedTime('2:45')).toBe('02:45')
    expect(parseTypedTime('930')).toBe('09:30')
    expect(parseTypedTime('2359')).toBe('23:59')
    expect(parseTypedTime('00:00')).toBe('00:00')
  })

  it('recusa horário inválido ou incompleto', () => {
    expect(parseTypedTime('24:00')).toBeNull()
    expect(parseTypedTime('12:60')).toBeNull()
    expect(parseTypedTime('25')).toBeNull()
    expect(parseTypedTime('14:3')).toBeNull()
    expect(parseTypedTime('')).toBeNull()
    expect(parseTypedTime('ab:cd')).toBeNull()
    expect(parseTypedTime(':45')).toBeNull()
  })
})

describe('nearestSlot (OPE-253)', () => {
  const slots = buildTimeSlots('00:00', '23:55', 5)

  it('acha o horário da lista igual ou logo depois do digitado', () => {
    expect(nearestSlot(slots, '14')).toBe('14:00')
    expect(nearestSlot(slots, '1')).toBe('10:00')
    expect(nearestSlot(slots, '14:3')).toBe('14:30')
    expect(nearestSlot(slots, '14:37')).toBe('14:40')
  })

  it('hora de um dígito com o ":" não junta os dígitos (2:45 → 02:45, não o fim do dia)', () => {
    expect(nearestSlot(slots, '2:45')).toBe('02:45')
    expect(nearestSlot(slots, '2:4')).toBe('02:40')
    expect(nearestSlot(slots, ':45')).toBe('00:45')
  })

  it('sem dígitos não aponta nada; depois do fim fica no último', () => {
    expect(nearestSlot(slots, '')).toBeUndefined()
    expect(nearestSlot(buildTimeSlots('08:00', '10:00', 30), '23:00')).toBe('10:00')
  })
})
