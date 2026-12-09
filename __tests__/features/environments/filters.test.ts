import { describe, expect, it } from 'vitest'
import { parseUrlFilters } from '@/hooks/useUrlFilters'
import {
  DEFAULT_ENVIRONMENT_FILTERS,
  DEFAULT_PORTAL_ENVIRONMENT_FILTERS,
  ENVIRONMENT_FILTER_SCHEMA,
  filterEnvironmentList,
  filterPortalEnvironments,
  hasActiveEnvironmentFilters,
  hasActivePortalFilters,
  PORTAL_ENVIRONMENT_FILTER_SCHEMA,
  portalMachineOf,
  portalMachineOptions,
  type EnvironmentFilters,
  type PortalEnvironmentFilters,
} from '@/features/environments/filters'
import type { EnvironmentDto, UnmanagedProjectDto } from '@/features/environments/types'

/** Filtros da lista `/ambientes` (OPE-211): busca, porta exata, máquina, situação e origem. */

const service = (overrides: Partial<EnvironmentDto['services'][number]> = {}): EnvironmentDto['services'][number] => ({
  service: 'app',
  container: 'loja-app-1',
  state: 'running',
  status: 'Up',
  ports: '',
  listen: [{ container: 3000, protocol: 'tcp', published: 4100, hostIp: null, reach: 'link' }],
  cpu: null,
  memory: null,
  version: null,
  limits: null,
  usage: { cpuPercent: null, memoryBytes: null, swapBytes: null, diskBytes: null, volumes: [], diskCheckedAt: null },
  ...overrides,
})

const env = (overrides: Partial<EnvironmentDto> = {}): EnvironmentDto =>
  ({
    id: 'e1',
    name: 'Loja Pública',
    slug: 'loja',
    source: { kind: 'central', centralId: 'c1', ref: 'main', composeFile: 'docker-compose.yml', services: [], projectName: 'loja' },
    envKeys: [],
    ports: [],
    healthUrl: null,
    buildOn: 'server',
    runOn: 'server',
    deployedOn: { buildOn: 'server', runOn: 'server' },
    services: [service()],
    ...overrides,
  }) as EnvironmentDto

const minio = env({ id: 'e2', name: 'MinIO', slug: 'minio', source: { kind: 'managed', projectName: 'minio', services: ['minio'], composeVersion: 2 }, runOn: 'pc', deployedOn: { buildOn: 'pc', runOn: 'pc' }, services: [service({ service: 'minio', container: 'minio-minio-1', state: 'exited', listen: [{ container: 9000, protocol: 'tcp', published: 30001, hostIp: null, reach: 'link' }] })] })
const adopted = env({ id: 'e3', name: 'Blog', slug: 'blog', source: { kind: 'adopted', machine: 'server', workingDir: '/srv/blog', configFiles: ['/srv/blog/compose.yml'], projectName: 'blog', git: true, pullOnRedeploy: false }, services: [], deployedOn: null })
const unmanaged: UnmanagedProjectDto = { machine: 'server', projectName: 'grafana', workingDir: '/opt/grafana', configFiles: [], git: false, containers: 2, running: 1, services: ['grafana', 'loki'], ports: [3000, 3100] }

const list = { items: [env(), minio, adopted], unmanaged: [unmanaged] }
const run = (filters: Partial<EnvironmentFilters>) => {
  const result = filterEnvironmentList(list, { ...DEFAULT_ENVIRONMENT_FILTERS, ...filters })
  return { items: result.items.map((item) => item.slug), unmanaged: result.unmanaged.map((item) => item.projectName) }
}

describe('filterEnvironmentList', () => {
  it('sem filtros: tudo', () => {
    expect(run({})).toEqual({ items: ['loja', 'minio', 'blog'], unmanaged: ['grafana'] })
    expect(hasActiveEnvironmentFilters(DEFAULT_ENVIRONMENT_FILTERS)).toBe(false)
  })

  it('busca: nome (sem acento), slug, serviço, container e pasta', () => {
    expect(run({ q: 'publica' })).toEqual({ items: ['loja'], unmanaged: [] })
    expect(run({ q: 'MINIO-minio' })).toEqual({ items: ['minio'], unmanaged: [] })
    expect(run({ q: '/srv/blog' })).toEqual({ items: ['blog'], unmanaged: [] })
    expect(run({ q: 'loki' })).toEqual({ items: [], unmanaged: ['grafana'] })
    expect(run({ q: 'grafana' }).unmanaged).toEqual(['grafana'])
  })

  it('porta: igualdade com a interna ou a publicada (3000 não casa com 30001)', () => {
    expect(run({ q: '3000' })).toEqual({ items: ['loja'], unmanaged: ['grafana'] })
    expect(run({ q: '4100' }).items).toEqual(['loja'])
    expect(run({ q: ':4100' }).items).toEqual(['loja'])
    expect(run({ q: '30001' }).items).toEqual(['minio'])
    expect(run({ q: '300' })).toEqual({ items: [], unmanaged: [] })
  })

  it('máquina, situação e origem: E entre os filtros, OU dentro de cada um', () => {
    expect(run({ machines: ['pc'] })).toEqual({ items: ['minio'], unmanaged: [] })
    expect(run({ healths: ['stopped', 'never'] }).items).toEqual(['minio', 'blog'])
    expect(run({ healths: ['partial'] })).toEqual({ items: [], unmanaged: ['grafana'] })
    expect(run({ origins: ['managed', 'adopted'] })).toEqual({ items: ['minio', 'blog'], unmanaged: [] })
    expect(run({ origins: ['managed'], machines: ['server'] }).items).toEqual([])
  })

  it('"Não gerenciado" deixa só a lista dos não gerenciados', () => {
    expect(run({ origins: ['unmanaged'] })).toEqual({ items: [], unmanaged: ['grafana'] })
    expect(run({ origins: ['unmanaged', 'central'] })).toEqual({ items: ['loja'], unmanaged: ['grafana'] })
  })

  it('URL: valores inválidos voltam ao padrão', () => {
    const parsed = parseUrlFilters('?machines=pc,lua&healths=running,xpto&origins=unmanaged&q=loja', DEFAULT_ENVIRONMENT_FILTERS, ENVIRONMENT_FILTER_SCHEMA)
    // Máquina (OPE-242): ids de servidor são dinâmicos; um id que não existe simplesmente não casa com nada.
    expect(parsed).toEqual({ q: 'loja', machines: ['pc', 'lua'], healths: ['running'], origins: ['unmanaged'] })
  })
})

describe('filtros do portal do cliente (OPE-265)', () => {
  type PortalItem = Parameters<typeof filterPortalEnvironments>[0][number]
  const portal = (overrides: Partial<PortalItem> = {}): PortalItem => ({
    name: 'Loja Ação',
    slug: 'loja',
    ref: 'main',
    origin: 'central',
    health: 'running',
    serverName: 'Agência Boz',
    usageContext: { machine: 'server', capacity: null },
    services: [{ service: 'app', container: 'loja-app-1', state: 'running', status: 'Up', version: null, listen: [{ container: 3000, protocol: 'tcp', published: 4100, hostIp: null, reach: 'link' }], limits: null, usage: null }],
    ...overrides,
  })
  const run = (items: PortalItem[], filters: Partial<PortalEnvironmentFilters>) => filterPortalEnvironments(items, { ...DEFAULT_PORTAL_ENVIRONMENT_FILTERS, ...filters }).map((item) => item.slug)

  it('busca no nome, slug, serviço, container e ref, sem acento nem maiúsculas; termo numérico = porta exata', () => {
    const items = [portal(), portal({ slug: 'crm', name: 'CRM', ref: 'develop', services: [] })]
    expect(run(items, { q: 'LOJA ACAO' })).toEqual(['loja'])
    expect(run(items, { q: 'app-1' })).toEqual(['loja'])
    expect(run(items, { q: 'develop' })).toEqual(['crm'])
    expect(run(items, { q: '4100' })).toEqual(['loja'])
    expect(run(items, { q: ':3000' })).toEqual(['loja'])
    expect(run(items, { q: '41' })).toEqual([])
  })

  it('a busca não alcança pasta nem arquivo do compose (fora do DTO do portal)', () => {
    const leaked = { ...portal(), source: { workingDir: '/srv/segredo', composeFile: 'compose.prod.yml' } } as PortalItem
    expect(run([leaked], { q: 'segredo' })).toEqual([])
    expect(run([leaked], { q: 'compose.prod' })).toEqual([])
  })

  it('máquina pelo nome do servidor ou o PC; um servidor chamado "pc" não vira o PC', () => {
    const items = [portal(), portal({ slug: 'pc-env', usageContext: { machine: 'pc', capacity: null } }), portal({ slug: 'nome-pc', serverName: 'pc' })]
    expect(run(items, { machines: ['pc'] })).toEqual(['pc-env'])
    expect(run(items, { machines: ['server:pc'] })).toEqual(['nome-pc'])
    expect(run(items, { machines: ['server:Agência Boz', 'pc'] })).toEqual(['loja', 'pc-env'])
    expect(portalMachineOf(items[1]!)).toBe('pc')
    expect(portalMachineOptions([...items, portal({ slug: 'dup' })], 'PC')).toEqual([
      { value: 'server:Agência Boz', label: 'Agência Boz' },
      { value: 'server:pc', label: 'pc' },
      { value: 'pc', label: 'PC' },
    ])
    expect(portalMachineOptions([portal()], 'PC')).toEqual([{ value: 'server:Agência Boz', label: 'Agência Boz' }])
  })

  it('situação e origem: E entre os filtros, OU dentro de cada um', () => {
    const items = [portal(), portal({ slug: 'adotado', origin: 'adopted', health: 'stopped' }), portal({ slug: 'minio', origin: 'managed', health: 'partial' })]
    expect(run(items, { origins: ['adopted', 'managed'] })).toEqual(['adotado', 'minio'])
    expect(run(items, { origins: ['adopted', 'managed'], healths: ['partial'] })).toEqual(['minio'])
    expect(run(items, { healths: ['running', 'stopped'], q: 'adotado' })).toEqual(['adotado'])
    expect(hasActivePortalFilters(DEFAULT_PORTAL_ENVIRONMENT_FILTERS)).toBe(false)
    expect(hasActivePortalFilters({ ...DEFAULT_PORTAL_ENVIRONMENT_FILTERS, origins: ['central'] })).toBe(true)
  })

  it('revisão v2 (F5): servidor com vírgula no nome vai e volta pela URL junto com outra máquina', () => {
    const machines = ['server:Produção, SP', 'pc']
    const query = new URLSearchParams({ machines: PORTAL_ENVIRONMENT_FILTER_SCHEMA.machines.serialize(machines) }).toString()
    const parsed = parseUrlFilters(`?${query}`, DEFAULT_PORTAL_ENVIRONMENT_FILTERS, PORTAL_ENVIRONMENT_FILTER_SCHEMA)
    expect(parsed.machines).toEqual(machines)
    const items = [portal({ slug: 'sp', serverName: 'Produção, SP' }), portal({ slug: 'pc-env', usageContext: { machine: 'pc', capacity: null } }), portal({ slug: 'outro', serverName: 'Produção' })]
    expect(run(items, parsed)).toEqual(['sp', 'pc-env'])
    // Pedaço malformado (escrito à mão na URL) é descartado sem derrubar a tela.
    expect(parseUrlFilters('?machines=pc,%E0%A4%A', DEFAULT_PORTAL_ENVIRONMENT_FILTERS, PORTAL_ENVIRONMENT_FILTER_SCHEMA).machines).toEqual(['pc'])
  })

  it('na URL, a origem "Não gerenciado" é recusada (o portal não lista esses projetos)', () => {
    const parsed = parseUrlFilters('?origins=unmanaged,adopted&machines=pc&q=loja', DEFAULT_PORTAL_ENVIRONMENT_FILTERS, PORTAL_ENVIRONMENT_FILTER_SCHEMA)
    expect(parsed.origins).toEqual(['adopted'])
    expect(parsed.machines).toEqual(['pc'])
    expect(parsed.q).toBe('loja')
  })
})
