import { calls } from '../../helpers/observability-mocks'
import { TelemetrySourceError } from '@nandobfer/integracoes/telemetria/integration/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runObservabilityRollup } from '@/features/observability/server/consolidate'
import { runObservabilityRead } from '@/features/observability/server/contract'
import { clearLiveCache } from '@/features/observability/server/live'
import { setOperationLink } from '@/features/observability/server/links'
import { getProjectMetrics, listObservabilitySources } from '@/features/observability/server/metric-discovery'
import { checkObservabilityProject } from '@/features/observability/server/project-check'
import { listProjects } from '@/features/observability/server/projects'
import { archiveObservabilityProject, createObservabilityProject, getObservabilityProject, restoreObservabilityProject, updateObservabilityProject } from '@/features/observability/server/registry-write'
import { checkObservabilityProjectSchema, createObservabilityProjectSchema, updateObservabilityProjectSchema, type CreateObservabilityProjectInput, type UpdateObservabilityProjectInput } from '@/features/observability/project-schemas'
import { DAY, db, HOUR, MINUTE, projectDoc, prometheus, resetObservability, taskId, umami } from '../../helpers/observability'

/** Cadastro dos projetos (OPE-283): gravação, versões do mapeamento, arquivamento e conferência. */

const NOW = Date.parse('2026-12-24T12:10:00Z')
const THIS_HOUR = Date.parse('2026-12-24T12:00:00Z')
const at = (time: number) => new Date(time)
const owner = { id: 'dono', name: 'Dono', via: 'screen' as const }

const LABELS = [{ name: 'op', values: ['pagar', 'ver'], truncated: false }, { name: 'result', values: ['ok', 'negado', 'novo'], truncated: false }]
const group = {
  layer: 'operation' as const,
  operationLabel: 'op',
  total: { metric: 'loja_total', outcomeLabel: 'result', outcomes: [{ value: 'ok', outcome: 'ok' as const }, { value: 'negado', outcome: 'server' as const }] },
  names: [{ value: 'pagar', label: 'Pagar', feature: 'Compras' }],
}
const input = (change: Partial<CreateObservabilityProjectInput> = {}): CreateObservabilityProjectInput => ({ project: 'loja', name: 'Loja', groups: [group], ...change })
const create = (change: Partial<CreateObservabilityProjectInput> = {}, now = NOW) => createObservabilityProject(createObservabilityProjectSchema.parse(input(change)), owner, at(now))
const update = (id: string, change: UpdateObservabilityProjectInput, now = NOW) => updateObservabilityProject(id, updateObservabilityProjectSchema.parse(change), owner, at(now))
const sale = (time: number, times = 1, result = 'ok') => prometheus.add('loja', 'loja_total', { op: 'pagar', result }, time, times)

const read = async (now = NOW, project = 'loja') => {
  clearLiveCache()
  return runObservabilityRead({ query: 'operations', project, period: '7d' }, { kind: 'owner' }, now)
}
const totals = async (now = NOW) => {
  const { data } = await read(now)
  return data.items.map(({ operation, label, featureLabel, count, errors }) => ({ operation, label, featureLabel, count, errors }))
}
/** Muda o significado de "negado", que decide se ele conta como erro. */
const reclassified = async (outcome: 'ok' | 'server') => {
  const { version, groups } = await getObservabilityProject('loja')
  return { version, groups: groups.map((item) => ({ ...item, total: { ...item.total, outcomes: item.total.outcomes.map((entry) => (entry.value === 'negado' ? { ...entry, outcome } : entry)) } })) }
}

beforeEach(() => {
  resetObservability()
  clearLiveCache()
  vi.clearAllMocks()
  prometheus.oldest = NOW - 2 * DAY
  prometheus.targetList.push({ project: 'loja', environment: 'production', instance: 'loja:80', up: true, lastScrapeAt: null })
  prometheus.exposed.loja = [{ name: 'loja_total', type: 'counter', help: null, labels: LABELS, limits: null }]
})
afterEach(() => vi.unstubAllEnvs())

describe('o que o cadastro aceita', () => {
  it.each([
    ['consulta no lugar da métrica', { groups: [{ ...group, total: { ...group.total, metric: 'sum(loja_total)' } }] }],
    ['seletor no lugar do rótulo', { groups: [{ ...group, operationLabel: 'op="x"' }] }],
    ['campo de consulta', { groups: [{ ...group, query: 'up' }] }],
    ['métrica do SDK', { groups: [{ ...group, total: { ...group.total, metric: 'app_operation_duration_seconds_count' } }] }],
    ['a mesma contagem em dois grupos', { groups: [group, group] }],
    ['repositório fora do formato', { repository: 'https://github.com/a/b' }],
  ])('recusa %s', (_name, change) => {
    expect(createObservabilityProjectSchema.safeParse({ ...input(), ...change }).success).toBe(false)
  })

  it('só cadastra um alvo que o Prometheus já coleta', async () => {
    await expect(create({ project: 'outro' })).rejects.toMatchObject({ status: 400, details: [expect.objectContaining({ path: ['project'] })] })
    await expect(create({ project: 'opex' })).rejects.toMatchObject({ status: 409 })
  })

  it('confere métricas e rótulos no servidor e aponta o campo', async () => {
    await expect(create({ groups: [{ ...group, total: { ...group.total, metric: 'nada_total' } }] })).rejects.toMatchObject({ status: 400, details: [{ path: ['groups', 0, 'total', 'metric'], message: 'O projeto não expõe nada_total' }] })
    await expect(create({ groups: [{ ...group, operationLabel: 'rota' }] })).rejects.toMatchObject({ details: [expect.objectContaining({ path: ['groups', 0, 'operationLabel'] })] })
    await expect(create({ websiteId: 'nada' })).rejects.toMatchObject({ details: [expect.objectContaining({ path: ['websiteId'] })] })
    await expect(create({ environmentId: 'a'.repeat(24) })).rejects.toMatchObject({ details: [expect.objectContaining({ path: ['environmentId'] })] })
    expect(projectDoc('loja')).toBeUndefined()
  })

  it('cadastrado sem site, ambiente nem repositório, mede e mostra cada falta', async () => {
    sale(NOW - HOUR, 4)
    sale(NOW - HOUR, 1, 'novo')
    await expect(create()).resolves.toMatchObject({ id: 'loja', version: 1, website: null, environment: null, repository: null, groups: [{ id: 'op' }] })
    expect(await totals()).toEqual([{ operation: 'op.pagar', label: 'Pagar', featureLabel: 'Compras', count: 5, errors: 1 }])
    const card = (await listProjects({ kind: 'owner' }, 'production', NOW)).find(({ id }) => id === 'loja')!
    expect(card).toMatchObject({ mapped: true, umami: { state: 'missing' }, deliveries: { state: 'missing' }, release: null })
    expect(calls.audit).toHaveBeenCalledWith(expect.objectContaining({ entidade: 'ObservabilityProject', entidadeId: 'loja', acao: 'CRIAR', depois: expect.objectContaining({ origem: 'screen' }) }))
    expect(calls.publish).toHaveBeenCalledWith('observability-updated', { project: 'loja', part: 'project' })
  })
})

describe('edição', () => {
  it('sobre uma versão antiga é recusada e nada muda', async () => {
    await create()
    await update('loja', { version: 1, name: 'Loja nova' })
    await expect(update('loja', { version: 1, name: 'Atrasada' })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' })
    expect(projectDoc('loja')).toMatchObject({ name: 'Loja nova', version: 2 })
  })

  it('sem mudança não cria versão nem auditoria', async () => {
    const { groups } = await create()
    calls.audit.mockClear()
    await expect(update('loja', { version: 1, name: 'Loja', groups })).resolves.toMatchObject({ version: 1 })
    expect(calls.audit).not.toHaveBeenCalled()
  })

  it('mudar o significado de um resultado não toca nas horas consolidadas, nem quando a rotina as refaz', async () => {
    await create()
    for (const hour of [1, 2, 3]) sale(THIS_HOUR - hour * HOUR + 5 * MINUTE, 10, 'negado')
    await runObservabilityRollup(at(NOW))
    await update('loja', await reclassified('ok'))
    sale(THIS_HOUR + 12 * MINUTE, 7, 'negado')
    const later = THIS_HOUR + HOUR + 10 * MINUTE
    // Antes e depois da rotina refazer as últimas horas e fechar a que mudou.
    expect(await totals(later)).toMatchObject([{ count: 37, errors: 30 }])
    await runObservabilityRollup(at(later))
    expect(await totals(later)).toMatchObject([{ count: 37, errors: 30 }])
    expect(projectDoc('loja').mappings).toMatchObject([{ effectiveFrom: null }, { effectiveFrom: at(THIS_HOUR) }])
    const { gaps } = await read(later)
    expect(gaps).toContainEqual(expect.objectContaining({ kind: 'mapping', message: expect.stringContaining('24/12') }))
  })

  it('na mesma hora a última edição vale, e voltar atrás apaga a mudança', async () => {
    await create()
    sale(THIS_HOUR - HOUR, 1)
    await runObservabilityRollup(at(NOW))
    await update('loja', await reclassified('ok'))
    await update('loja', await reclassified('server'), NOW + MINUTE)
    expect(projectDoc('loja').mappings).toHaveLength(1)
  })

  it('nome e funcionalidade valem para todo o histórico, sem nova versão do mapeamento', async () => {
    await create()
    sale(THIS_HOUR - 3 * HOUR, 2)
    await runObservabilityRollup(at(NOW))
    const { version, groups } = await getObservabilityProject('loja')
    await update('loja', { version, groups: groups.map((item) => ({ ...item, names: [{ value: 'pagar', label: 'Pagamento', feature: 'Caixa' }] })) })
    expect(await totals()).toMatchObject([{ operation: 'op.pagar', label: 'Pagamento', featureLabel: 'Caixa', count: 2 }])
    expect(projectDoc('loja').mappings).toHaveLength(1)
    expect((await read()).gaps.map(({ kind }) => kind)).not.toContain('mapping')
  })

  it('um grupo removido não empresta o id a um grupo novo', async () => {
    await create()
    sale(THIS_HOUR - HOUR, 1)
    await runObservabilityRollup(at(NOW))
    await update('loja', { version: 1, groups: [] })
    await expect(update('loja', { version: 2, groups: [group] }, NOW + 2 * HOUR)).resolves.toMatchObject({ groups: [{ id: 'op2' }] })
  })

  it('com o Prometheus fora do ar, o nome salva e o mapeamento não', async () => {
    const { groups } = await create()
    prometheus.failure = new TelemetrySourceError('unavailable', 'Prometheus fora do ar')
    await expect(update('loja', { version: 1, name: 'Loja 2', groups })).resolves.toMatchObject({ name: 'Loja 2', version: 2 })
    await expect(update('loja', await reclassified('ok'))).rejects.toMatchObject({ status: 503, message: expect.stringContaining('Prometheus fora do ar') })
    expect(projectDoc('loja')).toMatchObject({ version: 2 })
  })

  it('a prévia não muda o mapeamento do banco de produção, mas edita o resto', async () => {
    await create()
    vi.stubEnv('OPEX_PREVIEW', '1')
    const change = await reclassified('ok')
    await expect(update('loja', change)).rejects.toMatchObject({ status: 409, code: 'PREVIEW_LOCKED' })
    await expect(update('loja', { version: change.version, name: 'Loja 2' })).resolves.toMatchObject({ name: 'Loja 2', mappingLocked: expect.any(String) })
  })

  it('trocar o repositório tenta de novo só as comparações que falharam', async () => {
    db.diffs.docs.push({ _id: 'a', project: 'zaturno', state: 'failed' }, { _id: 'b', project: 'zaturno', state: 'ready' })
    await update('zaturno', { version: 1, repository: 'Nandobfer/Outro' })
    expect(db.diffs.docs.map(({ _id }) => _id)).toEqual(['b'])
    expect(projectDoc('zaturno').repository).toBe('nandobfer/outro')
  })
})

describe('site do Umami', () => {
  it('vale pelo id: renomear o domínio não perde as visitas', async () => {
    await create({ websiteId: 'site-opex' })
    umami.sites = [{ id: 'site-opex', name: 'Loja', domain: 'loja.example' }]
    await runObservabilityRollup(at(NOW))
    expect(projectDoc('loja').website).toEqual({ id: 'site-opex', name: 'Loja', domain: 'loja.example' })
    umami.sites = []
    await runObservabilityRollup(at(NOW))
    expect(projectDoc('loja').website).toMatchObject({ id: 'site-opex' })
    expect((await listProjects({ kind: 'owner' }, 'production', NOW)).find(({ id }) => id === 'loja')!.umami).toMatchObject({ state: 'missing', message: expect.stringContaining('loja.example') })
  })

  it('o Monnalisa é encontrado por monnalisa.com.br e guarda o id', async () => {
    umami.sites = [{ id: 'site-mona', name: 'Monnalisa', domain: 'monnalisa.com.br' }]
    await runObservabilityRollup(at(NOW))
    expect(projectDoc('monnalisa')).toMatchObject({ website: { id: 'site-mona' }, websiteHint: null })
    expect((await listProjects({ kind: 'owner' }, 'production', NOW)).find(({ id }) => id === 'monnalisa')!.umami.state).toBe('ok')
  })
})

describe('arquivar e restaurar', () => {
  it('para a coleta, guarda o histórico e não preenche o período depois', async () => {
    await create()
    sale(THIS_HOUR - 2 * HOUR, 5)
    await runObservabilityRollup(at(NOW))
    await archiveObservabilityProject('loja', 1, owner, at(NOW))
    sale(THIS_HOUR + 2 * HOUR, 100)
    const back = THIS_HOUR + 5 * HOUR
    await runObservabilityRollup(at(back))
    expect(await totals(back)).toMatchObject([{ count: 5 }])
    const listed = (await listProjects({ kind: 'owner' }, 'production', back)).find(({ id }) => id === 'loja')
    expect(listed).toMatchObject({ archivedAt: at(NOW).toISOString() })

    await restoreObservabilityProject('loja', 2, owner, at(back))
    sale(back + 10 * MINUTE, 3)
    const later = back + 2 * HOUR
    await runObservabilityRollup(at(later))
    expect(await totals(later)).toMatchObject([{ count: 8 }])
    expect((await read(later)).gaps).toContainEqual(expect.objectContaining({ kind: 'archived' }))
  })

  it('arquivado não aceita decisão de vínculo; o Opex não pode ser arquivado; a versão também é exigida', async () => {
    db.tasks.docs.push({ _id: taskId(1), code: 'OPE-1', title: 'Uma' })
    await create()
    await expect(archiveObservabilityProject('loja', 9, owner)).rejects.toMatchObject({ status: 409 })
    await archiveObservabilityProject('loja', 1, owner)
    await expect(archiveObservabilityProject('loja', 2, owner)).rejects.toMatchObject({ code: 'INVALID_STATE' })
    await expect(setOperationLink({ project: 'loja', operation: 'op.pagar', taskId: taskId(1), state: 'confirmed', origin: 'manual' })).rejects.toMatchObject({ code: 'PROJECT_ARCHIVED' })
    await expect(archiveObservabilityProject('opex', 1, owner)).rejects.toMatchObject({ code: 'NOT_ARCHIVABLE' })
  })
})

describe('operações do SDK', () => {
  const sdkCall = (project: string, time: number, times: number, outcome = 'ok') => prometheus.add(project, 'app_operation_duration_seconds_count', { operation: 'cart.item.add', feature: 'cart', outcome, error_type: outcome === 'ok' ? '' : 'timeout' }, time, times)

  it('são reconhecidas sem mapeamento e corrigidas pela amostragem', async () => {
    await create({ groups: [] })
    sdkCall('loja', NOW - 30 * MINUTE, 6)
    sdkCall('loja', NOW - 30 * MINUTE, 2, 'error')
    prometheus.sampling = () => 0.5
    await runObservabilityRollup(at(NOW))
    expect((await read()).data.items).toMatchObject([{ operation: 'sdk.cart.item.add', count: 8, estimated: 16, errorRate: 0.25 }])
    const { version } = await getObservabilityProject('loja')
    await update('loja', { version, sdkNames: [{ value: 'cart.item.add', label: 'Pôr no carrinho', feature: 'Carrinho' }] })
    expect(await totals()).toMatchObject([{ label: 'Pôr no carrinho', featureLabel: 'Carrinho' }])
  })

  it('no Opex continuam vindo só do MongoDB', async () => {
    sdkCall('opex', NOW - 30 * MINUTE, 50)
    await runObservabilityRollup(at(NOW))
    const { data } = await read(NOW, 'opex')
    expect(data.items.filter(({ operation }) => operation.startsWith('sdk.'))).toEqual([])
    expect(projectDoc('opex').sdk).toBeNull()
    await expect(update('opex', { version: 1, sdkNames: [{ value: 'a.b', label: 'X', feature: 'Y' }] })).rejects.toMatchObject({ status: 400 })
  })
})

describe('fontes e conferência', () => {
  const check = (change: object = {}) => checkObservabilityProject(checkObservabilityProjectSchema.parse({ project: 'loja', groups: [group], ...change }), at(NOW))

  it('mostra a amostra de cada fonte, com o que falta classificar, sem gravar nada', async () => {
    sale(NOW - HOUR, 4)
    const before = structuredClone(Object.values(db).map(({ docs }) => docs))
    const result = await check({ websiteId: 'site-opex' })
    expect(result.prometheus).toMatchObject({ issues: [], operations: [{ operation: 'op.pagar', label: 'Pagar', count: 4 }], unclassified: [{ group: 0, field: 'total', values: ['novo'] }] })
    expect(result.umami).toMatchObject({ state: 'ok', pageviews: 40 })
    expect(result.versions).toMatchObject({ state: 'missing' })
    expect(Object.values(db).map(({ docs }) => docs)).toEqual(before)
  })

  it('uma fonte fora do ar não esconde as outras', async () => {
    umami.failure = new TelemetrySourceError('unavailable', 'Umami fora do ar')
    sale(NOW - HOUR, 4)
    const result = await check({ websiteId: 'site-opex' })
    expect(result.umami).toMatchObject({ state: 'unavailable', message: 'Umami fora do ar' })
    expect(result.prometheus!.operations).toHaveLength(1)
    const sources = await listObservabilitySources()
    expect(sources.websites).toMatchObject({ state: 'unavailable', items: [] })
    expect(sources.targets.items).toEqual([{ project: 'loja', up: true, registered: false }, { project: 'opex', up: true, registered: true }])
  })

  it('a escolha de métricas esconde as do SDK e avisa que elas existem', async () => {
    prometheus.exposed.loja!.push({ name: 'app_operation_duration_seconds', type: 'histogram', help: null, labels: [], limits: [1] })
    const found = await getProjectMetrics('loja')
    expect(found.metrics.map(({ name }) => name)).toEqual(['loja_total'])
    expect(found.sdk).toBe(true)
  })
})
