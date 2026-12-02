import { describe, expect, it } from 'vitest'
import { buildCalibrationReport, hunkHasFinding, suggestThreshold, thresholdRow } from '@/features/sentinel-agent/calibration'
import { summarizeSentinel } from '@/features/sentinel-agent/metrics'

/** Calibração do limiar (backtest) e o resumo da Visão geral do Agente Sentinela (OPE-232). */

const plans = [
  { revised: true, items: [{ score: 80, forced: false }] },
  { revised: true, items: [{ score: 60, forced: false }] },
  { revised: false, items: [{ score: 55, forced: false }] },
  { revised: false, items: [{ score: 10, forced: true }] },
]

describe('métricas por limiar', () => {
  it('cobertura (revisados com decisão) e ruído (aprovados com decisão); obrigatório conta sempre', () => {
    expect(thresholdRow(70, plans, [])).toMatchObject({ planRecall: 0.5, planNoise: 0.5, decisionsPerPlan: 0.5, deviationRecall: null })
    expect(thresholdRow(50, plans, [])).toMatchObject({ planRecall: 1, planNoise: 1 })
  })
  it('limiar sugerido maximiza cobertura − ruído (empate: o maior limiar)', () => {
    const hunks = [{ score: 90, finding: true }, { score: 40, finding: false }, { score: 65, finding: false }]
    const report = buildCalibrationReport({ plans, planFailures: 0, hunks, mesas: 1, hunkFailures: 0 })
    expect(report.suggestedThreshold).toBe(80)
    expect(report.reason).toContain('80%')
    expect(report.deviations).toMatchObject({ hunks: 3, withFindings: 1 })
  })
  it('sem base suficiente não sugere', () => expect(suggestThreshold([thresholdRow(70, [], [])]).threshold).toBeNull())
  it('trecho coincide com achado pelo arquivo e pela linha (folga de 3)', () => {
    const hunk = { file: 'src/a.ts', newStart: 10, newLines: 5 }
    expect(hunkHasFinding(hunk, [{ file: 'src/a.ts', line: 17 }])).toBe(true)
    expect(hunkHasFinding(hunk, [{ file: 'src/a.ts', line: 40 }])).toBe(false)
    expect(hunkHasFinding(hunk, [{ file: 'src/b.ts', line: 10 }])).toBe(false)
  })
})

describe('Visão geral', () => {
  it('decisões por plano, % de planos com decisão, aprovações automáticas, desvios e falhas', () => {
    const decision = { id: 'd1', question: 'Qual?', kind: 'single', options: [{ id: 'o1', label: 'A', description: null }], recommendedIds: ['o1'], answer: { optionIds: ['o1'], otherText: null, freeText: null, source: 'recommended', answeredAt: null }, status: 'answered', reusedFrom: null, context: null } as never
    const decided = { decision } as never
    const summary = summarizeSentinel(
      [
        { at: 1, ok: true, autoApproved: false, items: [decided, decided] },
        { at: 2, ok: true, autoApproved: true, items: [] },
        { at: 3, ok: false, autoApproved: false, items: [] },
      ],
      [{ at: 4, ok: true, blocked: true, hunks: [{ cls: 'deviation', answer: { answer: 'keep' } } as never] }],
    )
    expect(summary).toMatchObject({ triages: 3, reviews: 1, failures: 1, decisionsPerPlan: 1, plansWithDecisions: 50, autoApproved: 1, deviationsFound: 1, deviationsKept: 100, reviewsBlocked: 100 })
  })
})
