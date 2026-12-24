import { describe, expect, it } from 'vitest'
import { classifyLostRun, isAliveElsewhere, isRunFresh, isStoppedByUser, restartDelayMs, RUN_HEARTBEAT_FRESH_MS } from '@/features/agentic/restart-recovery'

/** Regras puras da retomada automática depois de um reinício do Opex (OPE-281). */

const NOW = new Date('2026-12-24T12:00:00Z').getTime()
const ago = (ms: number) => new Date(NOW - ms)
const self = { id: 'novo', preview: false }
const previewSelf = { id: 'previa', preview: true }
const lost = (patch: Record<string, unknown> = {}) => ({ runOwner: { id: 'antigo', preview: false }, heartbeatAt: ago(5_000), turnStartedAt: ago(600_000), ...patch })

describe('classifyLostRun', () => {
  it('turno de outro processo de produção caiu com o reinício, mesmo com batimento recente', () => {
    expect(classifyLostRun(lost(), self, NOW)).toBe('restart')
  })

  it('turno sem dono gravado (mesa aberta antes desta versão) também conta como reinício', () => {
    expect(classifyLostRun(lost({ runOwner: null }), self, NOW)).toBe('restart')
  })

  it.each([
    ['turno do próprio processo', { runOwner: { id: 'novo', preview: false } }],
    ['mesa em exclusão', { deletionRequestedAt: ago(1_000) }],
    ['mesa aguardando vaga', { pendingTurn: { stage: 'planning' } }],
    ['mesa parada pelo usuário', { stopRequestedAt: ago(1_000) }],
  ])('%s não é retomada', (_name, patch) => {
    expect(classifyLostRun(lost(patch), self, NOW)).toBe('lost')
  })

  it('turno de uma prévia com batimento recente segue vivo; sem batimento, caiu', () => {
    const run = lost({ runOwner: { id: 'previa', preview: true } })
    expect(classifyLostRun(run, self, NOW)).toBe('alive')
    expect(classifyLostRun({ ...run, heartbeatAt: ago(RUN_HEARTBEAT_FRESH_MS) }, self, NOW)).toBe('restart')
  })

  it('a prévia nunca marca um turno alheio: vivo com batimento recente, só leitura sem ele', () => {
    expect(classifyLostRun(lost(), previewSelf, NOW)).toBe('alive')
    expect(classifyLostRun(lost({ heartbeatAt: ago(RUN_HEARTBEAT_FRESH_MS) }), previewSelf, NOW)).toBe('foreign')
  })
})

describe('batimento e Parar', () => {
  it('um batimento antigo não derruba um turno recém-iniciado', () => {
    expect(isRunFresh({ heartbeatAt: ago(600_000), turnStartedAt: ago(1_000) }, NOW)).toBe(true)
    expect(isRunFresh({ heartbeatAt: null, turnStartedAt: null }, NOW)).toBe(false)
  })

  it('o próprio turno nunca está "em outro processo"', () => {
    expect(isAliveElsewhere(lost({ runOwner: { id: 'previa', preview: true } }), previewSelf, NOW)).toBe(false)
  })

  it('reconectar à mão depois do Parar desfaz o pedido; antes dele, ou sem sucesso, não', () => {
    const stopRequestedAt = ago(10_000)
    expect(isStoppedByUser({ stopRequestedAt })).toBe(true)
    expect(isStoppedByUser({ stopRequestedAt, reconnect: { outcome: 'attached', at: ago(5_000) } })).toBe(false)
    expect(isStoppedByUser({ stopRequestedAt, reconnect: { outcome: 'attached', at: ago(20_000) } })).toBe(true)
    expect(isStoppedByUser({ stopRequestedAt, reconnect: { outcome: 'nothing', at: ago(5_000) } })).toBe(true)
  })
})

it('a espera entre tentativas cresce até 60 s', () => {
  expect([1, 2, 3, 4, 5, 9].map(restartDelayMs)).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000])
})
