import { describe, expect, it } from 'vitest'
import { brasiliaToUtc, buildTriggerStates, describeTrigger, dueFire, nextFireAt, parseBrasiliaLocal } from '@/features/routine-agents/recurrence'
import { checkRunLimits, liveWaitBudgetMs, TOKEN_LIMIT_MESSAGE, ACTIVE_LIMIT_MESSAGE, WAITING_LIMIT_MESSAGE } from '@/features/routine-agents/limits'
import { fifoOrder, freeSlots } from '@/features/routine-agents/slots'
import { slugifyRoutineName, uniqueRoutineSlug, routineNameKey } from '@/features/routine-agents/slug'
import { canCancelRun, occupiesSlot } from '@/features/routine-agents/status'
import { EMPTY_ROUTINE_LIMITS, DEFAULT_ROUTINE_AGENT_INPUT, routineAgentInputSchema, routineEntryInputSchema, routineTriggerSchema, type RoutineTrigger } from '@/features/routine-agents/schemas'

/** Regras puras dos agentes rotineiros (OPE-130): recorrência em Brasília, limites, vagas, slug e contrato. */

const at = (iso: string) => new Date(iso)

describe('recorrência dos gatilhos (horário de Brasília)', () => {
  it('diário às 08:00 de Brasília cai às 11:00 UTC; depois do horário vai para o dia seguinte', () => {
    const daily: RoutineTrigger = { id: 'd', enabled: true, kind: 'daily', time: '08:00' }
    expect(nextFireAt(daily, at('2026-11-05T10:00:00Z'))?.toISOString()).toBe('2026-11-05T11:00:00.000Z')
    expect(nextFireAt(daily, at('2026-11-05T11:00:00Z'))?.toISOString()).toBe('2026-11-06T11:00:00.000Z')
  })

  it('dias da semana pulam os dias não escolhidos (5/11/2026 é quinta)', () => {
    const weekly: RoutineTrigger = { id: 'w', enabled: true, kind: 'weekly', days: [1], time: '09:30' }
    expect(nextFireAt(weekly, at('2026-11-05T12:00:00Z'))?.toISOString()).toBe('2026-11-09T12:30:00.000Z')
  })

  it('a cada N minutos conta do último disparo; único vale uma vez', () => {
    const every: RoutineTrigger = { id: 'i', enabled: true, kind: 'interval', every: 15, unit: 'minutes' }
    expect(nextFireAt(every, at('2026-11-05T10:05:00Z'), at('2026-11-05T10:00:00Z'))?.toISOString()).toBe('2026-11-05T10:15:00.000Z')
    const once: RoutineTrigger = { id: 'o', enabled: true, kind: 'once', at: '2026-11-10T14:00' }
    expect(nextFireAt(once, at('2026-11-05T10:00:00Z'))?.toISOString()).toBe('2026-11-10T17:00:00.000Z')
    expect(nextFireAt(once, at('2026-11-05T10:00:00Z'), at('2026-11-10T17:00:00Z'))).toBeNull()
    expect(parseBrasiliaLocal('nada')).toBeNull()
  })

  it('várias janelas perdidas geram UM disparo, com o atraso, e o próximo a partir de agora', () => {
    const every: RoutineTrigger = { id: 'i', enabled: true, kind: 'interval', every: 1, unit: 'hours' }
    const fire = dueFire(every, at('2026-11-05T05:00:00Z'), at('2026-11-05T10:00:00Z'))
    expect(fire?.delayMs).toBe(5 * 3_600_000)
    expect(fire?.nextAt?.toISOString()).toBe('2026-11-05T11:00:00.000Z')
    expect(dueFire(every, at('2026-11-05T11:00:00Z'), at('2026-11-05T10:00:00Z'))).toBeNull()
    expect(dueFire({ ...every, enabled: false }, at('2026-11-05T05:00:00Z'), at('2026-11-05T10:00:00Z'))).toBeNull()
  })

  it('salvar mantém o horário do gatilho igual e recalcula o alterado', () => {
    const daily: RoutineTrigger = { id: 'd', enabled: true, kind: 'daily', time: '08:00' }
    const previous = [{ trigger: daily, nextAt: at('2026-11-06T11:00:00Z'), lastFiredAt: at('2026-11-05T11:00:00Z') }]
    const same = buildTriggerStates([daily], previous, at('2026-11-05T12:00:00Z'))
    expect(same[0]).toEqual(previous[0])
    const changed = buildTriggerStates([{ ...daily, time: '20:00' }], previous, at('2026-11-05T12:00:00Z'))
    expect(changed[0]!.nextAt?.toISOString()).toBe('2026-11-05T23:00:00.000Z')
    expect(changed[0]!.lastFiredAt).toBeNull()
  })
})

describe('limites da execução', () => {
  it('critério aprovado (OPE-130, limite por tokens): o teto de tokens vira Erro "Limite de tokens atingido"', () => {
    const limits = { ...EMPTY_ROUTINE_LIMITS, maxTokens: 1_000 }
    expect(checkRunLimits({ activeMs: 0, waitingMs: 0, tokens: 999 }, limits, 'active')).toEqual({ kind: 'ok' })
    expect(checkRunLimits({ activeMs: 0, waitingMs: 0, tokens: 1_000 }, limits, 'active')).toEqual({ kind: 'error', code: 'TOKENS', message: TOKEN_LIMIT_MESSAGE })
  })

  it('critério aprovado (OPE-130, D3): o tempo ativo conta Executando + Esperando; a espera parada expira', () => {
    const limits = { ...EMPTY_ROUTINE_LIMITS, maxActiveMinutes: 10, maxWaitingMinutes: 60 }
    expect(checkRunLimits({ activeMs: 10 * 60_000, waitingMs: 0, tokens: 0 }, limits, 'active')).toMatchObject({ kind: 'error', message: ACTIVE_LIMIT_MESSAGE })
    expect(checkRunLimits({ activeMs: 0, waitingMs: 60 * 60_000, tokens: 0 }, limits, 'parked')).toEqual({ kind: 'expired', message: WAITING_LIMIT_MESSAGE })
    expect(checkRunLimits({ activeMs: 99e9, waitingMs: 99e9, tokens: 99e9 }, EMPTY_ROUTINE_LIMITS, 'active')).toEqual({ kind: 'ok' })
  })

  it('espera viva máxima sem valor vale 10 min', () => {
    expect(liveWaitBudgetMs(EMPTY_ROUTINE_LIMITS)).toBe(10 * 60_000)
    expect(liveWaitBudgetMs({ maxLiveWaitMinutes: 3 })).toBe(3 * 60_000)
  })
})

describe('vagas e fila', () => {
  it('só Executando e Esperando ocupam vaga; a fila anda por ordem de chegada', () => {
    expect(occupiesSlot('running')).toBe(true)
    expect(occupiesSlot('waiting')).toBe(true)
    expect(occupiesSlot('hibernating')).toBe(false)
    expect(occupiesSlot('awaiting_confirmation')).toBe(false)
    expect(freeSlots(2, 1, 5)).toBe(1)
    expect(freeSlots(2, 2, 5)).toBe(0)
    expect(freeSlots(null, 9, 3)).toBe(3)
    expect(fifoOrder([{ id: 'b', queuedAt: '2026-11-05T10:01:00Z' }, { id: 'a', queuedAt: '2026-11-05T10:00:00Z' }]).map((row) => row.id)).toEqual(['a', 'b'])
  })

  it('cancelar existe em todos os status não finais', () => {
    expect(canCancelRun('hibernating')).toBe(true)
    expect(canCancelRun('completed')).toBe(false)
  })
})

describe('slug e contrato', () => {
  it('o slug nasce do nome, sem acento; "global" é reservado e a colisão ganha sufixo', () => {
    expect(slugifyRoutineName('Vagas — Empresa Ação!')).toBe('vagas-empresa-acao')
    expect(uniqueRoutineSlug('Global', new Set())).toBe('global-2')
    expect(uniqueRoutineSlug('Vagas', new Set(['vagas']))).toBe('vagas-2')
    expect(routineNameKey('  Vagás  X ')).toBe('vagas x')
  })

  it('o schema exige nome, objetivo e o modelo do motor; entrada vazia é recusada', () => {
    const result = routineAgentInputSchema.safeParse({ ...DEFAULT_ROUTINE_AGENT_INPUT, name: 'A' })
    expect(result.success).toBe(false)
    const paths = result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'))
    expect(paths).toEqual(expect.arrayContaining(['name', 'objective', 'opex.provider', 'opex.model']))
    expect(routineAgentInputSchema.safeParse({ ...DEFAULT_ROUTINE_AGENT_INPUT, name: 'Agente', objective: 'Fazer', engine: 'opencode', opencode: { ...DEFAULT_ROUTINE_AGENT_INPUT.opencode, model: 'anthropic/claude' } }).success).toBe(true)
    expect(routineEntryInputSchema.safeParse({ text: '   ', target: 'agent' }).success).toBe(false)
  })


// OPE-1: gatilho de intervalo com janela (`from`/`to`, HH:mm Brasília; 2026-11-05 é quinta).
const atB = (y: number, mo: number, d: number, h: number, mi: number) => brasiliaToUtc(y, mo - 1, d, h, mi).toISOString()
const W = { id: 'i', enabled: true, kind: 'interval' as const, every: 15, unit: 'minutes' as const, from: '08:00', to: '20:00' }
const b = (y: number, mo: number, d: number, h: number, mi: number) => brasiliaToUtc(y, mo - 1, d, h, mi)

describe('intervalo com janela das/às (OPE-1, horário de Brasília)', () => {
  it('sem janela, comportamento idêntico ao atual; describeTrigger sem sufixo', () => {
    const every: RoutineTrigger = { id: 'i', enabled: true, kind: 'interval', every: 15, unit: 'minutes' }
    expect(nextFireAt(every, at('2026-11-05T10:05:00Z'), at('2026-11-05T10:00:00Z'))?.toISOString()).toBe('2026-11-05T10:15:00.000Z')
    expect(nextFireAt(every, at('2026-11-05T10:00:00Z'), at('2026-11-05T10:00:00Z'))?.toISOString()).toBe('2026-11-05T10:15:00.000Z')
    expect(describeTrigger(every)).toBe('A cada 15 min')
  })

  it('primeiro disparo do dia (antes de das): próximo é `das` hoje; madrugada conta', () => {
    expect(nextFireAt(W, b(2026, 11, 5, 7, 0))?.toISOString()).toBe(atB(2026, 11, 5, 8, 0))
    expect(nextFireAt(W, b(2026, 11, 5, 0, 0))?.toISOString()).toBe(atB(2026, 11, 5, 8, 0))
    expect(nextFireAt(W, b(2026, 11, 5, 7, 59))?.toISOString()).toBe(atB(2026, 11, 5, 8, 0))
  })

  it('exatamente em `das`: `das` é disparo; estritamente depois de `after`', () => {
    expect(nextFireAt(W, b(2026, 11, 5, 7, 59))?.toISOString()).toBe(atB(2026, 11, 5, 8, 0)) // antes
    expect(nextFireAt(W, b(2026, 11, 5, 8, 0))?.toISOString()).toBe(atB(2026, 11, 5, 8, 15)) // em das -> +step
    // agendado exatamente em `das` é disparado (`scheduledAt <= now`)
    const fire = dueFire(W, b(2026, 11, 5, 8, 0), b(2026, 11, 5, 8, 0))
    expect(fire).not.toBeNull()
    expect(fire?.nextAt?.toISOString()).toBe(atB(2026, 11, 5, 8, 15))
    expect(fire?.delayMs).toBe(0)
  })

  it('dentro da janela: próximo na grade ancorada em `das`', () => {
    expect(nextFireAt(W, b(2026, 11, 5, 9, 7))?.toISOString()).toBe(atB(2026, 11, 5, 9, 15))
    expect(nextFireAt(W, b(2026, 11, 5, 9, 15))?.toISOString()).toBe(atB(2026, 11, 5, 9, 30))
    expect(nextFireAt(W, b(2026, 11, 5, 9, 14))?.toISOString()).toBe(atB(2026, 11, 5, 9, 15))
    expect(nextFireAt(W, b(2026, 11, 5, 9, 16))?.toISOString()).toBe(atB(2026, 11, 5, 9, 30))
  })

  it('último disparo antes de `às`; `às` inclusivo quando alinhado; `às` não alinhado fica antes', () => {
    expect(nextFireAt(W, b(2026, 11, 5, 19, 44))?.toISOString()).toBe(atB(2026, 11, 5, 19, 45))
    expect(nextFireAt(W, b(2026, 11, 5, 19, 45))?.toISOString()).toBe(atB(2026, 11, 5, 20, 0)) // `às` alinhado
    expect(nextFireAt(W, b(2026, 11, 5, 19, 59))?.toISOString()).toBe(atB(2026, 11, 5, 20, 0))
    expect(nextFireAt(W, b(2026, 11, 5, 19, 45))?.toISOString()).toBe(atB(2026, 11, 5, 20, 0)) // after=to-step
    // agendado exatamente em `às` é disparado
    const atTo = dueFire(W, b(2026, 11, 5, 20, 0), b(2026, 11, 5, 20, 0))
    expect(atTo).not.toBeNull()
    expect(atTo?.nextAt?.toISOString()).toBe(atB(2026, 11, 6, 8, 0))
    // `às` não alinhado (every=25, 480 % 25 != 0): último disparo < `às`
    const W25 = { ...W, every: 25 }
    expect(nextFireAt(W25, b(2026, 11, 5, 19, 30))?.toISOString()).toBe(atB(2026, 11, 5, 19, 40))
    expect(nextFireAt(W25, b(2026, 11, 5, 19, 40))?.toISOString()).toBe(atB(2026, 11, 6, 8, 0))
    expect(nextFireAt(W25, b(2026, 11, 5, 19, 55))?.toISOString()).toBe(atB(2026, 11, 6, 8, 0))
  })

  it('depois de `às`: vira para o dia seguinte, `das`, sem acumular', () => {
    expect(nextFireAt(W, b(2026, 11, 5, 20, 0))?.toISOString()).toBe(atB(2026, 11, 6, 8, 0))
    expect(nextFireAt(W, b(2026, 11, 5, 20, 1))?.toISOString()).toBe(atB(2026, 11, 6, 8, 0))
    expect(nextFireAt(W, b(2026, 11, 5, 23, 0))?.toISOString()).toBe(atB(2026, 11, 6, 8, 0))
    // disparo perdido continua sendo um só
    const missed = dueFire(W, b(2026, 11, 5, 8, 0), b(2026, 11, 5, 22, 0))
    expect(missed).not.toBeNull()
    expect(missed?.nextAt?.toISOString()).toBe(atB(2026, 11, 6, 8, 0))
  })

  it('virada de dia/semana; grade reinicia em `das`; fim de mês/ano', () => {
    // 2026-11-05 quinta; sexta=06; sábado=07; domingo=08; segunda=09
    expect(nextFireAt(W, b(2026, 11, 5, 20, 0))?.toISOString()).toBe(atB(2026, 11, 6, 8, 0)) // qui->sex
    expect(nextFireAt(W, b(2026, 11, 6, 20, 0))?.toISOString()).toBe(atB(2026, 11, 7, 8, 0)) // sexta `às` -> sábado `das`
    expect(nextFireAt(W, b(2026, 11, 7, 20, 0))?.toISOString()).toBe(atB(2026, 11, 8, 8, 0)) // sábado `às` -> domingo `das`
    expect(nextFireAt(W, b(2026, 11, 7, 21, 0))?.toISOString()).toBe(atB(2026, 11, 8, 8, 0)) // sábado fora -> domingo `das`
    expect(nextFireAt(W, b(2026, 11, 9, 0, 0))?.toISOString()).toBe(atB(2026, 11, 9, 8, 0)) // domingo madrugada -> domingo `das`
    expect(nextFireAt(W, b(2026, 11, 8, 20, 0))?.toISOString()).toBe(atB(2026, 11, 9, 8, 0)) // domingo `às` -> segunda `das`
    // fim de mês: 2026-11-30 segunda; `às` -> dia seguinte `das`
    expect(nextFireAt(W, b(2026, 11, 30, 20, 0))?.toISOString()).toBe(atB(2026, 12, 1, 8, 0))
    // fim de ano: 2026-12-31 quinta; `às` -> 01/01/2027 `das`
    expect(nextFireAt(W, b(2026, 12, 31, 20, 0))?.toISOString()).toBe(atB(2027, 1, 1, 8, 0))
  })

  it('unit hours: grade `from`->`to`, `às` alinhado, reinicia', () => {
    const WH = { id: 'i', enabled: true, kind: 'interval' as const, every: 2, unit: 'hours' as const, from: '08:00', to: '20:00' }
    expect(nextFireAt(WH, b(2026, 11, 5, 7, 0))?.toISOString()).toBe(atB(2026, 11, 5, 8, 0))
    expect(nextFireAt(WH, b(2026, 11, 5, 8, 0))?.toISOString()).toBe(atB(2026, 11, 5, 10, 0))
    expect(nextFireAt(WH, b(2026, 11, 5, 9, 0))?.toISOString()).toBe(atB(2026, 11, 5, 10, 0))
    expect(nextFireAt(WH, b(2026, 11, 5, 19, 0))?.toISOString()).toBe(atB(2026, 11, 5, 20, 0)) // `às` alinhado (12h/2h)
    expect(nextFireAt(WH, b(2026, 11, 5, 20, 0))?.toISOString()).toBe(atB(2026, 11, 6, 8, 0))
  })

  it('dueFire com janela: considera `now`, não `lastFiredAt`; scheduledAt in-window; fora->null; desligado->null; um só', () => {
    // considera `now`, não `lastFiredAt`
    expect(dueFire(W, b(2026, 11, 5, 19, 45), b(2026, 11, 5, 19, 45))?.nextAt?.toISOString()).toBe(atB(2026, 11, 5, 20, 0))
    // scheduledAt dentro da janela
    expect(dueFire(W, b(2026, 11, 5, 9, 15), b(2026, 11, 5, 9, 15))?.nextAt?.toISOString()).toBe(atB(2026, 11, 5, 9, 30))
    // scheduledAt=`às`
    expect(dueFire(W, b(2026, 11, 5, 20, 0), b(2026, 11, 5, 20, 0))?.nextAt?.toISOString()).toBe(atB(2026, 11, 6, 8, 0))
    // scheduledAt fora da janela -> não dispara
    expect(dueFire(W, b(2026, 11, 5, 20, 1), b(2026, 11, 5, 20, 1))).toBeNull()
    expect(dueFire(W, b(2026, 11, 5, 7, 0), b(2026, 11, 5, 7, 0))).toBeNull()
    // scheduledAt no futuro
    expect(dueFire(W, b(2026, 11, 5, 9, 15), b(2026, 11, 5, 9, 0))).toBeNull()
    // desligado
    expect(dueFire({ ...W, enabled: false }, b(2026, 11, 5, 9, 15), b(2026, 11, 5, 9, 15))).toBeNull()
    // várias janelas perdidas -> UM disparo + próximo válido
    const missed = dueFire(W, b(2026, 11, 5, 8, 0), b(2026, 11, 5, 20, 30))
    expect(missed).not.toBeNull()
    expect(missed?.nextAt?.toISOString()).toBe(atB(2026, 11, 6, 8, 0))
    expect(missed?.delayMs).toBe(b(2026, 11, 5, 20, 30).getTime() - b(2026, 11, 5, 8, 0).getTime())
  })

  it('buildTriggerStates com from/to: inalterado mantém nextAt (JSON.stringify), alterado recalcula', () => {
    const now = b(2026, 11, 5, 7, 0)
    const prevNextAt = b(2026, 11, 5, 8, 0)
    const previous = [{ trigger: { ...W }, nextAt: prevNextAt, lastFiredAt: null }]
    // gatilho inalterado (incl. `from`/`to`) -> mantém nextAt e lastFiredAt
    const same = buildTriggerStates([{ ...W }], previous, now)
    expect(same[0]!.nextAt?.toISOString()).toBe(prevNextAt.toISOString())
    expect(same[0]!.lastFiredAt).toBeNull()
    expect(JSON.stringify(same[0]!.trigger)).toBe(JSON.stringify({ ...W }))
    // gatilho novo com janela -> recalcula nextAt in-janela a partir de agora
    const created = buildTriggerStates([{ ...W }], [], now)
    expect(created[0]!.nextAt?.toISOString()).toBe(atB(2026, 11, 5, 8, 0))
    expect(created[0]!.lastFiredAt).toBeNull()
    // gatilho alterado (`every`, `from`, `to`, `unit`) -> novo nextAt, lastFiredAt=null
    for (const patch of [{ every: 30 }, { unit: 'hours' as const }, { from: '09:00' }, { to: '18:00' }, { from: '09:00', to: '18:00' }]) {
      const changed = buildTriggerStates([{ ...W, ...patch }], previous, now)
      expect(changed[0]!.lastFiredAt).toBeNull()
      expect(changed[0]!.nextAt?.toISOString()).toBe(nextFireAt({ ...W, ...patch }, now, null)?.toISOString())
      expect(JSON.stringify(changed[0]!.trigger)).not.toBe(JSON.stringify({ ...W }))
    }
    // gatilho antigo sem `from`/`to` sem janela: inalterado continua casando
    const plain: RoutineTrigger = { id: 'i', enabled: true, kind: 'interval', every: 15, unit: 'minutes' }
    const prevPlain = [{ trigger: { ...plain }, nextAt: prevNextAt, lastFiredAt: null }]
    expect(buildTriggerStates([{ ...plain }], prevPlain, now)[0]!.nextAt?.toISOString()).toBe(prevNextAt.toISOString())
  })

  it('describeTrigger com janela: `A cada 15 min (08:00–20:00)`', () => {
    expect(describeTrigger(W)).toBe('A cada 15 min (08:00–20:00)')
    expect(describeTrigger({ ...W, every: 1, unit: 'hours' })).toBe('A cada 1 hora (08:00–20:00)')
    expect(describeTrigger({ ...W, every: 2, unit: 'hours' })).toBe('A cada 2 horas (08:00–20:00)')
    expect(describeTrigger({ id: 'i', enabled: true, kind: 'interval', every: 15, unit: 'minutes' })).toBe('A cada 15 min')
  })
})

describe('schema do gatilho de intervalo com janela (OPE-1)', () => {
  const base = { id: 't', enabled: true, kind: 'interval' as const, every: 15, unit: 'minutes' as const }
  it('intervalo sem janela válido; gatilho antigo sem from/to válido', () => {
    expect(routineTriggerSchema.safeParse({ ...base }).success).toBe(true)
    expect(routineTriggerSchema.safeParse({ ...base, kind: 'daily', time: '08:00' }).success).toBe(true)
  })
  it('intervalo com ambas as pontas válido', () => {
    expect(routineTriggerSchema.safeParse({ ...base, from: '08:00', to: '20:00' }).success).toBe(true)
  })
  it('recusa só uma das pontas preenchida', () => {
    const onlyFrom = routineTriggerSchema.safeParse({ ...base, from: '08:00' })
    expect(onlyFrom.success).toBe(false)
    expect(onlyFrom.success ? [] : onlyFrom.error.issues.map((i) => i.path.join('.'))).toEqual(expect.arrayContaining(['to']))
    expect(onlyFrom.success ? '' : onlyFrom.error.issues.map((i) => i.message).join(' ')).toMatch(/juntos|ambos|vazio/i)
    const onlyTo = routineTriggerSchema.safeParse({ ...base, to: '20:00' })
    expect(onlyTo.success).toBe(false)
    expect(onlyTo.success ? [] : onlyTo.error.issues.map((i) => i.path.join('.'))).toEqual(expect.arrayContaining(['from']))
  })
  it("recusa `às` menor ou igual a `das` e janela que cruza a meia-noite", () => {
    expect(routineTriggerSchema.safeParse({ ...base, from: '08:00', to: '08:00' }).success).toBe(false)
    expect(routineTriggerSchema.safeParse({ ...base, from: '20:00', to: '08:00' }).success).toBe(false)
    expect(routineTriggerSchema.safeParse({ ...base, from: '08:00', to: '07:59' }).success).toBe(false)
    expect(routineTriggerSchema.safeParse({ ...base, from: '22:00', to: '02:00' }).success).toBe(false) // não cruza meia-noite
    expect(routineTriggerSchema.safeParse({ ...base, from: '08:00', to: '08:01' }).success).toBe(true)
    const r = routineTriggerSchema.safeParse({ ...base, from: '08:00', to: '08:00' })
    expect(r.success ? '' : r.error.issues.map((i) => i.message).join(' ')).toMatch(/maior|meia-noite/i)
  })
  it('recusa HH:mm inválido', () => {
    for (const bad of ['8:00', '24:00', '08:60', '', 'nope', '08:0']) {
      expect(routineTriggerSchema.safeParse({ ...base, from: bad, to: '20:00' }).success).toBe(false)
      expect(routineTriggerSchema.safeParse({ ...base, from: '08:00', to: bad }).success).toBe(false)
    }
  })
  it('teto de 20 gatilhos por agente inalterado; único gatilho com janela não consome extra', () => {
    const triggers = Array.from({ length: 20 }, (_, i) => ({ id: `t${i}`, enabled: true, kind: 'interval' as const, every: 15, unit: 'minutes' as const, from: '08:00', to: '20:00' }))
    const ok = routineAgentInputSchema.safeParse({ ...DEFAULT_ROUTINE_AGENT_INPUT, name: 'Agente', objective: 'Fazer', engine: 'opencode', opencode: { ...DEFAULT_ROUTINE_AGENT_INPUT.opencode, model: 'a/b' }, triggers })
    expect(ok.success).toBe(true)
    const tooMany = routineAgentInputSchema.safeParse({ ...DEFAULT_ROUTINE_AGENT_INPUT, name: 'Agente', objective: 'Fazer', engine: 'opencode', opencode: { ...DEFAULT_ROUTINE_AGENT_INPUT.opencode, model: 'a/b' }, triggers: [...triggers, { id: 't20', enabled: true, kind: 'webhook' }] })
    expect(tooMany.success).toBe(false)
    const single = routineAgentInputSchema.safeParse({ ...DEFAULT_ROUTINE_AGENT_INPUT, name: 'Agente', objective: 'Fazer', engine: 'opencode', opencode: { ...DEFAULT_ROUTINE_AGENT_INPUT.opencode, model: 'a/b' }, triggers: [{ id: 't1', enabled: true, kind: 'interval', every: 15, unit: 'minutes', from: '08:00', to: '20:00' }] })
    expect(single.success).toBe(true)
  })
})

})
