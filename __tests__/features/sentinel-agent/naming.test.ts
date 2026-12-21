import { describe, expect, it } from 'vitest'
import { agentDef } from '@/features/agent-metrics/catalog'
import { AGENT_CONSUMPTION_ORIGINS } from '@/features/agent-metrics/consumption-origins'
import { SENTINEL_AI_TAB, SENTINEL_AUDIT_ENTITY, SENTINEL_CALIBRATION_CONSUMPTION_ORIGIN, SENTINEL_CONSUMPTION_ORIGIN, SENTINEL_EXECUTION_CONSUMPTION_ORIGINS, SENTINEL_EXECUTION_DECISION_FEATURES, SENTINEL_FEATURE, SENTINEL_PAGE_PATH, SENTINEL_SCORE_DECISION_FEATURE } from '@/features/sentinel-agent/constants'
import { ROUTINE_CONSUMPTION_ORIGIN } from '@/features/routine-agents/constants'
import { OPEX_CONSUMPTION_ORIGIN_LABELS } from '@/features/integrations/registry/origin-labels'

/**
 * Colisão de nome (OPE-232): já existe um agente ROTINEIRO "Sentinela" (slug `sentinela`, página
 * `/agentes-rotineiros/<id>`, identidade `opex/rotineiro-sentinela`, origem `routine-agent`). O Agente Sentinela
 * não pode reaproveitar nenhum desses identificadores.
 */
describe('Agente Sentinela × agente rotineiro "Sentinela"', () => {
  const ids = [SENTINEL_FEATURE, SENTINEL_AI_TAB, SENTINEL_PAGE_PATH, SENTINEL_AUDIT_ENTITY, SENTINEL_CONSUMPTION_ORIGIN, SENTINEL_CALIBRATION_CONSUMPTION_ORIGIN, SENTINEL_SCORE_DECISION_FEATURE, ...Object.values(SENTINEL_EXECUTION_CONSUMPTION_ORIGINS), ...Object.values(SENTINEL_EXECUTION_DECISION_FEATURES)]

  it('nenhum identificador coincide com os do rotineiro', () => {
    for (const id of ids) {
      expect(id).not.toBe(ROUTINE_CONSUMPTION_ORIGIN)
      expect(id).not.toContain('rotineiro-sentinela')
      expect(id).not.toContain('/agentes-rotineiros')
      expect(id).not.toBe('agentes/rotineiros/sentinela')
    }
  })

  it('o catálogo aponta para a página e a aba próprias, sem memórias', () => {
    const def = agentDef('sentinela')
    expect(def).toMatchObject({ title: 'Agente Sentinela', navLabel: 'Sentinela', href: '/agente-sentinela', settingsTab: 'agente-sentinela', hasMemories: false, hasHistory: false })
  })

  it('consumo com origem própria por execução (OPE-248, D4) e rótulos "Agente Sentinela"', () => {
    expect(AGENT_CONSUMPTION_ORIGINS.sentinela).toEqual([SENTINEL_CONSUMPTION_ORIGIN, 'sentinel-agent-triage', 'sentinel-agent-review', SENTINEL_CALIBRATION_CONSUMPTION_ORIGIN])
    expect(AGENT_CONSUMPTION_ORIGINS.rotineiros).not.toContain(SENTINEL_CONSUMPTION_ORIGIN)
    expect(OPEX_CONSUMPTION_ORIGIN_LABELS[SENTINEL_CONSUMPTION_ORIGIN]).toBe('Agente Sentinela (antes da separação)')
    expect(OPEX_CONSUMPTION_ORIGIN_LABELS['sentinel-agent-triage']).toBe('Agente Sentinela (triagem do plano)')
    expect(OPEX_CONSUMPTION_ORIGIN_LABELS['sentinel-agent-review']).toBe('Agente Sentinela (conferência de desvios)')
    expect(OPEX_CONSUMPTION_ORIGIN_LABELS['sentinel-agent-triage-score']).toBe('Agente Sentinela (nota da triagem)')
    expect(OPEX_CONSUMPTION_ORIGIN_LABELS['sentinel-agent-review-score']).toBe('Agente Sentinela (nota da conferência)')
  })
})
