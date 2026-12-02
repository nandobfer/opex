import { describe, expect, it } from 'vitest'
import { INTEGRATION_UNTESTED_MESSAGE } from '@nandobfer/integracoes'
import { healthOf, isIntegrationTestable } from '@nandobfer/integracoes/modules/server/service'
import { INTEGRATIONS } from '@/features/integrations/registry/definitions'
import '@/lib/integrations/runtime'

/**
 * Lib ≥ 0.19.0 (OPE-240): integração sem teste de conexão aparece como "Sem teste de conexão" (`untested`) e
 * ignora o status gravado. No Opex toda integração configurável tem tester, então nenhuma cai nesse estado.
 */
describe('integrações testáveis do Opex', () => {
  it.each(INTEGRATIONS.map((def) => [def.id, def] as const))('%s tem teste de conexão registrado', (_id, def) => {
    expect(isIntegrationTestable(def)).toBe(true)
  })

  it('o status gravado vale para quem tem tester; sem tester, o estado é o neutro untested', () => {
    const stored = { integrationId: 'smtp', status: 'error', message: 'falhou', checkedAt: new Date() }
    const smtp = INTEGRATIONS.find((def) => def.id === 'smtp')!
    expect(healthOf(smtp, stored as never).status).toBe('error')
    expect(healthOf({ id: 'sem_adaptador' }, stored as never)).toEqual({ status: 'untested', message: INTEGRATION_UNTESTED_MESSAGE })
  })
})
