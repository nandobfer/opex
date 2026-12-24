import { describe, expect, it } from 'vitest'
import { epicMetrics, type MetricDelivery, type MetricSources } from '@/features/epics/execution/metrics'

const delivery = (taskId: string, change: Partial<MetricDelivery> = {}): MetricDelivery => ({ key: `task:${taskId}`, taskId, counted: true, concluded: false, delivered: false, estimateHours: null, mergedAt: null, startedAt: null, ...change })
const metrics = (sources: Partial<MetricSources>, now = new Date('2026-12-24T15:00:00Z')) => epicMetrics({ deliveries: [], waves: [], mergedPrs: [], periods: [], runs: [], ...sources }, now)

describe('indicadores do épico', () => {
  it('épico vazio não divide por zero: sem dado é nulo, nunca zero', () => {
    const empty = metrics({})
    expect(empty).toMatchObject({ total: 0, progressPercent: null, mergedPrs: 0, waves: [], evolution: [] })
    for (const metric of [empty.hoursPercent, empty.workedMinutes, empty.tokens, empty.costUsd, empty.reviews, empty.averageDeliveryMinutes]) expect(metric).toEqual({ value: null, covered: 0, total: 0 })
  })

  it('progresso por quantidade e por horas, com a cobertura das estimativas', () => {
    const result = metrics({ deliveries: [delivery('a', { concluded: true, estimateHours: 6 }), delivery('b', { estimateHours: 2 }), delivery('c'), delivery('x', { counted: false, concluded: true, estimateHours: 50 })] })
    expect(result).toMatchObject({ total: 3, concluded: 1, progressPercent: 33.3 })
    expect(result.hoursPercent).toEqual({ value: 75, covered: 2, total: 3 })
    expect(result.estimatedHours).toEqual({ value: 8, covered: 2, total: 3 })
  })

  it('estimativa zerada não vira progresso infinito', () => {
    expect(metrics({ deliveries: [delivery('a', { concluded: true, estimateHours: 0 })] }).hoursPercent.value).toBeNull()
  })

  it('o mesmo PR conta uma vez, e tarefas fora da conta não somam', () => {
    const result = metrics({
      deliveries: [delivery('a'), delivery('b'), delivery('x', { counted: false })],
      mergedPrs: [{ taskId: 'a', repo: 'O/App', number: 7 }, { taskId: 'b', repo: 'o/app', number: 7 }, { taskId: 'b', repo: 'o/app', number: 8 }, { taskId: 'x', repo: 'o/app', number: 9 }],
      periods: [{ taskId: 'a', minutes: 60, agentic: true }, { taskId: 'a', minutes: 30, agentic: false }, { taskId: 'x', minutes: 999, agentic: true }],
      runs: [{ taskId: 'a', kind: 'turn', count: 4, tokens: 1000, costUsd: 0.5 }, { taskId: 'a', kind: 'round', count: 2, tokens: 200, costUsd: null }, { taskId: 'b', kind: 'review', count: 1, tokens: null, costUsd: null }],
    })
    expect(result.mergedPrs).toBe(2)
    expect(result.workedMinutes).toEqual({ value: 90, covered: 1, total: 2 })
    expect(result.agenticMinutes.value).toBe(60)
    expect(result.tokens).toEqual({ value: 1200, covered: 1, total: 2 })
    expect(result.costUsd).toEqual({ value: 0.5, covered: 1, total: 2 })
    expect(result.reviews).toEqual({ value: 3, covered: 2, total: 2 })
  })

  it('tempo médio vai do início da mesa ao merge e ignora entrega sem mesa', () => {
    const at = { delivered: true, mergedAt: '2026-12-22T12:00:00Z' }
    const result = metrics({ deliveries: [delivery('a', { ...at, startedAt: '2026-12-22T10:00:00Z' }), delivery('b', at), delivery('c', { startedAt: '2026-12-22T10:00:00Z' })] })
    expect(result.averageDeliveryMinutes).toEqual({ value: 120, covered: 1, total: 2 })
  })

  it('a evolução acumula por dia de São Paulo, até hoje, e as ondas mostram o que falta', () => {
    const result = metrics({
      deliveries: [delivery('a', { delivered: true, mergedAt: '2026-12-22T01:00:00Z' }), delivery('b', { delivered: true, mergedAt: '2026-12-23T15:00:00Z' })],
      waves: [{ number: 1, keys: ['task:a'] }, { number: 2, keys: ['task:b', 'task:c'] }],
    })
    expect(result.evolution).toEqual([
      { bucket: '2026-12-21', delivered: 1, percent: 50 },
      { bucket: '2026-12-22', delivered: 1, percent: 50 },
      { bucket: '2026-12-23', delivered: 2, percent: 100 },
      { bucket: '2026-12-24', delivered: 2, percent: 100 },
    ])
    expect(result.waves).toEqual([{ number: 1, total: 1, delivered: 1 }, { number: 2, total: 2, delivered: 1 }])
  })
})
