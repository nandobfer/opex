import { describe, expect, it } from 'vitest'
import { observabilityProjectPath, safeReturnPath } from '@/features/observability/constants'
import { epicObservabilityPath } from '@/features/observability/epic-path'
import { DEFAULT_PROJECT_FILTERS, hasFilters, toReadFilters } from '@/features/observability/filters'
import { formatErrors, formatMs, formatPercentile, formatPoints, formatRate, formatRatio } from '@/features/observability/format'
import { bucketIndex, timeBuckets } from '@/features/observability/logic/buckets'
import { compareOperations, compareStats, wilson } from '@/features/observability/logic/compare'
import { coverageOf, stateOf } from '@/features/observability/logic/coverage'
import { groupByOperation, statsOf } from '@/features/observability/logic/merge'
import { bucketsFromCumulative, percentile } from '@/features/observability/logic/percentiles'
import { commitPair, releaseSpans, sameCommit, spansWithCommit, splitByRelease } from '@/features/observability/logic/releases'
import { suggestGroups, withDurationSums } from '@/features/observability/logic/suggest'
import { observabilityReadSchema } from '@/features/observability/schemas'
import type { CoverageDto, MetricDto, OperationRow } from '@/features/observability/types'

/** Regras puras da observabilidade (OPE-276): contagens, percentis, cobertura, versões e comparação. */

const LIMITS = [0.1, 0.5, 1]
const row = (change: Partial<OperationRow> = {}): OperationRow => ({
  operation: 'api.tasks',
  feature: 'tasks',
  label: 'API de tarefas',
  layer: 'request',
  count: 0,
  estimated: change.count ?? 0,
  ok: 0,
  cancelled: 0,
  errors: {},
  timed: change.count ?? 0,
  totalMs: 0,
  limits: LIMITS,
  buckets: [0, 0, 0, 0],
  ...change,
})
const full: CoverageDto = { state: 'ok', ratio: 1 }

describe('contagens e taxa de erro', () => {
  it('cancelada fica fora da taxa e a base aparece junto', () => {
    const stats = statsOf([row({ count: 130, ok: 117, cancelled: 10, errors: { server: 2, client: 1 } })])
    expect(stats).toMatchObject({ count: 130, attempts: 120, errors: 3, cancelled: 10, errorRate: 0.025 })
    expect(formatErrors(stats)).toBe('3 de 120')
    expect(stats.errorTypes.map(({ type, count }) => [type, count])).toEqual([['server', 2], ['client', 1]])
  })

  it('sem tentativa a taxa é nula, não zero', () => {
    expect(statsOf([]).errorRate).toBeNull()
    expect(statsOf([row({ count: 5, cancelled: 5 })]).errorRate).toBeNull()
    expect(formatRate(null)).toBe('—')
  })

  it('a amostragem mostra quanto do uso foi medido', () => {
    expect(statsOf([row({ count: 50, ok: 50, estimated: 100 })])).toMatchObject({ count: 50, estimated: 100, sampling: 0.5 })
  })

  it('junta as linhas da mesma operação', () => {
    const grouped = groupByOperation([row({ count: 2, ok: 2 }), row({ operation: 'api.other', count: 1, ok: 1 }), row({ count: 3, ok: 1, errors: { server: 2 } })])
    expect(grouped.map(({ operation, count, ok, errors }) => [operation, count, ok, errors])).toEqual([['api.tasks', 5, 3, { server: 2 }], ['api.other', 1, 1, {}]])
  })
})

describe('percentis', () => {
  it('saem das faixas somadas, nunca da média dos percentis', () => {
    // Uma hora lenta com 10 medições e uma rápida com 990: a média dos p95 daria perto de 0,55 s.
    const slow = row({ count: 10, ok: 10, buckets: [0, 0, 10, 0] })
    const fast = row({ count: 990, ok: 990, buckets: [990, 0, 0, 0] })
    expect(statsOf([slow, fast]).p95).toEqual({ ms: 100, above: false })
  })

  it('exigem amostra: p50 com 20 e p95 com 100', () => {
    expect(statsOf([row({ count: 19, buckets: [19, 0, 0, 0] })])).toMatchObject({ p50: null, p95: null })
    expect(statsOf([row({ count: 99, buckets: [99, 0, 0, 0] })])).toMatchObject({ p50: { ms: 100 }, p95: null })
    expect(statsOf([row({ count: 100, buckets: [90, 10, 0, 0] })]).p95).toEqual({ ms: 500, above: false })
  })

  it('sem histograma em todas as medições, ou com faixas diferentes, não há percentil', () => {
    const base = row({ count: 200, buckets: [200, 0, 0, 0], totalMs: 20_000 })
    expect(statsOf([base, row({ count: 200, buckets: null, limits: null, totalMs: 20_000 })])).toMatchObject({ p50: null, p95: null, averageMs: 100 })
    expect(statsOf([base, row({ count: 200, limits: [0.2, 0.5, 1], buckets: [200, 0, 0, 0] })]).p50).toBeNull()
  })

  it('acima da última faixa diz "acima de"', () => {
    expect(formatPercentile(percentile([0, 0, 0, 100], LIMITS, 0.5, 20))).toBe('acima de 1 s')
    expect(formatPercentile(percentile([100, 0, 0, 0], LIMITS, 0.5, 20))).toBe('até 100 ms')
  })

  it('converte as faixas cumulativas do Prometheus e recusa histograma incompleto', () => {
    expect(bucketsFromCumulative(new Map([[0.1, 4], [0.5, 9], [1, 8.9], [Infinity, 10]]), LIMITS)).toEqual([4, 5, 0, 1])
    expect(bucketsFromCumulative(new Map([[0.1, 4], [Infinity, 10]]), LIMITS)).toBeNull()
  })
})

describe('cobertura', () => {
  it('separa sem uso, sem coleta, parcial, expirado e não medido', () => {
    expect(stateOf(1, 0)).toBe('unused')
    expect(stateOf(0, 0)).toBe('uncollected')
    expect(stateOf(0.5, 0)).toBe('partial')
    expect(stateOf(0, 0, { expired: true })).toBe('expired')
    expect(stateOf(null, 0)).toBe('unknown')
    expect(stateOf(1, 5)).toBe('ok')
  })

  it('zero medições só é "sem uso" quando a coleta comprova o período inteiro', () => {
    const HOUR = 3_600_000
    const day = (change: object) => Array.from({ length: 24 }, (_, index) => ({ startAt: index * HOUR, endAt: (index + 1) * HOUR, ratio: 1, ...(index === 5 ? change : {}) }))
    const state = (segments: Parameters<typeof coverageOf>[0], count = 0) => coverageOf(segments, 0, 24 * HOUR, count).state
    expect(state(day({}))).toBe('unused')
    expect(state(day({ ratio: 0 }))).toBe('partial')
    expect(state(day({ ratio: 0.9 }))).toBe('partial')
    expect(state(day({ missing: true }))).toBe('partial')
    expect(state(day({}).slice(1))).toBe('partial')
    // Uma coleta isolada que falha não esconde uso: o contador é acumulado.
    expect(state(day({ ratio: 0.99 }))).toBe('unused')
    expect(state(day({ ratio: 0 }), 5)).toBe('ok')
  })

  it('o que não tem trecho conta como não coletado', () => {
    expect(coverageOf([{ startAt: 0, endAt: 50, ratio: 1 }], 0, 100, 10)).toEqual({ state: 'partial', ratio: 0.5 })
    expect(coverageOf([], 0, 100, 0)).toEqual({ state: 'uncollected', ratio: 0 })
    expect(coverageOf([{ startAt: 0, endAt: 100, ratio: 0, expired: true }], 0, 100, 0).state).toBe('expired')
  })
})

describe('versões no tempo', () => {
  const release = (id: string, commit: string | null, ...starts: number[]) => ({ id, commit, starts: starts.map((at) => new Date(at)) })

  it('um início encerra o anterior e o reinício da mesma versão não abre outro trecho', () => {
    const spans = releaseSpans([release('a', 'aaaaaaa', 0, 10, 60), release('b', 'bbbbbbb', 30)], 100)
    expect(spans.map(({ id, startAt, endAt }) => [id, startAt, endAt])).toEqual([['a', 0, 30], ['b', 30, 60], ['a', 60, 100]])
  })

  it('a hora do deploy é dividida no instante da troca', () => {
    const spans = releaseSpans([release('a', null, 10), release('b', null, 40)], 100)
    expect(splitByRelease(spans, 0, 60)).toEqual([
      { startAt: 0, endAt: 10, releaseId: null },
      { startAt: 10, endAt: 40, releaseId: 'a' },
      { startAt: 40, endAt: 60, releaseId: 'b' },
    ])
  })

  it('a entrega sai no rollback e volta quando é publicada de novo', () => {
    const spans = releaseSpans([release('a', 'aaaaaaa', 0, 20), release('b', 'bbbbbbb', 10, 30)], 40)
    const diffs = new Map([
      [commitPair(null, 'aaaaaaa'), { added: ['aaaaaaa'], removed: [] }],
      [commitPair('aaaaaaa', 'bbbbbbb'), { added: ['bbbbbbb'], removed: [] }],
      [commitPair('bbbbbbb', 'aaaaaaa'), { added: [], removed: ['bbbbbbb'] }],
    ])
    const found = spansWithCommit(spans, diffs, 'bbbbbbb0123')
    expect(found.unchecked).toBe(false)
    expect(found.spans.map(({ startAt, endAt }) => [startAt, endAt])).toEqual([[10, 20], [30, 40]])
  })

  it('uma troca não conferida interrompe o que se sabia', () => {
    const spans = releaseSpans([release('a', 'aaaaaaa', 0), release('b', 'bbbbbbb', 10)], 40)
    const found = spansWithCommit(spans, new Map([[commitPair(null, 'aaaaaaa'), { added: ['aaaaaaa'], removed: [] }]]), 'aaaaaaa')
    expect(found).toMatchObject({ unchecked: true, spans: [{ id: 'a' }] })
  })

  it('o commit abreviado precisa de sete caracteres para valer', () => {
    expect(sameCommit('abcdef1', 'ABCDEF1234567890')).toBe(true)
    expect(sameCommit('abcdef', 'abcdef1234567890')).toBe(false)
  })
})

describe('comparação', () => {
  const stats = (attempts: number, errors: number, change: Partial<OperationRow> = {}) => statsOf([row({ count: attempts, ok: attempts - errors, errors: errors ? { server: errors } : {}, ...change })])

  it('zero erro em poucas medições ainda deixa margem', () => {
    expect(wilson(0, 0)).toBeNull()
    const interval = wilson(0, 10)
    expect(interval?.low).toBe(0)
    expect(interval?.high).toBeGreaterThan(0.2)
  })

  it('aponta piora e melhora só quando o intervalo não cruza o zero', () => {
    expect(compareStats(stats(1_000, 10), stats(1_000, 60), full, full).verdict).toBe('worse')
    expect(compareStats(stats(1_000, 60), stats(1_000, 10), full, full).verdict).toBe('better')
    expect(compareStats(stats(1_000, 10), stats(1_000, 12), full, full).verdict).toBe('inconclusive')
  })

  it('com menos de 30 medições não conclui, mesmo com diferença grande', () => {
    const result = compareStats(stats(1_000, 0), stats(12, 12), full, full)
    expect(result.verdict).toBe('inconclusive')
    expect(result.alerts).toEqual(['Poucas medições: um dos lados tem 12 (o mínimo é 30).', 'Volumes muito diferentes: 1000 e 12.'])
  })

  it('avisa coleta incompleta, amostragem diferente e lado vazio', () => {
    expect(compareStats(stats(100, 0, { estimated: 200 }), stats(100, 0), full, { state: 'partial', ratio: 0.6 }).alerts).toEqual(['Faltam coletas em um dos lados.', 'As amostragens são diferentes.'])
    const empty = compareStats(stats(100, 1), stats(0, 0), full, full)
    expect(empty.alerts).toEqual(['Um dos lados não tem medições: não há o que comparar.'])
    expect(empty.delta.errorRate).toBeNull()
  })

  it('operação de um lado só aparece, e o que piorou vem primeiro', () => {
    const rows = compareOperations([row({ count: 500, ok: 500 })], [row({ count: 500, ok: 400, errors: { server: 100 } }), row({ operation: 'api.nova', count: 9_000, ok: 9_000 })], full, full)
    expect(rows.map(({ operation, verdict, a }) => [operation, verdict, a.count])).toEqual([['api.tasks', 'worse', 500], ['api.nova', 'inconclusive', 0]])
  })
})

describe('pontos da série', () => {
  it('por dia segue o fuso de São Paulo e cobre o período sem buraco', () => {
    const from = Date.parse('2026-12-22T01:00:00Z')
    const to = Date.parse('2026-12-24T12:30:00Z')
    const buckets = timeBuckets(from, to, 'day')
    expect(buckets.map(({ startAt }) => new Date(startAt).toISOString())).toEqual(['2026-12-22T01:00:00.000Z', '2026-12-22T03:00:00.000Z', '2026-12-23T03:00:00.000Z', '2026-12-24T03:00:00.000Z'])
    expect(buckets.at(-1)?.endAt).toBe(to)
    expect(bucketIndex(buckets, Date.parse('2026-12-23T02:59:59Z'))).toBe(1)
    expect(bucketIndex(buckets, to)).toBe(-1)
  })
})

describe('entrada, endereços e textos', () => {
  const read = (input: object) => observabilityReadSchema.safeParse(input).success

  it('recusa consulta livre, campo extra e nome fora do formato', () => {
    expect(read({ query: 'overview', project: 'opex' })).toBe(true)
    expect(read({ query: 'projects' })).toBe(true)
    expect(read({ query: 'overview' })).toBe(false)
    expect(read({ query: 'overview', project: 'opex', promql: 'up' })).toBe(false)
    expect(read({ query: 'up{job="x"}', project: 'opex' })).toBe(false)
    expect(read({ query: 'operations', project: 'opex', operations: ['x"} or vector(1)'] })).toBe(false)
    expect(read({ query: 'compare', project: 'opex', compareBy: 'release', a: 'b1', b: 'b1' })).toBe(false)
    expect(read({ query: 'overview', project: 'opex', from: '2026-12-24T00:00:00Z' })).toBe(false)
  })

  it('o caminho de volta só aceita o próprio painel', () => {
    expect(safeReturnPath('/observabilidade/opex?aba=associacoes')).toBe('/observabilidade/opex?aba=associacoes')
    for (const value of ['/tarefas/epicos/ope-271?no=analysis%3Ar1', `/agente-prognostico/analises/${'a'.repeat(24)}?aba=propostas`]) expect(safeReturnPath(value)).toBe(value)
    for (const value of [null, '', '//mal.example', 'https://mal.example/observabilidade', '/observabilidade/../tarefas', '/observabilidade\\@mal.example', '/tarefas', '/tarefas/ope-1', '/tarefas/epicos/ope-1/../../x', '/agente-prognostico/analises/x@y']) expect(safeReturnPath(value)).toBeNull()
  })

  it('o épico abre o projeto observado dele, ou a lista', () => {
    expect(epicObservabilityPath({ id: 'e1', observedProject: { id: 'opex' } })).toBe(observabilityProjectPath('opex', { epicos: 'e1' }))
    expect(epicObservabilityPath({ id: 'e1', observedProject: null })).toBe('/observabilidade')
  })

  it('filtro vazio não vai para o contrato', () => {
    expect(hasFilters(DEFAULT_PROJECT_FILTERS)).toBe(false)
    expect(toReadFilters('opex', { ...DEFAULT_PROJECT_FILTERS, tarefas: ['t1'] })).toMatchObject({ project: 'opex', environment: 'production', period: '7d', tasks: ['t1'], releases: undefined })
  })

  it('escreve tempo, taxa e diferença em pt-BR', () => {
    expect([formatMs(250), formatMs(2_500), formatMs(90_000), formatMs(null)]).toEqual(['250 ms', '2,5 s', '1,5 min', '—'])
    expect([formatRate(0.0004), formatRate(0.025), formatPoints(0.02), formatRatio(-0.5)]).toEqual(['<0,1%', '2,5%', '+2 p.p.', '-50%'])
  })
})

describe('sugestão de mapeamento (OPE-283)', () => {
  const metric = (name: string, type: MetricDto['type'], labels: Record<string, string[]> = {}): MetricDto => ({
    name,
    type,
    help: null,
    labels: Object.entries(labels).map(([label, values]) => ({ name: label, values, truncated: false })),
    limits: type === 'histogram' ? LIMITS : null,
  })
  const operation = ['api', 'pagina']

  it('liga as falhas pelo tipo, mesmo sem repetir o nome inteiro do contador', () => {
    const [group, ...others] = suggestGroups([
      metric('loja_http_requests_total', 'counter', { operation }),
      metric('loja_http_failures_total', 'counter', { operation, kind: ['aborted', 'client', 'server'] }),
      metric('loja_http_request_duration_seconds', 'histogram', { operation }),
    ])
    expect(others).toEqual([])
    expect(group).toMatchObject({ layer: 'request', operationLabel: 'operation', histogram: 'loja_http_request_duration_seconds', total: { outcome: 'ok', outcomeLabel: null } })
    expect(group.failures).toEqual({
      metric: 'loja_http_failures_total',
      outcomeLabel: 'kind',
      outcomes: [{ value: 'aborted', outcome: 'cancelled' }, { value: 'client', outcome: 'client' }, { value: 'server', outcome: 'server' }],
      outcome: null,
    })
  })

  it('contador de segundos vira a soma das durações, e não uma ação do produto', () => {
    const groups = suggestGroups(withDurationSums([
      metric('loja_operations_total', 'counter', { operation }),
      metric('loja_operation_duration_seconds_total', 'counter', { operation }),
      metric('loja_process_cpu_seconds_total', 'counter'),
      metric('loja_nginx_connections_accepted_total', 'counter'),
    ]))
    expect(groups.map(({ total, durationSum }) => [total.metric, durationSum])).toEqual([['loja_operations_total', 'loja_operation_duration_seconds_total']])
  })
})
