import { describe, expect, it } from 'vitest'
import { runDisabledReason } from '@/features/routine-agents/chat'
import { cloneTriggers, isCloneManualHold, missingCloneSecrets, nextCloneName, ROUTINE_NAME_TAKEN_MESSAGE, routineCloneInputSchema } from '@/features/routine-agents/clone'
import type { RoutineTrigger } from '@/features/routine-agents/schemas'

/** Regras puras do clone de agente rotineiro (OPE-252). */

const keys = (...names: string[]) => new Set(names.map((name) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()))

describe('nextCloneName', () => {
  it('acrescenta o primeiro número livre a partir de 2', () => {
    expect(nextCloneName('Garimpeiro', keys('garimpeiro'))).toBe('Garimpeiro 2')
    expect(nextCloneName('Garimpeiro', keys('garimpeiro', 'garimpeiro 2'))).toBe('Garimpeiro 3')
  })

  it('parte do número do original quando ele já termina em número', () => {
    expect(nextCloneName('Garimpeiro 2', keys('garimpeiro', 'garimpeiro 2'))).toBe('Garimpeiro 3')
    expect(nextCloneName('Garimpeiro 9', keys('garimpeiro 10'))).toBe('Garimpeiro 11')
  })

  it('não diferencia maiúsculas nem acentos ao conferir os nomes usados', () => {
    expect(nextCloneName('Garimpéiro', keys('GARIMPEIRO 2'))).toBe('Garimpéiro 3')
  })

  it('F5: sufixo acima de Number.MAX_SAFE_INTEGER incrementa exato (sem timestamp)', () => {
    expect(nextCloneName('Relatório 9007199254740992', keys('relatorio 9007199254740992'))).toBe('Relatório 9007199254740993')
    expect(nextCloneName('X 99999999999999999999', keys('x 100000000000000000000'))).toBe('X 100000000000000000001')
  })

  it('F6: sufixo que não cabe junto da base não apaga a base (o nome inteiro vira a base, a partir de 2)', () => {
    const original = `X ${'9'.repeat(78)}`
    expect(original).toHaveLength(80)
    const name = nextCloneName(original, keys(original))
    expect(name).toHaveLength(80)
    expect(name.startsWith('X 9')).toBe(true)
    expect(name.endsWith(' 2')).toBe(true)
    // Clonar a sugestão de novo continua reconhecendo base + sufixo.
    expect(nextCloneName(name, keys(original, name))).toBe(`${name.slice(0, -2)} 3`)
  })

  it('corta a base para o nome caber em 80 caracteres', () => {
    const long = 'A'.repeat(80)
    const name = nextCloneName(long, new Set())
    expect(name).toHaveLength(80)
    expect(name.endsWith(' 2')).toBe(true)
  })
})

describe('cloneTriggers', () => {
  const triggers: RoutineTrigger[] = [
    { id: 'a', enabled: true, kind: 'interval', every: 15, unit: 'minutes', from: '08:00', to: '20:00' },
    { id: 'b', enabled: true, kind: 'daily', time: '07:00' },
    { id: 'c', enabled: true, kind: 'weekly', days: [1, 5], time: '09:30' },
    { id: 'd', enabled: true, kind: 'once', at: '2026-12-31T10:00' },
    { id: 'e', enabled: true, kind: 'webhook' },
  ]

  it('desliga os agendados, mantém o webhook e preserva janela, horário e dias', () => {
    const cloned = cloneTriggers(triggers, { disableScheduled: true })
    expect(cloned.map((trigger) => trigger.enabled)).toEqual([false, false, false, false, true])
    expect(cloned[0]).toEqual({ ...triggers[0], enabled: false })
    expect(cloned[2]).toEqual({ ...triggers[2], enabled: false })
  })

  it('sem desligar, copia igual (sem compartilhar objetos)', () => {
    const cloned = cloneTriggers(triggers, { disableScheduled: false })
    expect(cloned).toEqual(triggers)
    expect(cloned[0]).not.toBe(triggers[0])
  })
})

describe('routineCloneInputSchema', () => {
  it('com os nomes usados, recusa o repetido (acento e maiúsculas)', () => {
    const result = routineCloneInputSchema(keys('garimpeiro 2')).safeParse({ name: 'Garimpéiro 2' })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toBe(ROUTINE_NAME_TAKEN_MESSAGE)
  })

  it('sem os nomes (API), aceita e apara; nome curto é recusado', () => {
    expect(routineCloneInputSchema().parse({ name: '  Garimpeiro 2 ' })).toEqual({ name: 'Garimpeiro 2' })
    expect(routineCloneInputSchema().safeParse({ name: 'A' }).success).toBe(false)
  })
})

describe('F1: Executar agora no clone pausado', () => {
  const ready = { provisioning: { status: 'ok' as const }, engine: 'opex', opex: { provider: 'anthropic' } }
  it('o clone recém-criado pausado executa; pausado comum continua pedindo para retomar', () => {
    expect(isCloneManualHold({ status: 'paused', clonedFrom: { manualWhilePaused: true } })).toBe(true)
    expect(runDisabledReason({ ...ready, status: 'paused', clonedFrom: { manualWhilePaused: true } })).toBeNull()
    expect(runDisabledReason({ ...ready, status: 'paused', clonedFrom: { manualWhilePaused: false } })).toBe('Retome o agente para executar')
    expect(runDisabledReason({ ...ready, status: 'paused', clonedFrom: null })).toBe('Retome o agente para executar')
    expect(runDisabledReason({ ...ready, status: 'archived', clonedFrom: { manualWhilePaused: true } })).toBe('Retome o agente para executar')
  })
  it('sem provisionamento, o clone continua desativado', () => {
    expect(runDisabledReason({ ...ready, provisioning: { status: 'running' }, status: 'paused', clonedFrom: { manualWhilePaused: true } })).not.toBeNull()
  })
})

it('missingCloneSecrets devolve os nomes esperados que faltam', () => {
  expect(missingCloneSecrets(['A', 'B', 'C'], ['B'])).toEqual(['A', 'C'])
})
