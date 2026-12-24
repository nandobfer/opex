import type { Model } from 'mongoose'
import { SEED_PROJECTS, seedProjectOf } from '@/lib/db/migrations/seed-observability-projects.data'
import type { PrometheusMetric, PrometheusReader, PrometheusSample } from '@nandobfer/integracoes/telemetria/integration/server'
import { memoryModel, type Doc, type MemoryModel } from './memory-model'

/** Banco, Prometheus, Umami e GitHub simulados dos testes da observabilidade (OPE-276). */

export const HOUR = 3_600_000
export const DAY = 24 * HOUR
export const MINUTE = 60_000

/** `aggregate` responde só à consulta da rotina: primeira e última medição de cada operação do SDK. */
function rollupModel() {
  const model = memoryModel()
  const aggregate = async () => {
    const found = new Map<string, { _id: { environment: unknown; operation: unknown }; first: Date; last: Date; releaseId: unknown }>()
    for (const { environment, operation, hour, buildId } of [...model.docs].sort((a, b) => Number(a.hour) - Number(b.hour))) {
      const key = `${environment}|${operation}`
      const item = found.get(key) ?? { _id: { environment, operation }, first: hour as Date, last: hour as Date, releaseId: buildId }
      found.set(key, { ...item, last: hour as Date })
    }
    return [...found.values()]
  }
  return { ...model, aggregate }
}

/** Expressões e estágios da agregação das hipóteses, com a semântica do Mongo. Um estágio fora desta lista falha o teste. */
function evaluate(doc: Doc, expression: unknown): unknown {
  if (typeof expression === 'string' && expression.startsWith('$')) return doc[expression.slice(1)]
  if (expression === null || typeof expression !== 'object' || Array.isArray(expression)) return expression
  const { $concat, $switch, $eq } = expression as { $concat?: unknown[]; $switch?: { branches: { case: unknown; then: unknown }[]; default: unknown }; $eq?: unknown[] }
  if ($concat) return $concat.map((part) => evaluate(doc, part)).join('')
  if ($eq) return evaluate(doc, $eq[0]) === evaluate(doc, $eq[1])
  if ($switch) return evaluate(doc, $switch.branches.find((branch) => evaluate(doc, branch.case))?.then ?? $switch.default)
  throw new Error(`Expressão não simulada: ${JSON.stringify(expression)}`)
}

const collectionOf = (docs: readonly Doc[]) => {
  const model = memoryModel()
  model.docs.push(...docs)
  return model
}

async function runPipeline(docs: Doc[], pipeline: readonly Record<string, unknown>[], from: Record<string, MemoryModel>): Promise<Doc[]> {
  let current = docs
  for (const stage of pipeline) {
    const [[name, spec]] = Object.entries(stage) as [[string, never]]
    if (name === '$match') current = await collectionOf(current).find(spec).lean()
    else if (name === '$sort') current = await collectionOf(current).find().sort(spec).lean()
    else if (name === '$skip') current = current.slice(spec)
    else if (name === '$limit') current = current.slice(0, spec)
    else if (name === '$count') current = current.length > 0 ? [{ [spec]: current.length }] : []
    else if (name === '$set') current = current.map((doc) => ({ ...doc, ...Object.fromEntries(Object.entries(spec as Doc).map(([key, value]) => [key, evaluate(doc, value)])) }))
    else if (name === '$project') current = current.map((doc) => Object.fromEntries(Object.entries(spec as Doc).flatMap(([key, value]) => (value === 0 ? [] : [[key, value === 1 ? doc[key] : evaluate(doc, value)]]))))
    else if (name === '$unwind') current = current.flatMap((doc) => (doc[(spec as string).slice(1)] as unknown[]).map((item) => ({ ...doc, [(spec as string).slice(1)]: item })))
    else if (name === '$lookup') {
      const { from: source, localField, foreignField, pipeline: inner, as } = spec as { from: string; localField: string; foreignField: string; pipeline: Record<string, unknown>[]; as: string }
      const found = new Map((await runPipeline(from[source]!.docs, inner, from)).map((doc) => [doc[foreignField], doc]))
      current = current.map((doc) => ({ ...doc, [as]: found.has(doc[localField]) ? [found.get(doc[localField])] : [] }))
    } else if (name === '$facet') current = [Object.fromEntries(await Promise.all(Object.entries(spec as Record<string, Record<string, unknown>[]>).map(async ([key, inner]) => [key, await runPipeline(current, inner, from)])))]
    else throw new Error(`Estágio não simulado: ${name}`)
  }
  return current
}

function operationModel() {
  const model = memoryModel()
  return { ...model, aggregate: (pipeline: Record<string, unknown>[]) => runPipeline(model.docs, pipeline, { operation_links: db.links }) }
}

export const db = {
  projects: memoryModel(),
  hours: memoryModel(),
  releases: memoryModel(),
  diffs: memoryModel(),
  operations: operationModel(),
  links: memoryModel(),
  evidence: memoryModel(),
  states: memoryModel(),
  grants: memoryModel(),
  rollups: rollupModel(),
  flushes: memoryModel(),
  losses: memoryModel(),
  telemetryReleases: memoryModel(),
  tasks: memoryModel(),
  deliveries: memoryModel(),
  workbenches: memoryModel(),
  centrals: memoryModel(),
  repos: memoryModel(),
  environments: memoryModel(),
  deploys: memoryModel(),
}

export const observabilityModels = () => ({
  ObservabilityProject: db.projects,
  ObservabilityHour: db.hours,
  ObservabilityRelease: db.releases,
  ObservabilityDiff: db.diffs,
  ObservabilityOperation: db.operations,
  OperationLink: db.links,
  ObservabilityEvidence: db.evidence,
  ObservabilityState: db.states,
  ObservabilityGrant: db.grants,
})

/**
 * O lote passa pelo `bulkWrite` real do Mongoose, com o schema e as opções de verdade, e só o driver é trocado: um documento
 * que o schema recusa também não é gravado aqui.
 */
export function throughMongoose<T>(real: Model<T>, memory: MemoryModel): void {
  const write = memory.bulkWrite
  Object.assign(real.collection, { bulkWrite: write })
  memory.bulkWrite = ((...args: Parameters<Model<T>['bulkWrite']>) => real.bulkWrite(...args)) as unknown as typeof write
}

interface CounterEvent {
  project: string
  at: number
  metric: string
  labels: Record<string, string>
  value: number
}

const API_LIMITS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30]

/**
 * Contadores como eventos no tempo: o aumento de uma janela é a soma dos eventos dentro dela. Como na fonte real, a série
 * existe com aumento zero nas horas sem uso; some só quando o alvo não responde ou deixa de expor a métrica (`absent`).
 */
class FakePrometheus {
  events: CounterEvent[] = []
  /** Períodos em que o alvo não respondeu à coleta. */
  down: { from: number; to: number }[] = []
  /** Métricas que o alvo deixou de expor, mesmo respondendo. */
  absent: string[] = []
  /** O mesmo, só num período. */
  absentIn: { metric: string; from: number; to: number }[] = []
  oldest: number | null = null
  failure: Error | null = null
  targetList = [{ project: 'opex', environment: 'production', instance: 'opex:7000', up: true, lastScrapeAt: null as string | null }]
  windows: { metric: string; startAt: number; endAt: number }[] = []
  /** Métricas que a descoberta devolve, por projeto. */
  exposed: Record<string, PrometheusMetric[]> = {}
  /** Amostragem do SDK, por instante final da janela. */
  sampling: (endAt: number) => number = () => 1

  reset(): void {
    Object.assign(this, { events: [], down: [], absent: [], absentIn: [], oldest: null, failure: null, windows: [], exposed: {}, sampling: () => 1 })
    this.targetList = [{ project: 'opex', environment: 'production', instance: 'opex:7000', up: true, lastScrapeAt: null }]
  }

  add(project: string, metric: string, labels: Record<string, string>, at: number, value = 1): void {
    this.events.push({ project, metric, labels, at, value })
  }

  /** Chamada à API do Opex, com o histograma completo. */
  request(at: number, { operation = 'tasks', result = 'ok', seconds = 0.08, times = 1 } = {}): void {
    this.add('opex', 'opex_api_requests_total', { operation, result }, at, times)
    this.add('opex', 'opex_api_request_duration_seconds_sum', { operation }, at, seconds * times)
    for (const le of [...API_LIMITS, Infinity]) this.add('opex', 'opex_api_request_duration_seconds_bucket', { operation, le: le === Infinity ? '+Inf' : String(le) }, at, seconds <= le ? times : 0)
  }

  private ends({ startAt, endAt, stepMs = endAt - startAt }: { startAt: number; endAt: number; stepMs?: number }) {
    const ends: { from: number; to: number }[] = []
    for (let to = startAt + stepMs; to <= endAt; to += stepMs) ends.push({ from: to - stepMs, to })
    return ends
  }

  reader(): PrometheusReader {
    const guard = async <T>(value: () => T): Promise<T> => {
      if (this.failure) throw this.failure
      return value()
    }
    return {
      targets: () => guard(() => this.targetList),
      oldestSampleAt: () => guard(() => this.oldest),
      increase: (scope, { metric, by = [] }, windows) =>
        guard(() => {
          this.windows.push({ metric, startAt: windows.startAt, endAt: windows.endAt })
          return this.ends(windows).flatMap(({ from, to }) => {
            const found = new Map<string, PrometheusSample>()
            if (this.absent.includes(metric) || this.absentIn.some((item) => item.metric === metric && item.from < to && item.to > from) || this.down.some((item) => item.from <= from && item.to >= to)) return []
            for (const event of this.events) {
              if (event.project !== scope.project || event.metric !== metric) continue
              const labels = Object.fromEntries(by.map((label) => [label, event.labels[label] ?? '']))
              const key = JSON.stringify(labels)
              const sample = found.get(key) ?? { labels, endAt: to, value: 0 }
              if (event.at >= from && event.at < to) sample.value += event.value
              found.set(key, sample)
            }
            return [...found.values()]
          })
        }),
      metrics: ({ project }) => guard(() => ({ metrics: this.exposed[project] ?? [], truncated: false })),
      sampleRatio: (_scope, windows) => guard(() => this.ends(windows).map(({ to }) => ({ endAt: to, ratio: this.sampling(to) }))),
      coverage: (_scope, windows) =>
        guard(() =>
          this.ends(windows).flatMap(({ from, to }) => {
            const lost = this.down.reduce((sum, item) => sum + Math.max(0, Math.min(to, item.to) - Math.max(from, item.from)), 0)
            return lost >= to - from ? [] : [{ endAt: to, ratio: 1 - lost / (to - from) }]
          }),
        ),
    } as Partial<PrometheusReader> as PrometheusReader
  }
}

export const prometheus = new FakePrometheus()

const OPEX_WEBSITE = { id: 'site-opex', name: 'Opex', domain: 'opex.nandoburgos.dev' }

export const umami = {
  failure: null as Error | null,
  sites: [OPEX_WEBSITE],
  /** Instantes das visitas; nulo = 40 em qualquer período. */
  visits: null as number[] | null,
  reader: () => {
    const within = (from: number, to: number) => (umami.visits ?? []).filter((at) => at >= from && at < to)
    const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)
    const guard = async <T>(value: T): Promise<T> => {
      if (umami.failure) throw umami.failure
      return value
    }
    return {
      websites: () => guard(umami.sites),
      pageviews: (_id: string, from: number, to: number) => guard(umami.visits ? within(from, to).length : 40),
      pageviewSeries: (_id: string, { startAt, endAt }: { startAt: number; endAt: number }) =>
        guard([...new Set(within(startAt, endAt).map(dayOf))].map((bucket) => ({ bucket, count: within(startAt, endAt).filter((at) => dayOf(at) === bucket).length }))),
      events: (_id: string, from: number, to: number) => guard(within(from, to).length > 0 ? [{ name: 'visita', count: within(from, to).length }] : []),
    }
  },
}

/** Commits de 40 caracteres com começos diferentes, em ordem linear na `main`. */
export const sha = (index: number) => `${index}c0de`.repeat(10).slice(0, 40)

export const github = {
  /** Quantos commits a `main` tem. */
  size: 0,
  failure: null as Error | null,
  calls: 0,
  async get(path: string): Promise<unknown> {
    github.calls++
    if (github.failure) throw github.failure
    const main = Array.from({ length: github.size }, (_, index) => sha(index + 1))
    const indexOf = (commit: string) => main.findIndex((item) => item.startsWith(commit) || commit.startsWith(item))
    const compare = /\/compare\/(\w+)\.\.\.(\w+)/.exec(path)
    if (!compare) return main.slice(0, indexOf(/sha=(\w+)/.exec(path)![1]!) + 1).map((item) => ({ sha: item }))
    const [base, head] = [indexOf(compare[1]!), indexOf(compare[2]!)]
    const commits = main.slice(base + 1, head + 1).map((item) => ({ sha: item }))
    return { status: head > base ? 'ahead' : head < base ? 'behind' : 'identical', total_commits: commits.length, commits }
  },
}

/** Os projetos como a migração os cria, sem site nem ambiente resolvidos. */
export const seededProjects = (): Doc[] => SEED_PROJECTS.map((seed) => ({ _id: seed.id, ...structuredClone(seedProjectOf(seed, null, null, new Date(0))) }))
export const projectDoc = (id: string) => db.projects.docs.find(({ _id }) => _id === id)!

export function resetObservability(): void {
  for (const model of Object.values(db)) model.docs.length = 0
  db.projects.docs.push(...seededProjects())
  prometheus.reset()
  Object.assign(github, { size: 0, failure: null, calls: 0 })
  Object.assign(umami, { failure: null, sites: [OPEX_WEBSITE], visits: null })
  // Gravação do SDK em dia. O teste que precisa de atraso usa `confirmFlush`.
  for (const environment of ['production', 'preview', 'development']) confirmFlush(Infinity, environment)
}

/** Até onde os contadores do SDK estão gravados; `null` = sem registro. */
export function confirmFlush(until: number | null, environment = 'production'): void {
  const others = db.flushes.docs.filter(({ _id }) => _id !== environment)
  db.flushes.docs.splice(0, Infinity, ...others, ...(until === null ? [] : [{ _id: environment, savedUntil: new Date(Math.min(until, 8.64e15)) }]))
}

/** Build do Opex no ar a partir dos instantes informados. */
export function addOpexRelease(buildId: string, commit: string, starts: number[], environment = 'production'): void {
  const [first] = starts
  db.telemetryReleases.docs.push({ _id: buildId, environment, buildId, version: '1.0.0', commit, startedAt: new Date(first!), starts: starts.map((at) => new Date(at)) })
}

export function addTask(id: string, code: string, extra: Record<string, unknown> = {}): void {
  db.tasks.docs.push({ _id: id, code, title: `Título ${code}`, epicId: null, ...extra })
}

/** PR mergeado de uma tarefa, pela prova de entrega. */
export function addDelivery(taskId: string, mergeSha: string, repo = 'nandobfer/opex', number = 1): void {
  db.deliveries.docs.push({ _id: `d${db.deliveries.docs.length}`, key: `task:${taskId}`, prs: [{ repo, number, url: `https://github.com/${repo}/pull/${number}`, state: 'merged', mergeSha, mergedAt: new Date(0) }] })
}

/** Resumo do SDK no MongoDB (a fonte das operações do Opex). */
export function addRollup(hour: number, { operation = 'tasks.create', outcome = 'ok', count = 1, buildId = 'b1', environment = 'production', errorType = null as string | null, bucket = 2, lastAt = hour } = {}): void {
  db.rollups.docs.push({ _id: `r${db.rollups.docs.length}`, kind: 'operation', environment, hour: new Date(hour), operation, outcome, errorType, buildId, count, estimated: count, totalMs: count * 100, buckets: { [bucket]: count }, lastAt: new Date(lastAt) })
}

export const taskId = (index: number) => index.toString(16).padStart(24, 'a')
