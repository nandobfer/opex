import { describe, expect, it } from 'vitest'
import { isOpenableUrl, parseBridgeMessage, parseBridgePayload, shouldReportMuralError } from '@/features/routine-agents/murals/bridge'
import { isMuralTab, muralIdOfTab, muralTabLabel, muralTabValue } from '@/features/routine-agents/murals/tabs'

/** Ponte do mural (OPE-255): só o iframe certo, com o token do carregamento e mensagens válidas. */

const frame = { name: 'iframe' }
const other = { name: 'outro' }
const ok = { type: 'update', token: 't1', requestId: '1', ops: [{ op: 'add', path: '/x', value: 1 }] }

describe('parseBridgeMessage', () => {
  it('aceita a mensagem do contentWindow do iframe, com origin opaca e o token certo', () => {
    expect(parseBridgeMessage({ source: frame, origin: 'null', data: ok }, { frameWindow: frame, token: 't1' })).toMatchObject({ type: 'update', requestId: '1' })
  })

  it('recusa outra janela, outra origem, token errado ou ausente e mensagem fora do contrato', () => {
    const expected = { frameWindow: frame, token: 't1' }
    expect(parseBridgeMessage({ source: other, origin: 'null', data: ok }, expected)).toBeNull()
    expect(parseBridgeMessage({ source: frame, origin: 'https://opex.test', data: ok }, expected)).toBeNull()
    expect(parseBridgeMessage({ source: frame, origin: 'null', data: { ...ok, token: 't0' } }, expected)).toBeNull()
    expect(parseBridgeMessage({ source: frame, origin: 'null', data: ok }, { frameWindow: frame, token: null })).toBeNull()
    expect(parseBridgeMessage({ source: frame, origin: 'null', data: ok }, { frameWindow: null, token: 't1' })).toBeNull()
    expect(parseBridgeMessage({ source: frame, origin: 'null', data: { ...ok, ops: [{ op: 'apagar-tudo', path: '/' }] } }, expected)).toBeNull()
    expect(parseBridgeMessage({ source: frame, origin: 'null', data: { ...ok, ops: [] } }, expected)).toBeNull()
    expect(parseBridgeMessage({ source: frame, origin: 'null', data: { type: 'fetch', token: 't1', url: '/api/x' } }, expected)).toBeNull()
    expect(parseBridgeMessage({ source: frame, origin: 'null', data: 'texto' }, expected)).toBeNull()
  })

  it('update autenticado com operações fora do contrato vira erro respondido pelo requestId; sem token válido, nada', () => {
    expect(parseBridgePayload({ ...ok, ops: [] }, 't1')).toEqual({ invalidUpdate: { requestId: '1', error: expect.stringContaining('Operações inválidas') } })
    expect(parseBridgePayload({ ...ok, ops: [{ op: 'add', path: 'x'.repeat(2_000), value: 1 }] }, 't1')).toMatchObject({ invalidUpdate: { requestId: '1' } })
    expect(parseBridgePayload({ ...ok, token: 't0', ops: [] }, 't1')).toBeNull()
    expect(parseBridgePayload({ ...ok, ops: [] }, null)).toBeNull()
    expect(parseBridgePayload(ok, 't1')).toMatchObject({ message: { type: 'update', requestId: '1' } })
  })

  it('só abre links http(s)', () => {
    expect(isOpenableUrl('https://linkedin.com/x')).toBe(true)
    expect(isOpenableUrl('javascript:alert(1)')).toBe(false)
    expect(isOpenableUrl('/api/routine-agents')).toBe(false)
  })
})

describe('shouldReportMuralError (regra de relato só na tela do recurso)', () => {
  const muralId = 'f'.repeat(24)
  const agentId = 'a'.repeat(24)

  it('relata na página deste agente com a aba deste mural aberta', () => {
    expect(shouldReportMuralError({ pathname: `/agentes-rotineiros/${agentId}`, agentId, activeTab: muralTabValue(muralId), muralId })).toBe(true)
  })

  it('não relata em outra rota, outra aba ou com outro mural aberto', () => {
    expect(shouldReportMuralError({ pathname: '/tarefas', agentId, activeTab: muralTabValue(muralId), muralId })).toBe(false)
    expect(shouldReportMuralError({ pathname: `/agentes-rotineiros/${agentId}/execucoes/x`, agentId, activeTab: muralTabValue(muralId), muralId })).toBe(false)
    expect(shouldReportMuralError({ pathname: `/agentes-rotineiros/${agentId}`, agentId, activeTab: 'execucoes', muralId })).toBe(false)
    expect(shouldReportMuralError({ pathname: `/agentes-rotineiros/${agentId}`, agentId, activeTab: muralTabValue('e'.repeat(24)), muralId })).toBe(false)
    expect(shouldReportMuralError({ pathname: null, agentId, activeTab: muralTabValue(muralId), muralId })).toBe(false)
  })
})

describe('abas dos murais', () => {
  it('valor, id e rótulo cortado com o nome inteiro na dica', () => {
    const id = 'c'.repeat(24)
    expect(muralTabValue(id)).toBe(`mural-${id}`)
    expect(isMuralTab(`mural-${id}`)).toBe(true)
    expect(isMuralTab('mural-123')).toBe(false)
    expect(muralIdOfTab(`mural-${id}`)).toBe(id)
    expect(muralTabLabel('Candidaturas')).toEqual({ label: 'Candidaturas' })
    const long = muralTabLabel('Quadro das candidaturas enviadas pelos Candidatadores')
    expect(long.label.length).toBeLessThanOrEqual(32)
    expect(long.label.endsWith('…')).toBe(true)
    expect(long.title).toBe('Quadro das candidaturas enviadas pelos Candidatadores')
  })
})
