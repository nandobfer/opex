import { calls } from '../../helpers/observability-mocks'
import { TelemetrySourceError } from '@nandobfer/integracoes/telemetria/integration/server'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearLiveCache } from '@/features/observability/server/live'
import { runObservabilityRollup } from '@/features/observability/server/consolidate'
import { runObservabilityRead } from '@/features/observability/server/contract'
import { GithubError } from '@/features/github/client'
import type { StatsDto } from '@/features/observability/types'
import { addDelivery, addOpexRelease, addRollup, addTask, DAY, db, github, HOUR, MINUTE, projectDoc, prometheus, resetObservability, sha, taskId, umami } from '../../helpers/observability'

/** Rotina `observability-rollup` (OPE-276): horas fechadas no MongoDB, versões, entregas e situação das fontes. */

const NOW = Date.parse('2026-12-24T12:00:00Z')
const at = (time: number) => new Date(time)
const opexHours = () => db.hours.docs.filter(({ project }) => project === 'opex')
interface Segment {
  startAt: Date
  endAt: Date
  releaseId: string | null
  coverage: number
  rows: { count: number }[]
}
/** Trechos da hora. Uma hora é sempre um documento só. */
const segmentsOf = (hour: number) => {
  const found = opexHours().filter((item) => Number(item.hour) === hour)
  expect(found).toHaveLength(1)
  return found[0]!.segments as Segment[]
}
const state = (project = 'opex') => db.states.docs.find(({ _id }) => _id === `${project}|production`)!

async function apiTotal(now = NOW, period: '24h' | '7d' | '30d' = '7d'): Promise<StatsDto> {
  clearLiveCache()
  const { data } = await runObservabilityRead({ query: 'overview', project: 'opex', period }, { kind: 'owner' }, now)
  return data.totals.find(({ layer }) => layer === 'request')!.current
}

beforeEach(() => {
  resetObservability()
  clearLiveCache()
  calls.publish.mockClear()
  prometheus.oldest = NOW - 2 * DAY
})

describe('consolidação', () => {
  it('soma histórico e trecho recente sem contar nenhuma hora duas vezes', async () => {
    addOpexRelease('b1', sha(1), [NOW - 3 * DAY])
    for (let hour = 1; hour <= 40; hour++) prometheus.request(NOW - hour * HOUR + 10 * MINUTE, { times: 5 })
    expect((await apiTotal()).count).toBe(200)
    await runObservabilityRollup(at(NOW))
    expect(state().consolidatedUntil).toEqual(at(NOW - HOUR))
    expect((await apiTotal()).count).toBe(200)
    // A hora avança com a rotina parada: o recente cresce e o total continua exato.
    prometheus.request(NOW + 20 * MINUTE, { times: 7 })
    expect((await apiTotal(NOW + 30 * MINUTE)).count).toBe(207)
  })

  it('rodar de novo não muda os totais nem duplica documentos', async () => {
    addOpexRelease('b1', sha(1), [NOW - 3 * DAY])
    prometheus.request(NOW - 2 * HOUR, { times: 9 })
    await runObservabilityRollup(at(NOW))
    const before = structuredClone(opexHours().map(({ computedAt: _at, ...hour }) => hour))
    await runObservabilityRollup(at(NOW))
    expect(opexHours().map(({ computedAt: _at, ...hour }) => hour)).toEqual(before)
    expect((await apiTotal()).count).toBe(9)
  })

  it('a hora do deploy vira dois trechos, cada um com a própria versão', async () => {
    const deploy = NOW - 5 * HOUR + 20 * MINUTE
    addOpexRelease('b1', sha(1), [NOW - 3 * DAY])
    addOpexRelease('b2', sha(2), [deploy])
    prometheus.request(deploy - 5 * MINUTE, { times: 3 })
    prometheus.request(deploy + 5 * MINUTE, { times: 4 })
    await runObservabilityRollup(at(NOW))
    expect(segmentsOf(NOW - 5 * HOUR).map(({ releaseId, rows }) => [releaseId, rows[0]?.count])).toEqual([['b1', 3], ['b2', 4]])
    expect((await apiTotal()).count).toBe(7)
  })

  it('um deploy registrado depois refaz a hora sem deixar o trecho antigo', async () => {
    addOpexRelease('b1', sha(1), [NOW - 3 * DAY])
    prometheus.request(NOW - 110 * MINUTE, { times: 2 })
    prometheus.request(NOW - 70 * MINUTE, { times: 2 })
    await runObservabilityRollup(at(NOW))
    addOpexRelease('b2', sha(2), [NOW - 90 * MINUTE])
    await runObservabilityRollup(at(NOW))
    expect(segmentsOf(NOW - 2 * HOUR).map(({ releaseId }) => releaseId)).toEqual(['b1', 'b2'])
    expect((await apiTotal()).count).toBe(4)
  })

  it('quem lê enquanto uma hora é refeita vê a divisão antiga ou a nova, nunca as duas', async () => {
    addOpexRelease('b1', sha(1), [NOW - 3 * DAY])
    addOpexRelease('b2', sha(2), [NOW - 90 * MINUTE])
    prometheus.request(NOW - 95 * MINUTE, { times: 3 })
    prometheus.request(NOW - 70 * MINUTE, { times: 2 })
    await runObservabilityRollup(at(NOW))
    // O deploy foi corrigido para 10 min antes: os limites dos trechos mudam.
    db.telemetryReleases.docs.at(-1)!.starts = [at(NOW - 100 * MINUTE)]
    db.releases.docs.find(({ releaseId }) => releaseId === 'b2')!.starts = [at(NOW - 100 * MINUTE)]
    const totals: number[] = []
    const write = db.hours.bulkWrite
    db.hours.bulkWrite = (async (...args: Parameters<typeof write>) => {
      totals.push((await apiTotal()).count)
      const result = await write(...args)
      totals.push((await apiTotal()).count)
      return result
    }) as typeof write
    try {
      await runObservabilityRollup(at(NOW))
    } finally {
      db.hours.bulkWrite = write
    }
    expect(totals.length).toBeGreaterThan(0)
    expect(new Set(totals)).toEqual(new Set([5]))
    expect(segmentsOf(NOW - 2 * HOUR).map(({ startAt }) => startAt)).toEqual([at(NOW - 2 * HOUR), at(NOW - 100 * MINUTE)])
  })

  it('alvo respondendo sem a métrica esperada é falta de coleta, não falta de uso', async () => {
    addOpexRelease('b1', sha(1), [NOW - 3 * DAY])
    prometheus.request(NOW - 30 * HOUR, { times: 6 })
    prometheus.absent = ['opex_api_requests_total']
    await runObservabilityRollup(at(NOW))
    const read = () => runObservabilityRead({ query: 'operations', project: 'opex', period: '24h' }, { kind: 'owner' }, NOW)
    const { coverage, gaps } = await read()
    expect(coverage.state).toBe('uncollected')
    expect(gaps.map(({ message }) => message).join()).toContain('sem opex_api_requests_total')
    // A métrica exposta e zerada é que comprova a falta de uso.
    for (const model of [db.hours, db.states]) model.docs.length = 0
    prometheus.absent = []
    clearLiveCache()
    await runObservabilityRollup(at(NOW))
    expect((await read()).coverage.state).toBe('unused')
  })

  it('a métrica sumir numa hora só já impede afirmar que não houve uso', async () => {
    addOpexRelease('b1', sha(1), [NOW - 3 * DAY])
    prometheus.request(NOW - 40 * HOUR)
    prometheus.absentIn = [{ metric: 'opex_api_requests_total', from: NOW - 8 * HOUR, to: NOW - 7 * HOUR }]
    await runObservabilityRollup(at(NOW))
    const { coverage, gaps } = await runObservabilityRead({ query: 'operations', project: 'opex', period: '24h' }, { kind: 'owner' }, NOW)
    expect(coverage.ratio).toBeGreaterThan(0.9)
    expect(coverage.state).toBe('partial')
    expect(gaps.map(({ message }) => message).join()).toContain('sem opex_api_requests_total')
  })

  it('a hora gravada passa no schema real; recusada, a rotina falha sem avançar', async () => {
    db.projects.docs.splice(0, Infinity, projectDoc('opex'))
    addOpexRelease('b1', sha(1), [NOW - 3 * DAY])
    prometheus.request(NOW - 3 * HOUR, { times: 8 })
    const write = db.hours.bulkWrite
    db.hours.bulkWrite = ((operations: Parameters<typeof write>[0], ...rest: []) => {
      for (const { replaceOne } of operations) if (Number(replaceOne!.replacement.hour) === NOW - 3 * HOUR) delete replaceOne!.replacement._id
      return write(operations, ...rest)
    }) as typeof write
    try {
      await runObservabilityRollup(at(NOW)).catch(() => undefined)
    } finally {
      db.hours.bulkWrite = write
    }
    // O lote anterior vale; o recusado não avança, e a leitura continua buscando estas horas no Prometheus.
    expect(Number(state().consolidatedUntil)).toBeLessThanOrEqual(NOW - 3 * HOUR)
    expect((await apiTotal()).count).toBe(8)
    await runObservabilityRollup(at(NOW))
    expect(state().consolidatedUntil).toEqual(at(NOW - HOUR))
    expect(segmentsOf(NOW - 3 * HOUR)[0]!.rows[0]!.count).toBe(8)
    expect((await apiTotal()).count).toBe(8)
  })

  it('hora sem coleta guarda cobertura zero e um Prometheus recriado não apaga o que já foi gravado', async () => {
    addOpexRelease('b1', sha(1), [NOW - 3 * DAY])
    prometheus.request(NOW - 90 * MINUTE, { times: 6 })
    prometheus.down = [{ from: NOW - 10 * HOUR, to: NOW - 9 * HOUR }]
    await runObservabilityRollup(at(NOW))
    expect(opexHours().find(({ hour }) => Number(hour) === NOW - 10 * HOUR)).toMatchObject({ coverage: 0, segments: [{ coverage: 0, rows: [] }] })
    prometheus.events = []
    prometheus.down = [{ from: 0, to: NOW - 30 * MINUTE }]
    await runObservabilityRollup(at(NOW))
    expect((await apiTotal()).count).toBe(6)
  })

  it('o que o Prometheus apagou antes da consolidação vira lacuna, não zero uso', async () => {
    addOpexRelease('b1', sha(1), [NOW - 30 * DAY])
    prometheus.oldest = NOW - 12 * DAY
    await runObservabilityRollup(at(NOW - 10 * DAY))
    prometheus.oldest = NOW - 3 * DAY
    await runObservabilityRollup(at(NOW))
    expect(state().gaps).toEqual([{ from: at(NOW - 10 * DAY - HOUR), to: at(NOW - 3 * DAY) }])
    const { gaps, coverage } = await runObservabilityRead({ query: 'operations', project: 'opex', from: at(NOW - 8 * DAY).toISOString(), to: at(NOW - 5 * DAY).toISOString() }, { kind: 'owner' }, NOW)
    expect(coverage.state).toBe('expired')
    expect(gaps.map(({ kind }) => kind)).toContain('expired')
  })

  it('Prometheus fora do ar não derruba a rotina nem apaga o histórico', async () => {
    addOpexRelease('b1', sha(1), [NOW - 3 * DAY])
    prometheus.request(NOW - 3 * HOUR, { times: 8 })
    await runObservabilityRollup(at(NOW))
    prometheus.failure = new TelemetrySourceError('transport', 'O Prometheus não respondeu')
    expect(await runObservabilityRollup(at(NOW + HOUR))).toContain('falha em Prometheus')
    expect(state()).toMatchObject({ lastError: 'O Prometheus não respondeu', prometheus: { state: 'unavailable' }, consolidatedUntil: at(NOW - HOUR) })
    clearLiveCache()
    const read = await runObservabilityRead({ query: 'overview', project: 'opex' }, { kind: 'owner' }, NOW + HOUR)
    expect(read.data.totals.find(({ layer }) => layer === 'request')?.current.count).toBe(8)
    expect(read.sources).toContainEqual({ id: 'prometheus', state: 'partial', message: 'O Prometheus não respondeu' })
  })

  it('descobre um alvo sem mapa e o tira da lista quando ele some', async () => {
    prometheus.targetList.push({ project: 'novo', environment: 'production', instance: 'novo:80', up: false, lastScrapeAt: null })
    await runObservabilityRollup(at(NOW))
    const projects = await runObservabilityRead({ query: 'projects' }, { kind: 'owner' }, NOW)
    expect(projects.data.map(({ id }) => id)).toEqual(['dndicas', 'engramind', 'fomia', 'grimfight', 'monnalisa', 'opex', 'portfolio', 'zaturno', 'novo'])
    expect(projects.data.at(-1)).toMatchObject({ mapped: false, prometheus: { state: 'unavailable' }, collection: { state: 'missing' } })
    // Cadastrado não é o mesmo que coletado.
    expect(projects.data.find(({ id }) => id === 'zaturno')).toMatchObject({ prometheus: { state: 'missing' }, umami: { state: 'missing' }, instrumentation: { state: 'partial' } })
    expect(projects.data.find(({ id }) => id === 'opex')).toMatchObject({ prometheus: { state: 'ok' }, umami: { state: 'ok' } })
    prometheus.targetList.pop()
    await runObservabilityRollup(at(NOW))
    expect(db.states.docs.some(({ project }) => project === 'novo')).toBe(false)
  })

  it('uma falha do Umami mantém o site já encontrado', async () => {
    await runObservabilityRollup(at(NOW))
    umami.failure = new TelemetrySourceError('denied', 'O Umami recusou o acesso')
    await runObservabilityRollup(at(NOW))
    expect(state().umami).toMatchObject({ state: 'unavailable', message: 'O Umami recusou o acesso' })
    expect(projectDoc('opex').website).toMatchObject({ id: 'site-opex' })
  })

  it('publica só o projeto que mudou, sem dados', async () => {
    addOpexRelease('b1', sha(1), [NOW - 3 * DAY])
    await runObservabilityRollup(at(NOW))
    const opex = calls.publish.mock.calls.filter(([, payload]) => (payload as { project: string }).project === 'opex')
    expect(opex).toEqual([['observability-updated', { project: 'opex', part: 'releases' }], ['observability-updated', { project: 'opex', part: 'hours' }]])
  })
})

describe('operações de outros projetos', () => {
  const operations = async (project: string) => (await runObservabilityRead({ query: 'operations', project }, { kind: 'owner' }, NOW)).data.items

  it('contador sem resultado conta o uso, mas não vira "nenhum erro"', async () => {
    prometheus.add('grimfight', 'grimfight_nginx_http_requests_total', {}, NOW - 5 * HOUR, 1_000)
    await runObservabilityRollup(at(NOW))
    expect(await operations('grimfight')).toMatchObject([{ count: 1_000, ok: 0, errors: 0, attempts: 0, unclassified: 1_000, errorRate: null }])
    const { data } = await runObservabilityRead({ query: 'series', project: 'grimfight', period: '24h' }, { kind: 'owner' }, NOW)
    expect(data.layers[0]!.points.find(({ count }) => count === 1_000)).toMatchObject({ errors: null, errorRate: null })
  })

  it('sem a série de falhas, o resultado é desconhecido', async () => {
    prometheus.add('fomia', 'fomia_operations_total', { operation: 'recipe_cook' }, NOW - 5 * HOUR, 40)
    prometheus.add('fomia', 'fomia_operation_failures_total', { operation: 'recipe_cook' }, NOW - 5 * HOUR, 4)
    prometheus.absent = ['fomia_operation_failures_total']
    await runObservabilityRollup(at(NOW))
    expect(await operations('fomia')).toMatchObject([{ count: 40, attempts: 0, unclassified: 40, errorRate: null }])
  })

  it('tira as falhas do total que já as inclui e não inventa percentil', async () => {
    const time = NOW - 5 * HOUR
    prometheus.add('fomia', 'fomia_operations_total', { operation: 'recipe_cook' }, time, 40)
    prometheus.add('fomia', 'fomia_operation_failures_total', { operation: 'recipe_cook' }, time, 4)
    prometheus.add('fomia', 'fomia_operation_duration_seconds_total', { operation: 'recipe_cook' }, time, 8)
    await runObservabilityRollup(at(NOW))
    const { data } = await runObservabilityRead({ query: 'operations', project: 'fomia' }, { kind: 'owner' }, NOW)
    expect(data.items).toMatchObject([{ operation: 'op.recipe_cook', label: 'Preparar receita', count: 40, ok: 36, errors: 4, errorRate: 0.1, averageMs: 200, p50: null }])
  })
})

describe('versões e entregas', () => {
  it('mostra o que cada troca trouxe e o que o rollback retirou', async () => {
    github.size = 4
    addTask(taskId(1), 'OPE-1')
    addTask(taskId(2), 'OPE-2')
    addDelivery(taskId(1), sha(2))
    addDelivery(taskId(2), sha(3), 'nandobfer/opex', 2)
    addOpexRelease('b1', sha(1), [NOW - 40 * HOUR, NOW - 10 * HOUR])
    addOpexRelease('b2', sha(4), [NOW - 20 * HOUR])
    await runObservabilityRollup(at(NOW))
    const { data } = await runObservabilityRead({ query: 'associations', project: 'opex' }, { kind: 'owner' }, NOW)
    expect(data.changes.map(({ release, state: status, rollback, added, removed }) => [release.id, status, rollback, added.map(({ code }) => code), removed.map(({ code }) => code)])).toEqual([
      ['b1', 'ok', true, [], ['OPE-1', 'OPE-2']],
      ['b2', 'ok', false, ['OPE-1', 'OPE-2'], []],
      ['b1', 'baseline', false, [], []],
    ])
  })

  it('falha do GitHub vira "não conferida" e só é repetida depois da espera', async () => {
    addOpexRelease('b1', sha(1), [NOW - 40 * HOUR])
    addOpexRelease('b2', sha(2), [NOW - 20 * HOUR])
    github.failure = new (GithubError as unknown as new (message: string) => Error)('GitHub indisponível')
    await runObservabilityRollup(at(NOW))
    const read = await runObservabilityRead({ query: 'overview', project: 'opex' }, { kind: 'owner' }, NOW)
    expect(read.data.changes[0]).toMatchObject({ state: 'unchecked', message: 'GitHub indisponível', added: [] })
    expect(read.gaps.map(({ kind }) => kind)).toContain('delivery')
    const tried = github.calls
    await runObservabilityRollup(at(NOW + 10 * MINUTE))
    expect(github.calls).toBe(tried)
    Object.assign(github, { failure: null, size: 2 })
    await runObservabilityRollup(at(NOW + HOUR))
    expect(db.diffs.docs.every(({ state: status }) => status === 'ok')).toBe(true)
  })

  it('projeto com deploy pelo Opex usa os deploys com sucesso', async () => {
    projectDoc('zaturno').environmentId = 'env1'
    const deploy = (commit: string | null, status: string, finishedAt: number) => db.deploys.docs.push({ _id: `x${finishedAt}`, environmentId: 'env1', kind: 'deploy', status, commit, version: '2.0.0', finishedAt: at(finishedAt) })
    deploy(sha(1), 'success', NOW - 9 * HOUR)
    deploy(sha(2), 'error', NOW - 8 * HOUR)
    github.size = 2
    await runObservabilityRollup(at(NOW))
    expect(db.releases.docs.filter(({ project }) => project === 'zaturno').map(({ releaseId, source }) => [releaseId, source])).toEqual([[sha(1).slice(0, 12), 'deploy']])
  })

  it('a primeira medição guarda a versão e não muda depois', async () => {
    addOpexRelease('b1', sha(1), [NOW - 40 * HOUR])
    addOpexRelease('b2', sha(2), [NOW - 20 * HOUR])
    github.size = 2
    addRollup(NOW - 19 * HOUR, { operation: 'tasks.list.read', buildId: 'b2' })
    prometheus.request(NOW - 30 * HOUR)
    prometheus.request(NOW - 5 * HOUR)
    await runObservabilityRollup(at(NOW))
    await runObservabilityRollup(at(NOW + HOUR))
    const first = Object.fromEntries(db.operations.docs.map(({ operation, firstReleaseId }) => [operation, firstReleaseId]))
    expect(first).toEqual({ 'tasks.list.read': 'b2', 'api.tasks': 'b1' })
  })
})
