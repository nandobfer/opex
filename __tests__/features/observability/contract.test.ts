import { calls } from '../../helpers/observability-mocks'
import { TelemetrySourceError } from '@nandobfer/integracoes/telemetria/integration/server'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as MCP } from '@/app/api/observability/mcp/route'
import { POST as READ } from '@/app/api/observability/read/route'
import { PUT as LINK } from '@/app/api/observability/links/route'
import type { ObservabilityReadInput } from '@/features/observability/schemas'
import { clearBehaviorCache } from '@/features/observability/server/behavior'
import { runObservabilityRollup } from '@/features/observability/server/consolidate'
import { runObservabilityRead } from '@/features/observability/server/contract'
import { issueObservabilityGrant, revokeObservabilityGrant, scopeOfAuthorization } from '@/features/observability/server/grants'
import { getPanelHealth } from '@/features/observability/server/health'
import { setOperationLink } from '@/features/observability/server/links'
import { clearLiveCache } from '@/features/observability/server/live'
import { getObservabilityOptions } from '@/features/observability/server/options'
import type { ObservabilityScope } from '@/features/observability/server/scope'
import { getTaskObservability } from '@/features/observability/server/task'
import type { EvidenceDto, SeriesDto } from '@/features/observability/types'
import { forgetFlushes } from '@/features/telemetry/server/flushes'
import { flushTelemetry } from '@/features/telemetry/server/store'
import { observabilityTools } from '@/features/opex-agent/server/tools/observability'
import { flushEvidence, recordEvidence } from '@/lib/telemetry/evidence'
import { telemetry } from '@/lib/telemetry/server'
import { addDelivery, addOpexRelease, addRollup, addTask, confirmFlush, DAY, db, github, HOUR, MINUTE, prometheus, resetObservability, sha, taskId } from '../../helpers/observability'

/** Contrato de leitura (D26), vínculos, ocorrências, concessões e MCP (OPE-276). */

const NOW = Date.parse('2026-12-24T12:00:00Z')
const iso = (time: number) => new Date(time).toISOString()
const owner: ObservabilityScope = { kind: 'owner' }
const read = <Q extends ObservabilityReadInput['query']>(input: Omit<ObservabilityReadInput, 'query'> & { query: Q }, scope = owner) => runObservabilityRead({ project: 'opex', ...input }, scope, NOW)
const link = (operation: string, task: string, state: 'confirmed' | 'rejected' | null) => setOperationLink({ project: 'opex', operation, taskId: task, state, origin: 'manual' }, 'dono', new Date(NOW))
const code = (expected: string) => expect.objectContaining({ code: expected })

const [T1, T2, T3, EPIC] = [taskId(1), taskId(2), taskId(3), taskId(9)] as [string, string, string, string]

/** b1 por 20 h; b2 trouxe OPE-1 e OPE-2, do épico OPE-9. */
async function seed(): Promise<void> {
  github.size = 3
  addTask(EPIC, 'OPE-9')
  addTask(T1, 'OPE-1', { epicId: EPIC })
  addTask(T2, 'OPE-2', { epicId: EPIC })
  addTask(T3, 'OPE-3')
  addDelivery(T1, sha(2))
  addDelivery(T2, sha(3), 'nandobfer/opex', 2)
  addOpexRelease('b1', sha(1), [NOW - 40 * HOUR])
  addOpexRelease('b2', sha(3), [NOW - 20 * HOUR])
  prometheus.oldest = NOW - 2 * DAY
  addRollup(NOW - 30 * HOUR, { operation: 'tasks.list.read', count: 100, buildId: 'b1' })
  addRollup(NOW - 10 * HOUR, { operation: 'tasks.list.read', count: 90, buildId: 'b2' })
  addRollup(NOW - 10 * HOUR, { operation: 'tasks.list.read', outcome: 'error', errorType: 'timeout', count: 10, buildId: 'b2' })
  addRollup(NOW - 9 * HOUR, { operation: 'tasks.list.filter', count: 30, buildId: 'b2' })
  prometheus.request(NOW - 9 * HOUR, { times: 50 })
  await runObservabilityRollup(new Date(NOW))
}

beforeEach(() => {
  resetObservability()
  clearLiveCache()
  clearBehaviorCache()
  for (const mock of [calls.publish, calls.audit, calls.log]) mock.mockClear()
  calls.session = null
})

describe('leitura', () => {
  it('a moldura traz unidade, janela, amostra por camada, cobertura e fontes', async () => {
    await seed()
    const result = await read({ query: 'overview', period: '24h' })
    expect(result).toMatchObject({
      project: 'opex',
      environment: 'production',
      unit: { duration: 'ms' },
      window: { from: iso(NOW - 24 * HOUR), to: iso(NOW), timeZone: 'America/Sao_Paulo' },
      sample: [{ layer: 'operation', count: 130, sampling: 1 }, { layer: 'request', count: 50 }],
      coverage: { state: 'ok' },
      approximate: true,
    })
    expect(result.sources.map(({ id, state }) => [id, state])).toEqual([['mongodb', 'ok'], ['prometheus', 'ok'], ['umami', 'ok'], ['github', 'ok']])
    // Ações do produto e chamadas HTTP nunca viram um total só.
    expect(result.data.totals.map(({ layer, current }) => [layer, current.count])).toEqual([['operation', 130], ['request', 50]])
  })

  it('a mesma pergunta tem o mesmo id na tela e no agente, em qualquer ordem dos filtros', async () => {
    await seed()
    const [a, b, c] = [await read({ query: 'operations', operations: ['api.tasks', 'tasks.list.read'] }), await read({ query: 'operations', environment: 'production', operations: ['tasks.list.read', 'api.tasks'] }, { kind: 'agent' }), await read({ query: 'operations' })]
    expect(a.evidenceId).toMatch(/^obs_[a-f0-9]{16}$/)
    expect(b).toMatchObject({ evidenceId: a.evidenceId, data: a.data })
    expect(c.evidenceId).not.toBe(a.evidenceId)
  })

  it('a série soma o mesmo que o total e marca a hora sem coleta', async () => {
    prometheus.down = [{ from: NOW - 5 * HOUR, to: NOW - 4 * HOUR }]
    await seed()
    const { data, window } = await read({ query: 'series', period: '24h' })
    expect(window.resolution).toBe('hour')
    const requests = data.layers.find(({ layer }) => layer === 'request')!
    expect(requests.points).toHaveLength(24)
    expect(requests.points.reduce((sum, { count }) => sum + count, 0)).toBe(50)
    const at = (hours: number) => requests.points.find((point) => point.at === iso(NOW - hours * HOUR))?.coverage
    expect([at(9), at(5), at(3)]).toEqual(['ok', 'uncollected', 'unused'])
  })

  it('compara versões pelo tempo em que cada uma esteve no ar', async () => {
    await seed()
    const { data } = await read({ query: 'compare', compareBy: 'release', a: 'b1', b: 'b2' })
    expect(data.a).toMatchObject({ releaseId: 'b1', from: iso(NOW - 40 * HOUR), to: iso(NOW - 20 * HOUR) })
    expect(data.items.find(({ operation }) => operation === 'tasks.list.read')).toMatchObject({ a: { errors: 0, attempts: 100 }, b: { errors: 10, attempts: 100 }, verdict: 'worse' })
    await expect(read({ query: 'compare', compareBy: 'release', a: 'b1', b: 'b2', period: '24h', from: iso(NOW - 10 * HOUR), to: iso(NOW) })).rejects.toEqual(code('RELEASE_OUT_OF_RANGE'))
  })

  it('as consultas do próprio painel ficam fora dos totais e aparecem na saúde', async () => {
    await seed()
    addRollup(NOW - 3 * HOUR, { operation: 'observability.projects.read', count: 77 })
    addRollup(NOW - 3 * HOUR, { operation: 'observability.series.read', count: 2, bucket: 6 })
    const { data } = await read({ query: 'operations' })
    expect(data.items.map(({ operation }) => operation).sort()).toEqual(['api.tasks', 'tasks.list.filter', 'tasks.list.read'])
    // Uma linha por tipo de consulta: a cara não some na média das leves.
    expect(await getPanelHealth('opex', NOW)).toMatchObject({ reads: [{ query: 'projects', stats: { count: 77 } }, { query: 'series', stats: { count: 2 } }], association: { operations: 3, linked: 0 }, consolidatedUntil: iso(NOW - HOUR) })
  })

  it('cada tipo de consulta é medido com a própria operação', async () => {
    await seed()
    const measure = vi.spyOn(telemetry, 'measure')
    for (const query of ['projects', 'overview', 'series', 'operations', 'compare', 'evidence', 'associations'] as const) await read({ query })
    const names = measure.mock.calls.map(([name]) => name)
    measure.mockRestore()
    expect(names).toEqual(['projects', 'overview', 'series', 'operations', 'compare', 'evidence', 'associations'].map((query) => `observability.${query}.read`))
  })

  it('um fim no meio de uma hora já fechada não traz o que veio depois dele', async () => {
    await seed()
    prometheus.request(NOW - 4 * HOUR + 50 * MINUTE, { times: 7 })
    await runObservabilityRollup(new Date(NOW))
    db.hours.docs.length = 0
    db.states.docs.length = 0
    await runObservabilityRollup(new Date(NOW))
    const until = NOW - 4 * HOUR + 15 * MINUTE
    const cut = await read({ query: 'operations', operations: ['api.tasks'], from: iso(NOW - 6 * HOUR), to: iso(until) })
    expect(cut.data.items).toEqual([])
    // A janela diz o que entrou, e o que ficou de fora aparece como lacuna.
    expect(cut.window.to).toBe(iso(NOW - 4 * HOUR))
    expect(cut.gaps).toContainEqual(expect.objectContaining({ kind: 'limit', message: expect.stringContaining('ficou de fora') }))
    expect((await read({ query: 'operations', operations: ['api.tasks'], from: iso(NOW - 6 * HOUR), to: iso(NOW - 3 * HOUR) })).data.items).toMatchObject([{ count: 7 }])
  })

  it('um começo no meio da hora não traz o que veio antes dele', async () => {
    prometheus.request(NOW - 4 * HOUR + 15 * MINUTE, { result: 'server', times: 3 })
    prometheus.request(NOW - 3 * HOUR + 5 * MINUTE, { times: 2 })
    await seed()
    const [from, to] = [iso(NOW - 4 * HOUR + 45 * MINUTE), iso(NOW - 2 * HOUR)]
    const cut = await read({ query: 'operations', operations: ['api.tasks'], from, to })
    expect(cut).toMatchObject({ window: { from: iso(NOW - 3 * HOUR), to }, data: { items: [{ count: 2, errors: 0 }] } })
    expect(cut.gaps).toEqual([expect.objectContaining({ kind: 'limit', message: expect.stringContaining('ficou de fora') })])
    // O período relativo começa numa hora cheia: nada fica de fora.
    expect((await read({ query: 'operations', period: '24h' })).gaps.filter(({ kind }) => kind === 'limit')).toEqual([])
  })

  it('sem nenhuma hora cheia, avisa em vez de somar o que está fora; as ocorrências seguem exatas', async () => {
    await seed()
    const [from, until] = [NOW - HOUR, NOW - HOUR + 20 * MINUTE]
    prometheus.request(from + 35 * MINUTE, { times: 9 })
    for (const [minute, ref] of [[10, 'dentro00'], [35, 'depois00']] as const) recordEvidence({ operation: 'api.tasks', durationMs: 90, errorType: 'server', status: 500, ref, at: from + minute * MINUTE })
    await flushEvidence()
    for (const doc of db.evidence.docs) doc.environment = 'production'
    const interval = { from: iso(from), to: iso(until) }
    for (const query of ['overview', 'series', 'operations', 'compare'] as const) {
      expect(await read({ query, ...interval })).toMatchObject({ window: interval, sample: [], coverage: { state: 'unknown' }, gaps: [{ kind: 'no_full_hour' }] })
    }
    expect((await read({ query: 'evidence', ...interval })).data.items.map(({ ref }) => ref)).toEqual(['dentro00'])
  })

  it('cada ponto da série diz até onde foi medido, e as ocorrências desse trecho não passam dele', async () => {
    await seed()
    const late = NOW + 20 * MINUTE + 45_000
    const at = (seconds: number) => NOW + 20 * MINUTE + seconds * 1_000
    addRollup(NOW, { operation: 'tasks.list.read', count: 3, buildId: 'b2', lastAt: at(30) })
    confirmFlush(at(30))
    prometheus.request(at(-60), { result: 'server', times: 2 })
    prometheus.request(at(20), { result: 'server' })
    for (const [seconds, ref] of [[-60, 'medida00'], [20, 'depois00']] as const) recordEvidence({ operation: 'api.tasks', durationMs: 90, errorType: 'server', status: 500, ref, at: at(seconds) })
    await flushEvidence()
    for (const doc of db.evidence.docs) doc.environment = 'production'
    const ask = (query: 'series' | 'evidence', now: number, extra: object = {}) => runObservabilityRead({ query, project: 'opex', ...extra } as ObservabilityReadInput & { query: typeof query }, owner, now)
    const points = async (now: number) => Object.fromEntries(((await ask('series', now, { period: '24h' })).data as SeriesDto).layers.map(({ layer, points: list }) => [layer, list]))
    const { request, operation } = await points(late)
    // O Prometheus é lido até o último minuto inteiro; o SDK, até a última gravação confirmada.
    expect(request!.at(-1)).toMatchObject({ at: iso(NOW), until: iso(at(0)), errors: 2 })
    expect(operation!.at(-1)).toMatchObject({ at: iso(NOW), until: iso(at(30)), count: 3 })
    expect(request!.at(-2)).toMatchObject({ at: iso(NOW - HOUR), until: iso(NOW) })
    const { at: from, until: to } = request!.at(-1)!
    expect(((await ask('evidence', late, { from, to })).data as EvidenceDto).items.map(({ ref }) => ref)).toEqual(['medida00'])
    // A leitura guardada do Prometheus continua com o corte de quando foi feita.
    expect((await points(late + 20_000)).request!.at(-1)).toMatchObject({ until: iso(at(0)), errors: 2 })
  })

  it('sem nada lido ainda, o ponto termina onde começa', async () => {
    await seed()
    confirmFlush(NOW)
    const last = async (now: number) => (await runObservabilityRead({ query: 'series', project: 'opex', period: '24h' }, owner, now)).data.layers.map(({ layer, points }) => [layer, points.at(-1)!.at, points.at(-1)!.until])
    // Um trecho com menos de duas coletas não é consultado, e o SDK só confirmou até a hora cheia.
    expect(await last(NOW + 50_000)).toEqual([['operation', iso(NOW), iso(NOW)], ['request', iso(NOW), iso(NOW)]])
    clearLiveCache()
    prometheus.failure = new TelemetrySourceError('transport', 'O Prometheus não respondeu')
    expect(await last(NOW + 20 * MINUTE)).toEqual([['operation', iso(NOW), iso(NOW)], ['request', iso(NOW), iso(NOW)]])
  })

  describe('gravação dos contadores do SDK com falha', () => {
    const at = (minute: number) => NOW + minute * MINUTE
    const ask = <Q extends ObservabilityReadInput['query']>(query: Q, extra: object = {}, now = at(20)) => runObservabilityRead({ query, project: 'opex', ...extra } as ObservabilityReadInput & { query: Q }, owner, now)
    const lastPoint = async () => {
      const { data, gaps } = await ask('series', { period: '24h' })
      const points = Object.fromEntries((data as SeriesDto).layers.map(({ layer, points: list }) => [layer, list.at(-1)!]))
      return { operation: points.operation!, request: points.request!, gaps }
    }

    it('o corte fica na última gravação confirmada, e a ocorrência já salva não entra no trecho do ponto', async () => {
      await seed()
      addRollup(NOW, { operation: 'tasks.list.read', count: 3, buildId: 'b2', lastAt: at(15) })
      confirmFlush(at(15))
      // A falha das 14h18 está em Evidências, mas o contador dela voltou para a memória.
      for (const [minute, ref] of [[10, 'gravada0'], [18, 'pendente']] as const) recordEvidence({ operation: 'tasks.list.read', durationMs: 90, errorType: 'server', ref, at: at(minute) })
      await flushEvidence()
      for (const doc of db.evidence.docs) doc.environment = 'production'
      const { operation, request, gaps } = await lastPoint()
      expect(operation).toMatchObject({ at: iso(NOW), until: iso(at(15)), count: 3, coverage: 'partial' })
      const { data } = await ask('evidence', { from: operation.at, to: operation.until })
      expect((data as EvidenceDto).items.map(({ ref }) => ref)).toEqual(['gravada0'])
      expect(gaps).toEqual([expect.objectContaining({ kind: 'coverage' }), expect.objectContaining({ kind: 'coverage', message: 'As ações do produto só têm gravação confirmada até 24/12, 09:15: o que veio depois pode faltar nos números.' })])
      // As chamadas HTTP vêm do Prometheus: a falha do SDK não as afeta.
      expect(request).toMatchObject({ until: iso(at(20)), coverage: 'unused' })
    })

    it('gravação parcial: o ponto conta o que veio depois do corte, então é parcial e não abre um intervalo que o omitiria', async () => {
      await seed()
      // A falha das 14h18 entrou nos contadores; a gravação de outra operação, no mesmo lote, não.
      addRollup(NOW, { operation: 'tasks.list.read', outcome: 'error', errorType: 'server', buildId: 'b2', lastAt: at(19) })
      addRollup(NOW, { operation: 'tasks.list.open', count: 2, buildId: 'b2', lastAt: at(15) })
      recordEvidence({ operation: 'tasks.list.read', durationMs: 90, errorType: 'server', ref: 'parcial0', at: at(18) })
      await flushEvidence()
      for (const doc of db.evidence.docs) doc.environment = 'production'
      confirmFlush(at(15))
      const last = async (operation: string) => {
        const { data, gaps } = await ask('series', { period: '24h', operations: [operation] })
        return { point: (data as SeriesDto).layers.find(({ layer }) => layer === 'operation')!.points.at(-1)!, gaps }
      }
      const { point, gaps } = await last('tasks.list.read')
      expect(point).toMatchObject({ until: iso(at(15)), errors: 1, coverage: 'partial', beyondCut: true })
      expect(gaps.map(({ message }) => message).join()).toContain('só têm gravação confirmada até')
      // O intervalo até o corte omitiria a falha contada: por isso a tela não o abre.
      expect(((await ask('evidence', { from: point.at, to: point.until })).data as EvidenceDto).total).toBe(0)
      expect((await last('tasks.list.open')).point).toMatchObject({ until: iso(at(15)), count: 2, beyondCut: false })
      // Gravado o resto, o ponto e o detalhe voltam a bater.
      confirmFlush(at(20))
      const saved = (await last('tasks.list.read')).point
      expect(saved).toMatchObject({ until: iso(at(20)), errors: 1, beyondCut: false })
      expect(((await ask('evidence', { from: saved.at, to: saved.until })).data as EvidenceDto).total).toBe(1)
    })

    it('gravação parcial recente é sinalizada mesmo com menos de 1 min de atraso', async () => {
      await seed()
      addRollup(NOW, { operation: 'tasks.list.read', buildId: 'b2', lastAt: at(20) - 5_000 })
      confirmFlush(at(20) - 20_000)
      expect(await lastPoint()).toMatchObject({ operation: { beyondCut: true, coverage: 'partial' }, gaps: [{ kind: 'coverage' }, { kind: 'coverage' }] })
    })

    it('contadores perdidos num reinício: o corte volta a avançar, mas o trecho continua sinalizado no gráfico e no detalhe', async () => {
      const environment = 'development'
      confirmFlush(null, environment)
      telemetry.drain()
      telemetry.configure({ enabled: true, sampleRate: 1 })
      forgetFlushes()
      try {
        await flushTelemetry(new Date(at(15)), new Date(NOW))
        telemetry.start('tasks.list.read').error('server')
        await flushEvidence()
        // O SDK usa o relógio real: a ocorrência passa para as 14h18 do cenário.
        expect(db.evidence.docs).toHaveLength(1)
        Object.assign(db.evidence.docs[0]!, { at: new Date(at(18)), hour: new Date(NOW) })
        const write = vi.spyOn(db.rollups, 'bulkWrite').mockRejectedValueOnce(new Error('sem banco'))
        await expect(flushTelemetry(new Date(at(18)), new Date(NOW))).rejects.toThrow('sem banco')
        write.mockRestore()
        // O processo termina com o contador na memória; o novo começa vazio.
        expect(telemetry.drain().rollups).toHaveLength(1)
        forgetFlushes()
        await flushTelemetry(new Date(at(20)), new Date(at(20)))
      } finally {
        telemetry.configure({ enabled: false, sampleRate: 1 })
      }
      const { data, gaps } = await ask('series', { environment, period: '24h' }, at(20))
      const point = (data as SeriesDto).layers[0]!.points.at(-1)!
      expect(point).toMatchObject({ until: iso(at(20)), count: 0, coverage: 'unknown' })
      const lost = expect.objectContaining({ message: 'As ações do produto podem faltar nos números de 24/12, 09:15 a 24/12, 09:20: o processo reiniciou sem confirmar a gravação.' })
      expect(gaps).toContainEqual(lost)
      const detail = await ask('evidence', { environment, from: point.at, to: point.until })
      expect((detail.data as EvidenceDto).total).toBe(1)
      expect(detail.gaps).toContainEqual(lost)
      expect((await ask('evidence', { environment, from: iso(NOW), to: iso(at(15)) })).gaps).toEqual([])
    })

    it('com medições no ponto, a perda deixa a coleta parcial; as outras horas não mudam', async () => {
      await seed()
      confirmFlush(at(20))
      db.losses.docs.push({ _id: 'perda', environment: 'production', from: new Date(NOW - 30 * MINUTE), to: new Date(NOW - 20 * MINUTE) })
      addRollup(NOW - HOUR, { operation: 'tasks.list.read', count: 3, buildId: 'b2' })
      addRollup(NOW, { operation: 'tasks.list.read', count: 3, buildId: 'b2' })
      const { data } = await ask('series', { period: '24h' })
      expect((data as SeriesDto).layers.find(({ layer }) => layer === 'operation')!.points.slice(-2).map(({ coverage }) => coverage)).toEqual(['partial', 'ok'])
    })

    it('com a gravação em dia, nada é sinalizado, mesmo sem uso; um período anterior à falha também não', async () => {
      await seed()
      confirmFlush(at(20) - 15_000)
      expect(await lastPoint()).toMatchObject({ operation: { until: iso(at(20) - 15_000), count: 0, coverage: 'unused' }, gaps: [] })
      confirmFlush(NOW - HOUR)
      expect((await ask('operations', { from: iso(NOW - 12 * HOUR), to: iso(NOW - HOUR) })).gaps).toEqual([])
      expect((await ask('operations', { period: '24h' })).coverage.state).toBe('partial')
    })

    it('na comparação entre versões, só o lado com medições pendentes fica parcial', async () => {
      await seed()
      confirmFlush(NOW - HOUR)
      const { data } = await ask('compare', { compareBy: 'release', a: 'b1', b: 'b2' }, NOW)
      expect(data).toMatchObject({ a: { coverage: { state: 'ok' } }, b: { coverage: { state: 'partial' } } })
    })

    it('sem registro do corte, vale a última gravação conhecida; sem nenhuma, nada é dado como medido', async () => {
      await seed()
      addRollup(NOW, { operation: 'tasks.list.read', count: 3, buildId: 'b2', lastAt: at(12) })
      confirmFlush(null)
      expect((await lastPoint()).operation).toMatchObject({ until: iso(at(12)) })
      confirmFlush(null, 'preview')
      const { data, gaps } = await ask('series', { environment: 'preview' })
      expect((data as SeriesDto).layers[0]!.points.at(-1)).toMatchObject({ at: iso(NOW), until: iso(NOW), coverage: 'unknown' })
      expect(gaps.map(({ message }) => message).join()).toContain('ainda não têm gravação confirmada neste ambiente')
    })
  })

  it('entre períodos, o filtro de versão vale nos dois lados', async () => {
    await seed()
    const sides = async (releases?: string[]) => {
      const item = (await read({ query: 'compare', period: '24h', operations: ['tasks.list.read'], releases })).data.items[0]
      return [item?.a.count, item?.b.count]
    }
    expect(await sides()).toEqual([100, 100])
    expect(await sides(['b1'])).toEqual([100, 0])
    expect(await sides(['b2'])).toEqual([0, 100])
  })

  it('na prévia não há alvo: a cobertura é desconhecida, não zero', async () => {
    addRollup(NOW - 3 * HOUR, { environment: 'preview', count: 4 })
    expect(await read({ query: 'operations', environment: 'preview' })).toMatchObject({ coverage: { state: 'ok', ratio: null }, data: { total: 1 } })
    expect((await read({ query: 'operations', environment: 'development' })).coverage.state).toBe('unknown')
  })

  it('recusa projeto desconhecido e período largo demais', async () => {
    await expect(read({ query: 'overview', project: 'outro' })).rejects.toEqual(code('UNKNOWN_PROJECT'))
    await expect(read({ query: 'overview', period: '400d' }, { kind: 'agent' })).rejects.toEqual(code('RANGE_TOO_WIDE'))
    await expect(read({ query: 'series', period: '90d', resolution: 'hour' })).rejects.toEqual(code('RANGE_TOO_WIDE'))
    await expect(read({ query: 'overview', from: iso(NOW + HOUR), to: iso(NOW + 2 * HOUR) })).rejects.toEqual(code('INVALID_RANGE'))
  })
})

describe('vínculos', () => {
  it('hipótese não entra em total nenhum; confirmada, conta só nas versões da entrega', async () => {
    await seed()
    const { data } = await read({ query: 'associations' })
    expect(data.items.map(({ operation, task, state }) => [operation, task.code, state])).toEqual([
      ['api.tasks', 'OPE-1', 'hypothesis'],
      ['api.tasks', 'OPE-2', 'hypothesis'],
      ['tasks.list.filter', 'OPE-1', 'hypothesis'],
      ['tasks.list.filter', 'OPE-2', 'hypothesis'],
    ])
    expect(data.items[0]!.reason).toContain('Outras 1 entregas vieram na mesma versão')
    const before = await read({ query: 'operations', tasks: [T1] })
    expect(before.data.total).toBe(0)
    expect(before.gaps.map(({ message }) => message).join()).toContain('Sem operação confirmada em OPE-1')
    await link('tasks.list.read', T1, 'confirmed')
    // A operação já existia na versão anterior; as 100 medições de lá não são da entrega.
    expect((await read({ query: 'operations', tasks: [T1] })).data.items).toMatchObject([{ operation: 'tasks.list.read', count: 100, errors: 10 }])
  })

  it('devolve uma página por vez, com as decisões recentes de cada vínculo', async () => {
    await seed()
    const ids = Array.from({ length: 60 }, (_, index) => taskId(100 + index))
    ids.forEach((id, index) => addTask(id, `OPE-${100 + index}`))
    for (const id of ids) await link('tasks.list.read', id, 'confirmed')
    for (let index = 0; index < 8; index++) for (const state of ['rejected', 'confirmed'] as const) await link('tasks.list.read', ids[0]!, state)
    const page = async (number?: number) => (await read({ query: 'associations', operations: ['tasks.list.read'], page: number })).data
    const loaded: Record<string, unknown>[] = []
    const find = db.links.find
    db.links.find = (...args) => {
      const chain = find(...args)
      const lean = chain.lean
      chain.lean = async () => {
        const docs = await lean()
        loaded.push(...docs)
        return docs
      }
      return chain
    }
    const first = await page()
    db.links.find = find
    // O corte é no banco: nem os outros vínculos nem o resto do histórico são lidos.
    expect(loaded).toHaveLength(50)
    expect(Math.max(...loaded.map(({ history }) => (history as unknown[]).length))).toBe(10)
    const second = await page(2)
    expect([first.items.length, first.total, first.page, second.items.length, second.page]).toEqual([50, 60, 1, 10, 2])
    expect(new Set([...first.items, ...second.items].map(({ task }) => task.id)).size).toBe(60)
    const changed = [...first.items, ...second.items].find(({ task }) => task.id === ids[0])!
    expect([changed.history.length, changed.history.at(-1)?.action]).toEqual([10, 'confirmed'])
  })

  it('uma página que junta hipóteses e decisões não repete nem pula nenhuma', async () => {
    await seed()
    const ids = Array.from({ length: 58 }, (_, index) => taskId(100 + index))
    ids.forEach((id, index) => addTask(id, `OPE-${100 + index}`))
    for (const [index, id] of ids.entries()) await link('tasks.list.read', id, index < 3 ? 'rejected' : 'confirmed')
    // Tarefa removida não conta nem ocupa lugar.
    await link('tasks.list.read', T3, 'confirmed')
    db.tasks.docs.splice(db.tasks.docs.findIndex(({ _id }) => _id === T3), 1)
    const pages = [(await read({ query: 'associations' })).data, (await read({ query: 'associations', page: 2 })).data]
    expect(pages.map(({ items, total }) => [items.length, total])).toEqual([[50, 62], [12, 62]])
    const items = pages.flatMap((page) => page.items)
    expect(new Set(items.map(({ operation, task }) => `${operation}|${task.id}`)).size).toBe(62)
    expect(items.map(({ state }) => state)).toEqual([...Array(4).fill('hypothesis'), ...Array(55).fill('confirmed'), ...Array(3).fill('rejected')])
  })

  it('com muitos pares já decididos, só a página sai do banco', async () => {
    // b2 trouxe 30 entregas e estreou 40 operações: 1.200 pares, metade já decidida.
    const ids = Array.from({ length: 28 }, (_, index) => taskId(200 + index))
    ids.forEach((id, index) => {
      addTask(id, `OPE-${200 + index}`)
      addDelivery(id, sha(3), 'nandobfer/opex', 200 + index)
    })
    await seed()
    for (let index = 0; index < 38; index++) db.operations.docs.push({ _id: `opex|production|api.nova${index}`, project: 'opex', environment: 'production', operation: `api.nova${index}`, firstReleaseId: 'b2' })
    const tasks = [T1, T2, ...ids]
    const operations = db.operations.docs.filter(({ firstReleaseId }) => firstReleaseId === 'b2').map(({ operation }) => String(operation))
    expect([tasks.length, operations.length]).toEqual([30, 40])
    for (const operation of operations) for (const id of tasks.slice(0, 15)) db.links.docs.push({ _id: `opex|${operation}|${id}`, project: 'opex', operation, taskId: id, state: id === T1 ? 'rejected' : 'confirmed', origin: 'manual', validFrom: null, history: [] })
    let loaded = 0
    const count = <T extends unknown[]>(docs: T) => {
      loaded += docs.length
      return docs
    }
    const { find } = db.links
    const { aggregate } = db.operations
    db.links.find = (...args) => {
      const chain = find(...args)
      const lean = chain.lean
      chain.lean = async () => count(await lean())
      return chain
    }
    db.operations.aggregate = async (pipeline) => {
      const result = await aggregate(pipeline)
      count(result[0]!.items as unknown[])
      return result
    }
    const seen: string[] = []
    const states: string[] = []
    for (let page = 1; page <= 24; page++) {
      loaded = 0
      const { items, total } = (await read({ query: 'associations', page })).data
      expect([items.length, total]).toEqual([50, 1_200])
      expect(loaded).toBeLessThanOrEqual(50)
      seen.push(...items.map(({ operation, task }) => `${operation} ${task.id}`))
      states.push(...items.map(({ state }) => state))
    }
    Object.assign(db.links, { find })
    Object.assign(db.operations, { aggregate })
    expect(new Set(seen).size).toBe(1_200)
    expect(states).toEqual([...Array(600).fill('hypothesis'), ...Array(560).fill('confirmed'), ...Array(40).fill('rejected')])
    expect(seen.slice(0, 600)).toEqual([...seen.slice(0, 600)].sort())
    // O filtro não muda quantas entregas concorrem pela operação.
    expect((await read({ query: 'associations', operations: ['api.nova0'], tasks: [ids[27]!] })).data).toMatchObject({ total: 1, items: [{ state: 'hypothesis', reason: expect.stringContaining('Outras 29 entregas') }] })
  })

  it('hipótese só nasce na versão que trouxe a entrega', async () => {
    await seed()
    // Estreias na b1 (a primeira conhecida) e antes dela não apontam entrega nenhuma.
    for (const [operation, firstReleaseId] of [['api.antiga', 'b1'], ['api.anterior', null]] as const) db.operations.docs.push({ _id: operation, project: 'opex', environment: 'production', operation, firstReleaseId })
    expect((await read({ query: 'associations', operations: ['api.antiga', 'api.anterior', 'tasks.list.read'] })).data).toMatchObject({ items: [], total: 0 })
    expect((await read({ query: 'associations', operations: ['api.tasks'], releases: ['b1'] })).data.total).toBe(0)
  })

  it('operação dividida por duas entregas do épico conta uma vez', async () => {
    await seed()
    await link('tasks.list.read', T1, 'confirmed')
    await link('tasks.list.read', T2, 'confirmed')
    expect((await read({ query: 'operations', epics: [EPIC] })).data.items).toMatchObject([{ operation: 'tasks.list.read', count: 100 }])
    expect((await read({ query: 'operations', tasks: [T3], epics: [EPIC] })).data.total).toBe(0)
  })

  it('recusada não volta como hipótese; desfeita, volta com o histórico', async () => {
    await seed()
    await link('api.tasks', T1, 'rejected')
    const states = async () => (await read({ query: 'associations', operations: ['api.tasks'], tasks: [T1] })).data.items.map(({ state, history }) => [state, history.map(({ action }) => action)])
    expect(await states()).toEqual([['rejected', ['rejected']]])
    await link('api.tasks', T1, null)
    expect(await states()).toEqual([['hypothesis', ['rejected', 'removed']]])
  })

  it('grava auditoria e evento, e repetir a mesma decisão não grava de novo', async () => {
    await seed()
    calls.publish.mockClear()
    await link('api.tasks', T1, 'confirmed')
    await link('api.tasks', T1, 'confirmed')
    expect(calls.audit).toHaveBeenCalledTimes(1)
    expect(calls.audit).toHaveBeenCalledWith(expect.objectContaining({ entidade: 'OperationLink', acao: 'CRIAR', depois: { projeto: 'opex', operacao: 'api.tasks', tarefa: 'OPE-1', estado: 'confirmed' } }))
    expect(calls.publish.mock.calls).toEqual([['observability-updated', { project: 'opex', part: 'links' }]])
  })

  it('recusa operação inexistente, do próprio painel e tarefa removida', async () => {
    await seed()
    await expect(link('nao.existe', T1, 'confirmed')).rejects.toEqual(code('UNKNOWN_OPERATION'))
    await expect(link('observability.series.read', T1, 'confirmed')).rejects.toEqual(code('UNKNOWN_OPERATION'))
    await expect(link('api.tasks', taskId(77), 'confirmed')).rejects.toEqual(code('TASK_NOT_FOUND'))
  })

  it('a tarefa mostra as versões da entrega e as opções trazem só o que existe', async () => {
    await seed()
    await link('tasks.list.read', T1, 'confirmed')
    const { projects } = await getTaskObservability(T1)
    expect(projects).toMatchObject([{ id: 'opex', state: 'ok', releases: [{ id: 'b2' }], confirmed: [{ operation: 'tasks.list.read' }] }])
    expect((await getTaskObservability(T3)).projects).toEqual([])
    const options = await getObservabilityOptions('opex', 'production')
    expect(options.tasks.map(({ value }) => value)).toEqual([T2, T1])
    expect(options.epics.map(({ value }) => value)).toEqual([EPIC])
    expect(options.operations.some(({ value }) => value.startsWith('observability.'))).toBe(false)
  })
})

describe('ocorrências', () => {
  it('guarda só valores fechados, filtra por entrega e avisa projeto sem a lista', async () => {
    await seed()
    recordEvidence({ operation: 'tasks.list.read', durationMs: 90, errorType: 'timeout', releaseId: 'b2', at: NOW - HOUR })
    recordEvidence({ operation: 'api.other', durationMs: 4_000, errorType: null, status: 200, ref: 'abcd1234', releaseId: 'b2', at: NOW - 2 * HOUR })
    recordEvidence({ operation: 'api.other', durationMs: 80, errorType: null, at: NOW - 2 * HOUR })
    await flushEvidence()
    for (const doc of db.evidence.docs) doc.environment = 'production'
    expect(Object.keys(db.evidence.docs[0]!).sort()).toEqual(['_id', 'at', 'createdAt', 'durationMs', 'environment', 'errorType', 'expiresAt', 'hour', 'kind', 'operation', 'project', 'ref', 'releaseId', 'status', 'updatedAt'])
    const all = await read({ query: 'evidence' })
    expect(all.data.items.map(({ operation, kind, ref, errorLabel }) => [operation, kind, ref, errorLabel])).toEqual([['tasks.list.read', 'error', null, 'Tempo esgotado'], ['api.other', 'slow', 'abcd1234', null]])
    await link('tasks.list.read', T1, 'confirmed')
    expect((await read({ query: 'evidence', tasks: [T1] })).data.total).toBe(1)
    expect((await read({ query: 'evidence', kind: 'slow' })).data.total).toBe(1)
    expect((await read({ query: 'evidence', project: 'zaturno' })).gaps).toMatchObject([{ kind: 'unsupported' }])
  })

  it('uma rajada respeita o limite da hora e não deixa os 4xx tomarem o lugar das falhas', async () => {
    for (let index = 0; index < 300; index++) recordEvidence({ operation: 'api.tasks', durationMs: 5, errorType: 'client', status: 404, at: NOW })
    for (let index = 0; index < 60; index++) recordEvidence({ operation: 'api.tasks', durationMs: 5, errorType: 'server', status: 500, at: NOW })
    await flushEvidence()
    const count = (type: string) => db.evidence.docs.filter(({ errorType }) => errorType === type).length
    expect([count('server'), count('client')]).toEqual([60, 100])
    for (let index = 0; index < 300; index++) recordEvidence({ operation: 'api.tasks', durationMs: 5, errorType: 'server', status: 500, at: NOW })
    await flushEvidence()
    expect(db.evidence.docs).toHaveLength(200)
  })
})

describe('acesso', () => {
  const issue = (change: object = {}) => issueObservabilityGrant({ projects: ['opex'], environments: ['production'], from: iso(NOW - 2 * DAY), to: iso(NOW), ttlMinutes: 60, issuedBy: 'prognostico', ...change })
  const mcp = async (authorization: string | null, body: unknown) => {
    const response = await MCP(new NextRequest('http://opex.local/api/observability/mcp', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) } }), { params: Promise.resolve({}) })
    return { status: response.status, body: await response.json() }
  }
  const call = (args: object, name = 'read_observability') => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })

  it('a rota e o vínculo são só do dono', async () => {
    const request = (method: string, body: object) => new NextRequest('http://opex.local/api', { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
    const context = { params: Promise.resolve({}) }
    expect((await READ(request('POST', { query: 'projects' }), context)).status).toBe(401)
    expect((await LINK(request('PUT', {}), context)).status).toBe(401)
    calls.session = { kind: 'admin' }
    expect((await READ(request('POST', { query: 'projects' }), context)).status).toBe(200)
    expect((await READ(request('POST', { query: 'overview', project: 'opex', promql: 'up' }), context)).status).toBe(400)
  })

  it('os agentes só têm a ferramenta de leitura, e o escopo não vem da entrada', () => {
    expect(observabilityTools.map(({ name, risk }) => [name, risk])).toEqual([['read_observability', 'read']])
    expect(observabilityTools[0]!.input.safeParse({ query: 'projects', scope: { kind: 'owner' } }).success).toBe(false)
  })

  it('guarda só o hash do segredo e não o registra em lugar nenhum', async () => {
    const { token } = await issue()
    const secret = token.split('.')[1]!
    expect(JSON.stringify([db.grants.docs, calls.audit.mock.calls, calls.log.mock.calls])).not.toContain(secret)
  })

  it('sem segredo, com segredo errado, vencido ou revogado: 401', async () => {
    const { id, token } = await issue()
    const bearer = `Bearer ${token}`
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
    expect((await mcp(null, list)).status).toBe(401)
    expect((await mcp(`${bearer.slice(0, -4)}xxxx`, list)).status).toBe(401)
    expect(await scopeOfAuthorization(bearer, Date.now() + 61 * 60_000)).toBeNull()
    const listed = await mcp(bearer, list)
    expect(listed.body.result.tools.map(({ name }: { name: string }) => name)).toEqual(['read_observability'])
    expect(await revokeObservabilityGrant(id, 'dono')).toBe(true)
    expect((await mcp(bearer, list)).status).toBe(401)
  })

  it('pedido fora do escopo é recusado, nunca reduzido em silêncio', async () => {
    await seed()
    const scope = (await scopeOfAuthorization(`Bearer ${(await issue({ from: iso(NOW - 12 * HOUR) })).token}`))!
    await expect(read({ query: 'overview', project: 'zaturno' }, scope)).rejects.toEqual(code('OUT_OF_SCOPE'))
    await expect(read({ query: 'overview', project: 'segredo' }, scope)).rejects.toEqual(code('OUT_OF_SCOPE'))
    await expect(read({ query: 'overview', environment: 'preview' }, scope)).rejects.toEqual(code('OUT_OF_SCOPE'))
    await expect(read({ query: 'overview', period: '7d' }, scope)).rejects.toEqual(code('OUT_OF_SCOPE'))
    await expect(read({ query: 'compare' }, scope)).rejects.toEqual(code('OUT_OF_SCOPE'))
    const allowed = await read({ query: 'overview' }, scope)
    expect(allowed.data.totals[0]).toMatchObject({ current: { count: 130 }, previous: { count: 0 } })
    expect(allowed.gaps.map(({ message }) => message)).toContain('O período anterior está fora do acesso: sem comparação.')
    expect((await read({ query: 'projects', project: undefined }, scope)).data.map(({ id }) => id)).toEqual(['opex'])
  })

  it('uma concessão que começa no meio da hora não lê nada de antes dela', async () => {
    await seed()
    const from = NOW - 2 * HOUR + 45 * MINUTE
    for (const [at, ref] of [[from - 30 * MINUTE, 'antes000'], [from + 5 * MINUTE, 'depois00']] as const) recordEvidence({ operation: 'api.tasks', durationMs: 90, errorType: 'server', status: 500, ref, at })
    await flushEvidence()
    for (const doc of db.evidence.docs) doc.environment = 'production'
    addRollup(NOW - 2 * HOUR, { operation: 'tasks.list.read', count: 9, buildId: 'b2' })
    addRollup(NOW - HOUR, { operation: 'tasks.list.read', count: 4, buildId: 'b2' })
    const scope = (await scopeOfAuthorization(`Bearer ${(await issue({ from: iso(from) })).token}`))!
    await expect(read({ query: 'evidence', from: iso(NOW - 2 * HOUR), to: iso(NOW) }, scope)).rejects.toEqual(code('OUT_OF_SCOPE'))
    await expect(read({ query: 'overview', from: iso(from - MINUTE), to: iso(NOW) }, scope)).rejects.toEqual(code('OUT_OF_SCOPE'))
    expect((await read({ query: 'evidence' }, scope)).data.items.map(({ ref }) => ref)).toEqual(['depois00'])
    // Os totais por hora só trazem a hora inteira dentro do acesso.
    const totals = await read({ query: 'operations', operations: ['tasks.list.read'] }, scope)
    expect(totals).toMatchObject({ window: { from: iso(NOW - HOUR) }, data: { items: [{ count: 4 }] } })
    expect(totals.gaps.map(({ message }) => message).join()).toContain('ficou de fora')
  })

  it('a lacuna de gravação não revela horários de fora da concessão', async () => {
    await seed()
    const at = (minute: number) => NOW - HOUR + minute * MINUTE
    const lost = (from: number, to: number) => db.losses.docs.push({ _id: `perda-${from}`, environment: 'production', from: new Date(from), to: new Date(to) })
    const bearer = `Bearer ${(await issue({ from: iso(at(17)), to: iso(at(19)) })).token}`
    const gaps = async () => {
      const { body } = await mcp(bearer, call({ query: 'evidence', project: 'opex' }))
      expect(body.result.isError).toBeFalsy()
      const envelope = JSON.parse(body.result.content[0].text) as { gaps: { message: string }[] }
      return envelope.gaps.map(({ message }) => message)
    }
    const restarted = (from: string, to: string) => `As ações do produto podem faltar nos números de 24/12, ${from} a 24/12, ${to}: o processo reiniciou sem confirmar a gravação.`
    lost(at(15), at(20))
    expect(await gaps()).toEqual([restarted('08:17', '08:19')])
    // Só um dos lados passa da concessão.
    db.losses.docs.length = 0
    lost(at(15), at(18))
    expect(await gaps()).toEqual([restarted('08:17', '08:18')])
    db.losses.docs.length = 0
    lost(at(18), at(20))
    expect(await gaps()).toEqual([restarted('08:18', '08:19')])
    // O último corte, anterior à concessão, também não aparece.
    db.losses.docs.length = 0
    confirmFlush(at(10))
    expect(await gaps()).toEqual(['As ações do produto ainda não têm gravação confirmada neste período: podem faltar nos números.'])
  })

  it('comparar um trecho sem hora cheia exige os dois lados dentro do acesso', async () => {
    await seed()
    const [from, to] = [NOW - 2 * HOUR, NOW - 2 * HOUR + 20 * MINUTE]
    const compare = async (start: number, input: object = {}) => read({ query: 'compare', from: iso(from), to: iso(to), ...input }, (await scopeOfAuthorization(`Bearer ${(await issue({ from: iso(start) })).token}`))!)
    await expect(compare(from)).rejects.toEqual(code('OUT_OF_SCOPE'))
    await expect(compare(from - 19 * MINUTE)).rejects.toEqual(code('OUT_OF_SCOPE'))
    expect(await compare(from - 20 * MINUTE)).toMatchObject({ gaps: [{ kind: 'no_full_hour' }], data: { a: { from: iso(from - 20 * MINUTE), to: iso(from) }, b: { from: iso(from), to: iso(to) }, totals: [], items: [] } })
    // Entre versões, a que não esteve no ar no trecho também é recusada.
    await expect(compare(from, { compareBy: 'release', a: 'b1', b: 'b2' })).rejects.toEqual(code('RELEASE_OUT_OF_RANGE'))
    // As outras consultas não têm lado anterior.
    expect((await read({ query: 'operations', from: iso(from), to: iso(to) }, (await scopeOfAuthorization(`Bearer ${(await issue({ from: iso(from) })).token}`))!)).gaps).toMatchObject([{ kind: 'no_full_hour' }])
  })

  it('a descoberta respeita o ambiente e o período da concessão', async () => {
    await seed()
    addOpexRelease('p1', sha(2), [NOW - 5 * HOUR], 'preview')
    await runObservabilityRollup(new Date(NOW))
    const discover = async (change: object, input: object = {}) => (await read({ query: 'projects', project: undefined, ...input }, (await scopeOfAuthorization(`Bearer ${(await issue(change)).token}`))!)).data[0]!
    expect(await discover({ environments: ['preview'] })).toMatchObject({ release: { id: 'p1' }, prometheus: { state: 'missing', checkedAt: null }, collection: { state: 'missing', checkedAt: null } })
    await expect(discover({ environments: ['preview'] }, { environment: 'production' })).rejects.toEqual(code('OUT_OF_SCOPE'))
    // Antes da b2 e das verificações de agora: nem a versão nem a situação atual aparecem.
    expect(await discover({ from: iso(NOW - 35 * HOUR), to: iso(NOW - 25 * HOUR) })).toMatchObject({ release: { id: 'b1' }, prometheus: { state: 'unchecked', checkedAt: null }, collection: { state: 'unchecked', checkedAt: null } })
    await expect(discover({}, { period: '7d' })).rejects.toEqual(code('OUT_OF_SCOPE'))
  })

  it('o MCP devolve a recusa como erro da ferramenta, sem detalhe interno', async () => {
    const bearer = `Bearer ${(await issue()).token}`
    const refused = await mcp(bearer, call({ query: 'overview', project: 'zaturno' }))
    expect(refused.body.result).toMatchObject({ isError: true, content: [{ text: 'OUT_OF_SCOPE: Este acesso não inclui o projeto pedido' }] })
    const invalid = await mcp(bearer, call({ query: 'overview', project: 'opex', promql: 'up' }))
    expect(invalid.body.result.isError).toBe(true)
    expect((await mcp(bearer, call({ query: 'projects' }, 'set_operation_link'))).body.result).toMatchObject({ isError: true })
    expect((await mcp(bearer, call({ query: 'projects' }))).body.result.isError).toBeFalsy()
  })
})
