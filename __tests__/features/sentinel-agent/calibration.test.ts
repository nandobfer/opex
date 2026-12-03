import { describe, expect, it } from 'vitest'
import { buildCalibrationReport, calibrationRows, hunkHasFinding, hunkStops, normalizeCalibrationReport, suggestThreshold, thresholdRow } from '@/features/sentinel-agent/calibration'
import { effectiveModels, runInfoLabel, summarizeSentinel, usedModelLabel } from '@/features/sentinel-agent/metrics'
import type { CalibrationReport } from '@/features/sentinel-agent/types'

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
  it('OPE-248: um limiar sugerido por execução — a triagem pelos planos, a conferência pelos trechos', () => {
    const hunks = [{ score: 90, finding: true }, { score: 75, finding: true }, { score: 40, finding: false }, { score: 70, finding: false }]
    const report = buildCalibrationReport({ plans, planFailures: 0, hunks, mesas: 1, hunkFailures: 0 })
    expect(report.suggested.triage.threshold).toBe(60)
    expect(report.suggested.triage.reason).not.toContain('trechos')
    expect(report.suggested.review.threshold).toBe(75)
    expect(report.suggested.review.reason).toContain('trechos')
    // Sem trechos na amostra, a conferência fica sem sugestão e a triagem continua sugerida.
    const onlyPlans = buildCalibrationReport({ plans, planFailures: 0, hunks: [], mesas: 0, hunkFailures: 0 })
    expect(onlyPlans.suggested.review.threshold).toBeNull()
    expect(onlyPlans.suggested.triage.threshold).toBe(60)
  })
  it('OPE-248: relatório gravado antes da separação ganha as duas sugestões a partir das linhas', () => {
    const hunks = [{ score: 90, finding: true }, { score: 40, finding: false }]
    const { suggested: _suggested, ...old } = buildCalibrationReport({ plans, planFailures: 0, hunks, mesas: 1, hunkFailures: 0 })
    void _suggested
    const normalized = normalizeCalibrationReport(old as CalibrationReport)!
    expect(normalized.suggested.triage).toEqual(suggestThreshold(calibrationRows(plans, hunks), 'triage'))
    expect(normalized.suggested.review).toEqual(suggestThreshold(calibrationRows(plans, hunks), 'review'))
    expect(normalizeCalibrationReport(null)).toBeNull()
  })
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

  it('OPE-248: falhas, custo e modelos/limiar da avaliação mais recente separados por execução', () => {
    const summary = summarizeSentinel(
      [
        { at: 1, ok: true, autoApproved: false, items: [], costUsd: 0.01, writer: 'anthropic/a', scorer: 'jev/j', threshold: 60 },
        { at: 5, ok: false, autoApproved: false, items: [], costUsd: 0.02, writer: 'anthropic/b', scorer: 'jev/j', threshold: 70 },
      ],
      [{ at: 3, ok: true, blocked: false, hunks: [], costUsd: 0.5, writer: null, scorer: 'openai/gpt-5', threshold: 90 }],
    )
    expect(summary).toMatchObject({ triageFailures: 1, reviewFailures: 0, triageCostUsd: 0.03, reviewCostUsd: 0.5 })
    expect(summary.latestTriage).toEqual({ writer: 'anthropic/b', scorer: 'jev/j', threshold: 70 })
    expect(runInfoLabel(summary.latestReview)).toBe('nota openai/gpt-5 · limiar 90%')
    expect(runInfoLabel(null)).toBe('sem avaliações no período')
  })
})

describe('revis\u00e3o advers\u00e1ria da OPE-248 (rodada 1)', () => {
  it('F5: a confer\u00eancia na calibra\u00e7\u00e3o conta s\u00f3 o que pararia a mesa pela tabela de decis\u00e3o', () => {
    const covered = { score: 100, finding: false, inPlan: 0.9, categories: [], forcedBy: null }
    const uncertain = { score: 100, finding: false, inPlan: 0.5, categories: [], forcedBy: null }
    const uncertainSensitive = { score: 100, finding: true, inPlan: 0.5, categories: ['businessRule' as const], forcedBy: null }
    const forcedLow = { score: 25, finding: true, inPlan: 0.9, categories: [], forcedBy: 'path' as const }
    expect(hunkStops(covered, 70)).toBe(false)
    expect(hunkStops(uncertain, 70)).toBe(false)
    expect(hunkStops(uncertainSensitive, 70)).toBe(true)
    expect(hunkStops(forcedLow, 70)).toBe(true)
    expect(thresholdRow(70, [], [covered, uncertain, uncertainSensitive, forcedLow])).toMatchObject({ deviationRecall: 1, deviationNoise: 0 })
    // Amostra antiga (s\u00f3 nota): continua pela nota \u2265 limiar.
    expect(hunkStops({ score: 80, finding: false }, 70)).toBe(true)
  })

  it('F6: modelo configurado, usado e sem chamada', () => {
    expect(usedModelLabel('anthropic/a', undefined)).toBe('anthropic/a')
    expect(usedModelLabel('anthropic/a', null)).toBe('anthropic/a')
    expect(usedModelLabel('anthropic/a', [])).toBe('anthropic/a (sem chamada)')
    expect(usedModelLabel('anthropic/a', ['anthropic/a'])).toBe('anthropic/a')
    expect(usedModelLabel('anthropic/a', ['openai/b'])).toBe('openai/b (configurado anthropic/a)')
    expect(usedModelLabel('anthropic/a', ['anthropic/a', 'openai/b'])).toBe('anthropic/a \u2192 openai/b (configurado anthropic/a)')
    expect(effectiveModels({ writer: 'anthropic/a', scorer: 'jev/j', modelsUsed: { writer: [], scorer: ['openai/b'] } })).toEqual({ writer: 'anthropic/a (sem chamada)', scorer: 'openai/b (configurado jev/j)' })
  })
})
