import { describe, expect, it } from 'vitest'
import { comparisonsByRun, countResults, cyclesOf, type CycleProposal, type CycleRun } from '@/features/prognostic-agent/logic/cycles'
import type { FindingComparisonDto } from '@/features/prognostic-agent/types'

/** Ciclos de evolução (OPE-279): derivados das análises e das tarefas aprovadas, sem registro próprio. */

const cost = { usd: null, brl: null, status: 'unknown', note: null } as unknown as CycleRun['cost']
const comparison = (runId: string, result: FindingComparisonDto['result'], findingId = 'f1') => ({ key: `${runId}:${findingId}`, runId, findingId, result }) as FindingComparisonDto
const run = (id: string, day: number, change: Partial<CycleRun> = {}): CycleRun => ({ id, status: 'completed', trigger: 'manual', window: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-08T00:00:00.000Z' }, findings: 1, createdAt: `2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z`, durationMs: 60_000, cost, checks: [], comparisons: [], ...change })
/** Conferência da correção `t1`: `ready` = teve tempo no ar, coleta e medições suficientes. */
const measured = (ready = true) => ({ checks: [{ taskId: 't1', ready }] })
/** Correção medida nas operações da entrega original. */
const compared = (after: Record<string, unknown> | null, covered = ['t1']) => ({ ...comparison('a', 'inconclusive'), window: { from: '', to: '', hours: 48 }, corrections: [{ taskId: 't1', code: 'OPE-1', publishedAt: '' }], measures: [{ metric: 'error_rate', corrections: covered, after: after && { count: 100, attempts: 100, hours: 48, coverage: { state: 'ok', ratio: 1 }, ...after } }] }) as unknown as FindingComparisonDto
const task = (change: Partial<NonNullable<CycleProposal['task']>> = {}) => ({ id: 't1', code: 'OPE-1', title: 'Correção', delivered: true, cancelled: false, ...change })
const proposal = (runId: string, change: Partial<CycleProposal> = {}): CycleProposal => ({ runId, status: 'accepted', task: task(), ...change })

describe('ciclos', () => {
  it('cada análise concluída abre um ciclo e a que mede as correções dele o encerra', () => {
    const [first, second, ...rest] = cyclesOf([run('b', 10, { trigger: 'publication', ...measured() }), run('a', 1), run('x', 5, { status: 'failed' })], [proposal('a')])
    expect(rest).toEqual([])
    expect(first).toMatchObject({ number: 1, runId: 'a', nextRunId: 'b', endedAt: '2026-12-10T00:00:00.000Z', settled: true, tasks: [{ code: 'OPE-1' }] })
    expect(second).toMatchObject({ number: 2, runId: 'b', trigger: 'publication', nextRunId: null, endedAt: null, settled: false })
  })

  it('análise que terminou antes da correção, ou que não a mediu o bastante, não encerra o ciclo dela', () => {
    const early = run('b', 5)
    const proposals = [proposal('a')]
    expect(cyclesOf([run('a', 1), early], proposals)[0]).toMatchObject({ nextRunId: null, endedAt: null, settled: false })
    expect(cyclesOf([run('a', 1), early, run('c', 10, measured(false))], proposals)[0]).toMatchObject({ nextRunId: null, settled: false })
    expect(cyclesOf([run('a', 1), early, run('c', 10, measured())], proposals)[0]).toMatchObject({ nextRunId: 'c', settled: true })
  })

  it.each([
    ['medida', {}, 'c'],
    ['sem nenhuma medição', { count: 0, attempts: 0 }, null],
    ['com poucas medições', { attempts: 5 }, null],
    ['com a coleta incompleta', { coverage: { state: 'partial', ratio: 0.4 } }, null],
    ['com pouco tempo no ar', { hours: 5 }, null],
    ['sem leitura', null, null],
  ] as const)('correção há 48 h no ar, %s nas operações da entrega original: decide o fim do ciclo', (_, after, nextRunId) => {
    // A análise foi concluída com os dados de outra entrega.
    const other = { taskId: 't9', ready: true }
    expect(cyclesOf([run('a', 1), run('c', 10, { checks: [other, { taskId: 't1', ready: false }], comparisons: [compared(after)] })], [proposal('a')])[0]).toMatchObject({ nextRunId, settled: nextRunId !== null })
  })

  it('duas correções do mesmo achado: a medição só de uma não encerra o ciclo da outra', () => {
    const proposals = [proposal('a'), proposal('a', { task: task({ id: 't2' }) })]
    const only = run('b', 5, { comparisons: [compared({}, ['t2'])] })
    expect(cyclesOf([run('a', 1), only], proposals)[0]).toMatchObject({ nextRunId: null, settled: false })
    expect(cyclesOf([run('a', 1), only, run('c', 10, { comparisons: [compared({}, ['t1', 't2'])] })], proposals)[0]).toMatchObject({ nextRunId: 'c', settled: true })
  })

  it('com várias correções, o ciclo fecha na análise que completa a medição delas', () => {
    const proposals = [proposal('a'), proposal('a', { task: task({ id: 't2' }) })]
    const runs = [run('a', 1), run('b', 5, measured()), run('c', 10, { checks: [{ taskId: 't2', ready: true }] })]
    expect(cyclesOf(runs.slice(0, 2), proposals)[0]!.nextRunId).toBeNull()
    expect(cyclesOf(runs, proposals)[0]!.nextRunId).toBe('c')
  })

  it.each([
    ['proposta à espera', { status: 'open', task: null }, false],
    ['tarefa sendo criada', { status: 'converting', task: null }, false],
    ['tarefa pendente', { task: task({ delivered: false }) }, false],
    ['tarefa cancelada', { task: task({ delivered: false, cancelled: true }) }, true],
    ['proposta descartada', { status: 'discarded', task: null }, true],
  ] as const)('%s decide se o ciclo pode recolher', (_, change, settled) => expect(cyclesOf([run('a', 1), run('b', 10)], [proposal('a', change)])[0]!.settled).toBe(settled))

  it('o resultado fica no ciclo da correção, e vale a última reavaliação de cada achado', () => {
    const cycles = cyclesOf([run('a', 1), run('b', 10, { comparisons: [comparison('a', 'partial'), comparison('a', 'persistent', 'f2')] }), run('c', 20, { comparisons: [comparison('a', 'resolved')] })], [])
    expect(cycles.map(({ comparisons }) => comparisons.length)).toEqual([2, 0, 0])
    expect(countResults(cycles[0]!.comparisons)).toEqual({ resolved: 1, persistent: 1 })
    expect(comparisonsByRun([{ }]).size).toBe(0)
  })
})
