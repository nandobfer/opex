/** @vitest-environment happy-dom */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MetricDto, ObservabilityProjectDetailDto, ObservabilitySourcesDto, ProjectCheckDto, ProjectMetricsDto } from '@/features/observability/types'

/** Novo/Editar projeto da observabilidade (OPE-283) com os hooks reais; só o HTTP é simulado. */

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), push: vi.fn(), toast: { success: vi.fn(), error: vi.fn() }, handlers: new Map<string, (payload: unknown) => void>() }))
class Refused extends Error {
  constructor(message: string, readonly details?: unknown, readonly code: string | null = null) {
    super(message)
  }
}
vi.mock('framer-motion', async () => (await import('../../helpers/framer-motion')).framerMotionMock())
vi.mock('next/navigation', () => ({ usePathname: () => '/observabilidade/projetos/novo', useRouter: () => ({ push: mocks.push, replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }))
vi.mock('@/lib/api', () => ({
  api: { get: mocks.get, post: mocks.post, put: mocks.put },
  unwrapApi: (body: { data: unknown }) => body.data,
  apiErrorMessage: (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback),
  apiErrorDetails: (error: unknown) => (error as { details?: unknown }).details,
  apiErrorCode: (error: unknown) => (error as { code?: string }).code ?? null,
}))
vi.mock('@/lib/pusher/client', () => ({
  isPusherClientAvailable: () => true,
  acquireChannel: () => ({ bind: (event: string, handler: (payload: unknown) => void) => mocks.handlers.set(event, handler), unbind: (event: string) => mocks.handlers.delete(event) }),
  releaseChannel: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: mocks.toast }))

import { ProjectEditorPage } from '@/features/observability/components/project-editor/ProjectEditorPage'
import { suggestGroups } from '@/features/observability/logic/suggest'
import { conflictingMetrics, projectFormValues, rebaseProject } from '@/features/observability/project-editor'

const WEBSITE = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const ENVIRONMENT = 'a'.repeat(24)
const LOJA: MetricDto[] = [
  { name: 'loja_requests_total', type: 'counter', help: null, labels: [{ name: 'route', values: ['/a', '/b'], truncated: false }, { name: 'result', values: ['ok', 'error', 'estranho'], truncated: false }], limits: null },
  { name: 'loja_jobs_total', type: 'counter', help: null, labels: [], limits: null },
]
let metrics: ProjectMetricsDto | Error
let sources: ObservabilitySourcesDto
let detail: ObservabilityProjectDetailDto | Error
let check: ProjectCheckDto

const projectOf = (change: Partial<ObservabilityProjectDetailDto> = {}): ObservabilityProjectDetailDto => ({
  id: 'loja', name: 'Loja', website: { id: WEBSITE, name: 'loja', domain: 'loja.com' }, websiteHint: null, environment: null, repository: null,
  groups: suggestGroups(LOJA.slice(0, 1)).map((group) => ({ ...group, id: 'requests' })), sdkNames: [], sdk: null, mappingSince: null, mappingLocked: null,
  consolidated: true, archivable: true, archivedAt: null, version: 7, updatedAt: '2026-12-24T12:00:00Z', updatedBy: { name: 'Dono', via: 'screen' }, ...change,
})
const answer = (value: unknown) => {
  if (value instanceof Error) throw value
  return { data: { data: value } }
}

beforeEach(() => {
  for (const mock of [mocks.get, mocks.post, mocks.put, mocks.push, ...Object.values(mocks.toast)]) mock.mockReset()
  mocks.handlers.clear()
  metrics = { project: 'loja', metrics: LOJA, truncated: false, sdk: false, suggested: suggestGroups(LOJA.slice(0, 1)) }
  sources = {
    targets: { state: 'ok', message: null, items: [{ project: 'loja', up: true, registered: false }, { project: 'opex', up: true, registered: true }] },
    websites: { state: 'ok', message: null, items: [{ id: WEBSITE, name: 'loja', domain: 'loja.com' }] },
    environments: [{ id: ENVIRONMENT, name: 'Loja', slug: 'loja', repository: 'nandobfer/loja' }],
    repositories: ['nandobfer/loja'],
  }
  detail = projectOf()
  check = {
    window: { from: '2026-12-23T12:00:00Z', to: '2026-12-24T12:00:00Z' },
    prometheus: { state: 'partial', message: 'Falta classificar um valor.', operations: [], sdk: false, issues: [], warnings: [], unclassified: [{ group: 0, field: 'total', values: ['estranho'] }] },
    umami: { state: 'ok', message: 'O site responde.', pageviews: 12, events: [] },
    versions: { state: 'missing', message: 'Sem ambiente.' },
    repository: { state: 'missing', message: 'Sem repositório.' },
  }
  mocks.get.mockImplementation(async (url: string, config?: { params?: { project?: string } }) => answer(url === '/observability/sources' ? (config?.params?.project ? metrics : sources) : detail))
  mocks.post.mockImplementation(async (url: string) => answer(url.endsWith('/check') ? check : projectOf({ version: 1 })))
  mocks.put.mockImplementation(async () => answer(projectOf({ version: 8, updatedAt: '2026-12-24T12:05:00Z' })))
})
afterEach(cleanup)

const show = (props: { id?: string; target?: string } = {}) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ProjectEditorPage {...props} />
    </QueryClientProvider>,
  )
const created = () => mocks.post.mock.calls.find(([url]) => url === '/observability/projects')?.[1]

describe('novo projeto', () => {
  it('escolher o alvo sugere o resto, a conferência mostra o que falta e o cadastro abre o painel', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: /^Alvo do Prometheus/ }))
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([expect.stringContaining('loja')])
    fireEvent.click(screen.getByRole('option', { name: /loja/ }))
    await screen.findByRole('listitem', { name: 'Métrica loja_requests_total' })
    expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Loja')
    expect(screen.getAllByText('Sugerido').length).toBeGreaterThanOrEqual(5)
    expect(await screen.findByText(/Sem significado: estranho/, {}, { timeout: 3_000 })).toBeTruthy()
    expect(created()).toBeUndefined()
    fireEvent.click(screen.getAllByRole('button', { name: 'Cadastrar projeto' })[0])
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/observabilidade/loja'))
    expect(created()).toMatchObject({ project: 'loja', name: 'Loja', websiteId: WEBSITE, environmentId: ENVIRONMENT, repository: 'nandobfer/loja', groups: [{ total: { metric: 'loja_requests_total', outcomeLabel: 'result' } }] })
  }, 20_000)

  it('sem alvo, aponta o campo e não grava', async () => {
    show()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Cadastrar projeto' }))[0])
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0)
    expect(created()).toBeUndefined()
  })

  it('recusa do servidor aparece no campo e mantém o preenchimento', async () => {
    mocks.post.mockImplementation(async (url: string) => {
      if (url.endsWith('/check')) return answer(check)
      throw new Refused('Revise os campos', [{ path: ['groups', 0, 'total', 'metric'], message: 'O projeto não expõe esta métrica' }])
    })
    show({ target: 'loja' })
    const card = await screen.findByRole('listitem', { name: 'Métrica loja_requests_total' })
    fireEvent.click(screen.getAllByRole('button', { name: 'Cadastrar projeto' })[0])
    expect(await within(card).findByText('O projeto não expõe esta métrica')).toBeTruthy()
    expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Loja')
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('uma fonte fora do ar não bloqueia as outras e permite tentar de novo', async () => {
    sources = { ...sources, websites: { state: 'unavailable', message: 'Sem resposta em 5 s.', items: [] } }
    metrics = new Refused('O Prometheus não respondeu')
    show({ target: 'loja' })
    expect(await screen.findByText('O Umami não respondeu')).toBeTruthy()
    expect(await screen.findByText('Não foi possível ler as métricas do projeto')).toBeTruthy()
    expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Loja')
    metrics = { project: 'loja', metrics: LOJA, truncated: false, sdk: false, suggested: suggestGroups(LOJA.slice(0, 1)) }
    const message = screen.getByRole('region', { name: 'Métricas' })
    fireEvent.click(within(message).getByRole('button', { name: /tentar/i }))
    expect(await screen.findByRole('listitem', { name: 'Métrica loja_requests_total' })).toBeTruthy()
  })
})

describe('editar projeto', () => {
  it('envia só o que mudou, com a versão lida', async () => {
    show({ id: 'loja' })
    const name = (await screen.findByLabelText('Nome')) as HTMLInputElement
    expect((screen.getByLabelText('Alvo do Prometheus') as HTMLInputElement).disabled).toBe(true)
    fireEvent.change(name, { target: { value: 'Loja nova' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar' })[0])
    await waitFor(() => expect(mocks.put).toHaveBeenCalledWith('/observability/projects/loja', { version: 7, name: 'Loja nova' }))
    expect(await screen.findByText(/Salvo\. A próxima leitura/)).toBeTruthy()
  })

  it('mudar o significado de um valor avisa desde quando vale; mudar um nome, não', async () => {
    show({ id: 'loja' })
    const card = await screen.findByRole('listitem', { name: 'Métrica loja_requests_total' })
    fireEvent.click(await within(card).findByRole('button', { name: /Nomes exibidos/ }))
    const field = within(card).getByLabelText('Nome de /a')
    fireEvent.change(field, { target: { value: '' } })
    await waitFor(() => expect(field.getAttribute('aria-invalid')).toBe('true'))
    fireEvent.change(field, { target: { value: 'Página A' } })
    // O mesmo campo continua na tela: apagar o nome não remonta o bloco nem tira o foco.
    expect(within(card).getByLabelText('Nome de /a')).toBe(field)
    expect(screen.queryByText(/^Vale a partir de/)).toBeNull()
    const meaning = await within(card).findByRole('radiogroup', { name: 'Significado de estranho' })
    fireEvent.click(within(meaning).getAllByRole('radio')[0])
    expect(await screen.findByText(/^Vale a partir de hoje, \d\dh$/)).toBeTruthy()
    expect(screen.getByText('As horas anteriores ficam como estão.')).toBeTruthy()
  })

  it('na prévia, o mapeamento fica travado e os outros campos não', async () => {
    detail = projectOf({ mappingLocked: 'A prévia não muda o mapeamento' })
    show({ id: 'loja' })
    expect(await screen.findByText('A prévia não muda o mapeamento')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Remover loja_requests_total' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByLabelText('Nome') as HTMLInputElement).disabled).toBe(false)
  })

  it('alterado em outro lugar durante a edição: avisa e não apaga o que foi digitado', async () => {
    show({ id: 'loja' })
    fireEvent.change(await screen.findByLabelText('Nome'), { target: { value: 'Meu nome' } })
    detail = projectOf({ version: 9, name: 'Outro', updatedAt: '2026-12-24T12:30:00Z' })
    mocks.handlers.get('observability-updated')!({ project: 'loja', part: 'projects' })
    expect(await screen.findByText(/alterado em outro lugar/, {}, { timeout: 3_000 })).toBeTruthy()
    expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Meu nome')
    fireEvent.click(screen.getByRole('button', { name: /carregar|recarregar/i }))
    await waitFor(() => expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Outro'))
  })

  it('manter o que estou editando preserva o que a outra aba salvou e envia só a minha mudança', async () => {
    show({ id: 'loja' })
    fireEvent.change(await screen.findByLabelText('Nome'), { target: { value: 'Meu nome' } })
    const other = projectOf()
    detail = projectOf({ version: 9, updatedAt: '2026-12-24T12:30:00Z', repository: 'nandobfer/loja', groups: [...other.groups.map((group) => ({ ...group, layer: 'operation' as const })), { ...suggestGroups(LOJA.slice(1))[0]!, id: 'jobs' }] })
    mocks.handlers.get('observability-updated')!({ project: 'loja', part: 'project' })
    fireEvent.click(await screen.findByRole('button', { name: /manter/i }, { timeout: 3_000 }))
    expect(await screen.findByRole('listitem', { name: 'Métrica loja_jobs_total' })).toBeTruthy()
    expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Meu nome')
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar' })[0])
    await waitFor(() => expect(mocks.put).toHaveBeenCalledWith('/observability/projects/loja', { version: 9, name: 'Meu nome' }))
  })

  it('manter sobre o mesmo grupo aponta a métrica em conflito', async () => {
    show({ id: 'loja' })
    const card = await screen.findByRole('listitem', { name: 'Métrica loja_requests_total' })
    const meaning = await within(card).findByRole('radiogroup', { name: 'Significado de estranho' })
    fireEvent.click(within(meaning).getAllByRole('radio')[0])
    detail = projectOf({ version: 9, updatedAt: '2026-12-24T12:30:00Z', groups: projectOf().groups.map((group) => ({ ...group, layer: group.layer === 'request' ? ('operation' as const) : ('request' as const) })) })
    mocks.handlers.get('observability-updated')!({ project: 'loja', part: 'project' })
    fireEvent.click(await screen.findByRole('button', { name: /manter/i }, { timeout: 3_000 }))
    expect(await screen.findByText(/loja_requests_total também mudou em outro lugar/)).toBeTruthy()
  })

  it('duas edições em grupos distintos se juntam; no mesmo grupo vale a minha', () => {
    const [first] = suggestGroups(LOJA.slice(0, 1))
    const [second] = suggestGroups(LOJA.slice(1))
    const base = projectFormValues(projectOf({ groups: [{ ...first!, id: 'a' }, { ...second!, id: 'b' }] }))
    const edit = (index: number, single: string) => ({ ...base, groups: base.groups.map((group, position) => (position === index ? { ...group, histogram: single } : group)) })
    const histograms = (values: typeof base) => values.groups.map(({ id, histogram }) => [id, histogram])
    expect(histograms(rebaseProject(base, edit(0, 'meu'), edit(1, 'dele')))).toEqual([['a', 'meu'], ['b', 'dele']])
    expect(histograms(rebaseProject(base, edit(0, 'meu'), edit(0, 'dele')))[0]).toEqual(['a', 'meu'])
    const [a] = base.groups.map(({ total }) => total.metric)
    expect(conflictingMetrics(base, edit(0, 'meu'), edit(1, 'dele'))).toEqual([])
    expect(conflictingMetrics(base, edit(0, 'meu'), edit(0, 'dele'))).toEqual([a])
    // Removido por mim some; removido lá também, a menos que eu o tenha alterado: aí volta como grupo novo.
    const only = (index: number, values = base) => ({ ...values, groups: [values.groups[index]!] })
    expect(histograms(rebaseProject(base, only(1), edit(1, 'dele')))).toEqual([['b', 'dele']])
    expect(histograms(rebaseProject(base, base, only(0)))).toEqual([['a', base.groups[0]!.histogram]])
    expect(histograms(rebaseProject(base, edit(1, 'meu'), only(0)))).toEqual([['a', base.groups[0]!.histogram], [null, 'meu']])
  })

  it('projeto que não existe leva de volta à lista', async () => {
    detail = new Refused('Projeto não cadastrado', undefined, 'UNKNOWN_PROJECT')
    show({ id: 'x' })
    expect(await screen.findByText('Projeto não encontrado')).toBeTruthy()
  })
})
