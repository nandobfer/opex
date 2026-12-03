import { describe, expect, it } from 'vitest'
import { currentPlanVersion, decisionsInteractive, deviationsInteractive, sentinelCanRetriage, sentinelImplementBlockReason } from '@/features/sentinel-agent/workbench-gate'
import type { WorkbenchSentinelDto } from '@/features/sentinel-agent/types'

/**
 * Regra única de interatividade dos cards (D2) e versão vigente do plano (revisão da prévia, 01/12/2026): na
 * OPE-234 o plano foi gravado duas vezes como "v1" e comparar com a QUANTIDADE de planos deixou os cards da Saída
 * da IA e do plano só para leitura e desligou a trava do Implementar (D7).
 */

const duplicated = [{ version: 1 }, { version: 1 }]
const waiting = { stage: 'plan_review', runState: 'idle', slotQueue: null, plans: duplicated } as const
const triage = { id: 't1', planVersion: 1, outcome: 'review' }

describe('versão vigente e interatividade dos cards', () => {
  it('versão vigente = numeração do último plano, não a quantidade', () => {
    expect(currentPlanVersion(duplicated)).toBe(1)
    expect(currentPlanVersion([{ version: 1 }, { version: 2 }])).toBe(2)
    expect(currentPlanVersion([])).toBe(0)
  })

  it('plano duplicado: a triagem da v1 continua interativa em "Plano pronto"', () => {
    expect(decisionsInteractive(waiting as never, triage, 't1')).toBe(true)
  })

  it('não interativa: executando, na fila, triagem antiga, aplicada ou de outra versão', () => {
    expect(decisionsInteractive({ ...waiting, runState: 'running' } as never, triage, 't1')).toBe(false)
    expect(decisionsInteractive({ ...waiting, slotQueue: { position: 1 } } as never, triage, 't1')).toBe(false)
    expect(decisionsInteractive(waiting as never, triage, 't2')).toBe(false)
    expect(decisionsInteractive(waiting as never, { ...triage, outcome: 'applied' }, 't1')).toBe(false)
    expect(decisionsInteractive({ ...waiting, plans: [{ version: 1 }, { version: 2 }] } as never, triage, 't1')).toBe(false)
  })

  it('desvios: só a conferência mais recente, bloqueada, com a mesa em "Desvios para decidir"', () => {
    const review = { id: 'r1', outcome: 'blocked' }
    expect(deviationsInteractive({ stage: 'sentinel_blocked', runState: 'idle', slotQueue: null } as never, review, 'r1')).toBe(true)
    expect(deviationsInteractive({ stage: 'sentinel_blocked', runState: 'idle', slotQueue: null } as never, review, 'r2')).toBe(false)
    expect(deviationsInteractive({ stage: 'preview', runState: 'idle', slotQueue: null } as never, review, 'r1')).toBe(false)
  })

  it('D7 com plano duplicado: a trava do Implementar vale para a v1', () => {
    const summary: WorkbenchSentinelDto = { applies: true, executions: { triage: true, review: true }, triage: { id: 't1', planVersion: 1, state: 'done', outcome: 'review', total: 1, pending: 1, differs: 0 }, review: null }
    expect(sentinelImplementBlockReason(summary, currentPlanVersion(duplicated))).toBeTruthy()
    // Com a quantidade (2), a trava sumia: regressão do bug.
    expect(sentinelImplementBlockReason(summary, duplicated.length)).toBeNull()
  })
})

describe('OPE-248: "Tentar a triagem novamente" olha a execução da triagem', () => {
  const failed = (executions: { triage: boolean; review: boolean }): WorkbenchSentinelDto => ({ applies: executions.triage || executions.review, executions, triage: { id: 't1', planVersion: 2, state: 'failed', outcome: 'failed', total: 0, pending: 0, differs: 0 }, review: null })
  it('com a triagem ativa, a triagem falha da versão vigente pode ser refeita', () => expect(sentinelCanRetriage(failed({ triage: true, review: false }), 2)).toBe(true))
  it('com só a conferência ativa, não', () => expect(sentinelCanRetriage(failed({ triage: false, review: true }), 2)).toBe(false))
  it('com a triagem desligada, a trava do Implementar continua valendo para a triagem já gravada (D7)', () => {
    const summary: WorkbenchSentinelDto = { applies: false, executions: { triage: false, review: false }, triage: { id: 't1', planVersion: 1, state: 'done', outcome: 'review', total: 1, pending: 1, differs: 0 }, review: null }
    expect(sentinelImplementBlockReason(summary, 1)).not.toBeNull()
  })
})
