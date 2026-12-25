/** @vitest-environment happy-dom */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssociationDto, ComparisonDto, ObservabilityEnvelope, ObservabilityProjectDetailDto, OperationDto, ProjectDto, StatsDto } from '@/features/observability/types'

/** Telas da observabilidade (OPE-276) com os hooks reais; só o HTTP é simulado. */

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
  put: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  interaction: { ok: vi.fn(), error: vi.fn(), cancel: vi.fn() },
  start: vi.fn(),
  handlers: new Map<string, (payload: unknown) => void>(),
  telemetry: {} as { start?: unknown },
}))
mocks.telemetry.start = mocks.start
vi.mock('framer-motion', async () => (await import('../../helpers/framer-motion')).framerMotionMock())
vi.mock('next/navigation', () => ({ usePathname: () => window.location.pathname, useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams(window.location.search) }))
vi.mock('@/lib/api', () => ({
  api: { get: mocks.get, post: mocks.post, put: mocks.put },
  unwrapApi: (body: { data: unknown }) => body.data,
  apiErrorMessage: (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback),
}))
vi.mock('@/lib/pusher/client', () => ({
  isPusherClientAvailable: () => true,
  acquireChannel: () => ({ bind: (event: string, handler: (payload: unknown) => void) => mocks.handlers.set(event, handler), unbind: (event: string) => mocks.handlers.delete(event) }),
  releaseChannel: vi.fn(),
}))
vi.mock('@nandobfer/integracoes/telemetria/react', () => ({ useTelemetry: () => mocks.telemetry }))
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('@/features/observability/components/SeriesCharts', () => ({ SeriesCharts: ({ onRange }: { onRange: (from: string, to: string) => void }) => <button onClick={() => onRange('2026-12-22T17:00:00.000Z', '2026-12-22T18:00:00.000Z')}>pico das 14h</button>, SeriesChartsSkeleton: () => <div /> }))

import { ProjectPage } from '@/features/observability/components/ProjectPage'
import { ProjectsPage } from '@/features/observability/components/ProjectsPage'
import { ReturnLink } from '@/features/observability/components/ReturnLink'
import { TaskObservabilityTab } from '@/features/observability/components/TaskObservabilityTab'

const stats = (change: Partial<StatsDto> = {}): StatsDto => ({ count: 120, estimated: 120, sampling: 1, ok: 117, attempts: 120, errors: 3, cancelled: 0, unclassified: 0, errorRate: 0.025, errorTypes: [], averageMs: 250, p50: { ms: 100, above: false }, p95: { ms: 1_000, above: true }, ...change })
const operation = (name: string, label: string, change: Partial<OperationDto> = {}): OperationDto => ({ ...stats(), operation: name, label, feature: 'tasks', featureLabel: 'Tarefas', layer: 'request', ...change }) as OperationDto
const envelope = <T,>(data: T, change: Partial<ObservabilityEnvelope<T>> = {}): ObservabilityEnvelope<T> => ({
  evidenceId: 'obs_0123456789abcdef',
  query: 'overview',
  project: 'opex',
  environment: 'production',
  unit: { count: 'medições', duration: 'ms', rate: 'fração de 0 a 1' },
  window: { from: '2026-12-17T12:00:00Z', to: '2026-12-24T12:00:00Z', timeZone: 'America/Sao_Paulo', resolution: null },
  sample: [],
  coverage: { state: 'ok', ratio: 1 },
  approximate: false,
  sources: [],
  gaps: [],
  generatedAt: '2026-12-24T12:00:00Z',
  data,
  ...change,
})
const association = (change: Partial<AssociationDto> = {}): AssociationDto => ({ operation: 'api.tasks', label: 'API de tarefas', feature: 'tasks', task: { id: 't1', code: 'OPE-1', title: 'Lista de tarefas', epicId: null, epicCode: null }, state: 'hypothesis', reason: 'Foi medida pela primeira vez na versão 1.0.0.', releases: [{ id: 'b2', label: '1.0.0' }], since: null, history: [], ...change })
const associations = (items: AssociationDto[]) => envelope({ items, total: items.length, page: 1, pageSize: 50, changes: [], operations: 3, linked: 0 })

const detail = (change: Partial<ObservabilityProjectDetailDto> = {}): ObservabilityProjectDetailDto => ({ id: 'opex', name: 'Opex', website: null, websiteHint: null, environment: null, repository: null, groups: [], sdkNames: [], sdk: null, mappingSince: null, mappingLocked: null, consolidated: true, archivable: true, archivedAt: null, version: 3, updatedAt: '2026-12-24T12:00:00Z', updatedBy: { name: 'dono', via: 'screen' }, ...change })
let registration: ObservabilityProjectDetailDto

/** Resposta de cada consulta do contrato. */
let answers: Record<string, unknown>
const asked = (query: string) => mocks.post.mock.calls.map(([, body]) => body as Record<string, unknown>).filter((body) => body.query === query)

const show = (ui: ReactNode, path = '/observabilidade/opex') => {
  window.history.replaceState(null, '', path)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}
const page = (search = '') => show(<ProjectPage project="opex" name="Opex" archivedAt={null} />, `/observabilidade/opex${search}`)

beforeEach(() => {
  for (const mock of [mocks.post, mocks.get, mocks.put, mocks.start, ...Object.values(mocks.toast), ...Object.values(mocks.interaction)]) mock.mockReset()
  mocks.start.mockReturnValue(mocks.interaction)
  mocks.handlers.clear()
  registration = detail()
  answers = {
    overview: envelope({ totals: [], worsened: [], changes: [], behavior: null, release: null }),
    operations: envelope({ items: [operation('api.tasks', 'API de tarefas'), operation('api.other', 'Demais rotas', { count: 900, errorRate: null, errors: 0, attempts: 0, p50: null, p95: null })], total: 2 }),
    series: envelope({ layers: [] }),
    evidence: envelope({ items: [], total: 0, page: 1, pageSize: 50 }),
    associations: associations([association()]),
  }
  mocks.post.mockImplementation(async (_url: string, { query }: { query: string }) => {
    const answer = answers[query]
    if (answer instanceof Error) throw answer
    return { data: { data: answer } }
  })
  mocks.get.mockImplementation(async (url: string) => {
    if (url === '/observability/options') return { data: { data: { environments: ['production'], releases: [], features: [], operations: [{ value: 'api.tasks', label: 'API de tarefas', feature: 'tasks' }], tasks: [], epics: [] } } }
    if (url === '/observability/health') return { data: { data: { reads: [{ query: 'series', stats: stats() }], detail: stats(), association: { operations: 3, linked: 1 }, lastRunAt: null, consolidatedUntil: null, lastError: null, registry: { save: stats(), check: stats() } } } }
    if (url === '/observability/projects/opex') return { data: { data: registration } }
    return { data: { data: answers.task } }
  })
})
afterEach(cleanup)

describe('lista de projetos', () => {
  const signal = (state: ProjectDto['prometheus']['state'], message: string) => ({ state, message, checkedAt: null })
  const project = (change: Partial<ProjectDto>): ProjectDto => ({ id: 'opex', name: 'Opex', mapped: true, archivedAt: null, deliveries: signal('ok', 'Versões e entregas.'), prometheus: signal('ok', 'O alvo responde.'), umami: signal('missing', 'Nenhum site com o domínio.'), instrumentation: signal('partial', 'Métricas próprias.'), collection: signal('unchecked', 'Ainda não consolidado.'), release: null, ...change })

  it('mostra a situação de cada fonte em separado e só abre projeto com métricas mapeadas', async () => {
    answers.projects = envelope([project({}), project({ id: 'novo', name: 'novo', mapped: false }), project({ id: 'velho', name: 'Velho', archivedAt: '2026-12-20T12:00:00Z' })])
    show(<ProjectsPage />, '/observabilidade')
    expect((await screen.findByRole('link', { name: 'Opex' })).getAttribute('href')).toBe('/observabilidade/opex')
    expect(screen.queryByRole('link', { name: 'novo' })).toBeNull()
    for (const label of ['Não encontrado', 'Parcial', 'Não verificado']) expect(screen.getAllByText(label)).toHaveLength(2)
    expect(screen.getAllByText('Em dia')).toHaveLength(4)
    expect(screen.getByRole('link', { name: 'Cadastrar novo' }).getAttribute('href')).toBe('/observabilidade/projetos/novo?alvo=novo')
    expect(screen.getByRole('link', { name: 'Adicionar projeto' }).getAttribute('href')).toBe('/observabilidade/projetos/novo')
    expect(screen.queryByText('Velho')).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Arquivados (1)' }))
    expect((await screen.findByRole('link', { name: 'Velho' })).getAttribute('href')).toBe('/observabilidade/velho')
    expect(screen.queryByText('Opex')).toBeNull()
  })

  it('falha mostra o motivo e permite tentar de novo', async () => {
    answers.projects = new Error('Sem conexão')
    show(<ProjectsPage />, '/observabilidade')
    expect(await screen.findByText('Sem conexão')).toBeTruthy()
    answers.projects = envelope([project({})])
    fireEvent.click(screen.getByRole('button', { name: /tentar/i }))
    expect(await screen.findByRole('link', { name: 'Opex' })).toBeTruthy()
  })
})

describe('página do projeto', () => {
  it('os filtros da URL vão para a consulta e trocar de aba os mantém', async () => {
    page('?periodo=30d&tarefas=t1&pagina=3')
    await waitFor(() => expect(asked('overview')[0]).toMatchObject({ project: 'opex', period: '30d', tasks: ['t1'], environment: 'production' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Operações' }))
    await waitFor(() => expect(asked('operations')[0]).toMatchObject({ period: '30d', tasks: ['t1'] }))
    const params = new URLSearchParams(window.location.search)
    expect([params.get('aba'), params.get('periodo'), params.get('pagina')]).toEqual(['operacoes', '30d', null])
  })

  it('mostra a taxa com a base, o percentil como faixa e "—" sem base', async () => {
    page('?aba=operacoes')
    const row = (await screen.findByRole('link', { name: 'API de tarefas' })).closest('tr')!
    for (const text of ['2,5%', '3 de 120', 'até 100 ms', 'acima de 1 s']) expect(within(row).getByText(text)).toBeTruthy()
    const other = screen.getByRole('link', { name: 'Demais rotas' }).closest('tr')!
    expect(within(other).getAllByText('—')).toHaveLength(3)
    // Mais usadas primeiro.
    expect(row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
  })

  it('avisa fonte fora do ar, coleta parcial e lacunas', async () => {
    answers.overview = envelope({ totals: [], worsened: [], changes: [], behavior: null, release: null }, { coverage: { state: 'partial', ratio: 0.6 }, sources: [{ id: 'prometheus', state: 'unavailable', message: 'O Prometheus não respondeu' }], gaps: [{ kind: 'expired', message: 'Parte do período já foi apagada.' }] })
    page()
    expect(await screen.findByText('O Prometheus não respondeu')).toBeTruthy()
    expect(screen.getByText('Parte do período já foi apagada.')).toBeTruthy()
    expect(screen.getByText(/60%/)).toBeTruthy()
  })

  it('projeto que não informa o resultado não mostra 0% de erro', async () => {
    answers.operations = envelope({ items: [operation('http.all', 'Requisições', { count: 1_000, ok: 0, errors: 0, attempts: 0, unclassified: 1_000, errorRate: null })], total: 1 })
    page('?aba=operacoes')
    const row = (await screen.findByRole('link', { name: 'Requisições' })).closest('tr')!
    expect(within(row).getByText('sem resultado informado')).toBeTruthy()
    expect(row.textContent).not.toContain('0%')
  })

  it('intervalo sem nenhuma hora cheia não parece falta de uso', async () => {
    const gaps: ObservabilityEnvelope<unknown>['gaps'] = [{ kind: 'no_full_hour', message: 'Nenhuma hora cheia de 14:00 a 14:20.' }]
    const side = { label: 'Período', from: '2026-12-24T17:00:00Z', to: '2026-12-24T17:20:00Z', releaseId: null, coverage: { state: 'unknown', ratio: null } }
    answers.overview = envelope({ totals: [], worsened: [], changes: [], behavior: null, release: null }, { gaps })
    answers.operations = envelope({ items: [], total: 0 }, { gaps })
    answers.compare = envelope({ a: side, b: side, totals: [], items: [] }, { gaps })
    page()
    expect(await screen.findByText('Nenhuma hora cheia no intervalo')).toBeTruthy()
    for (const tab of ['Operações', 'Comparar']) {
      fireEvent.click(screen.getByRole('radio', { name: tab }))
      await waitFor(() => expect(asked(tab === 'Comparar' ? 'compare' : 'operations').length).toBeGreaterThan(0))
      expect(await screen.findByText('Nenhuma hora cheia no intervalo')).toBeTruthy()
    }
  })

  it('o ponto escolhido no gráfico vira o intervalo de todas as abas e do detalhe', async () => {
    const interval = { from: '2026-12-22T17:00:00.000Z', to: '2026-12-22T18:00:00.000Z' }
    answers.overview = envelope({ totals: [{ layer: 'request', current: stats(), previous: stats() }], worsened: [], changes: [], behavior: null, release: null })
    answers.series = envelope({ layers: [{ layer: 'request', points: [] }] })
    page('?operacoes=api.tasks')
    fireEvent.click(await screen.findByRole('button', { name: 'pico das 14h' }))
    await waitFor(() => expect(asked('overview').at(-1)).toMatchObject({ ...interval, operations: ['api.tasks'] }))
    expect(asked('overview').at(-1)!.period).toBeUndefined()
    // No fuso das medições, não no do navegador.
    expect((screen.getByLabelText('Início do intervalo') as HTMLInputElement).value).toBe('2026-12-22T14:00')
    fireEvent.click(screen.getByRole('radio', { name: 'Evidências' }))
    await waitFor(() => expect(asked('evidence').at(-1)).toMatchObject(interval))
    fireEvent.click(screen.getByRole('radio', { name: 'Operações' }))
    fireEvent.click(await screen.findByRole('link', { name: 'API de tarefas' }))
    await screen.findByRole('dialog')
    await waitFor(() => expect(asked('associations').at(-1)).toMatchObject(interval))
    expect(asked('operations').at(-1)).toMatchObject(interval)
  })

  it('o intervalo também se digita; inválido volta ao anterior e um período pronto o desfaz', async () => {
    page('?de=2026-12-22T17:00:00.000Z&ate=2026-12-22T18:00:00.000Z')
    const end = () => screen.getByLabelText('Fim do intervalo') as HTMLInputElement
    fireEvent.change(end(), { target: { value: '2026-12-22T16:30' } })
    fireEvent.blur(end())
    await waitFor(() => expect(asked('overview').at(-1)).toMatchObject({ to: '2026-12-22T19:30:00.000Z' }))
    fireEvent.change(end(), { target: { value: '2026-12-20T10:00' } })
    fireEvent.blur(end())
    expect(mocks.toast.error).toHaveBeenCalledWith('O início deve ser antes do fim')
    expect(end().value).toBe('2026-12-22T16:30')
    fireEvent.click(screen.getByRole('radio', { name: '30 dias' }))
    await waitFor(() => expect(asked('overview').at(-1)).toMatchObject({ period: '30d' }))
    expect(window.location.search).toBe('?periodo=30d')
  })

  it('comparação sem base diz "Inconclusivo", nunca "estável"', async () => {
    const comparison: ComparisonDto = { a: stats(), b: stats({ count: 12, attempts: 12, errors: 0, errorRate: 0 }), delta: { count: -108, countRatio: -0.9, errorRate: -0.025, averageMs: 0 }, errorRateInterval: { low: -0.07, high: 0.2 }, verdict: 'inconclusive', alerts: ['Poucas medições: um dos lados tem 12 (o mínimo é 30).'] }
    const side = { label: 'Período', from: '2026-12-17T12:00:00Z', to: '2026-12-24T12:00:00Z', releaseId: null, coverage: { state: 'ok', ratio: 1 } }
    answers.compare = envelope({ a: side, b: side, totals: [{ layer: 'request', ...comparison }], items: [{ operation: 'api.tasks', label: 'API de tarefas', feature: 'tasks', featureLabel: 'Tarefas', layer: 'request', ...comparison }] })
    page('?aba=comparar')
    expect((await screen.findAllByText('Inconclusivo')).length).toBe(2)
    expect(screen.getByText('2,5% (3 de 120) → 0% (0 de 12)')).toBeTruthy()
    expect(screen.getByText('Poucas medições: um dos lados tem 12 (o mínimo é 30).')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/estável/i)
  })

  it('entre versões, só consulta com duas versões diferentes', async () => {
    page('?aba=comparar&comparar=versao&a=b1&b=b1')
    expect(await screen.findByText('Escolha duas versões diferentes')).toBeTruthy()
    expect(asked('compare')).toHaveLength(0)
  })

  it('o evento do projeto relê a tela; o de outro projeto não', async () => {
    page()
    await waitFor(() => expect(asked('overview')).toHaveLength(1))
    await act(async () => mocks.handlers.get('observability-updated')!({ project: 'zaturno', part: 'hours' }))
    expect(asked('overview')).toHaveLength(1)
    act(() => mocks.handlers.get('observability-updated')!({ project: 'opex', part: 'hours' }))
    await waitFor(() => expect(asked('overview')).toHaveLength(2))
  })
})

describe('detalhe da operação', () => {
  it('abre no histórico com os filtros, mede até os indicadores e o Voltar fecha', async () => {
    page('?aba=operacoes&periodo=30d')
    const before = window.history.length
    fireEvent.click(await screen.findByRole('link', { name: 'API de tarefas' }))
    const dialog = await screen.findByRole('dialog')
    expect(window.location.search).toContain('detalhe=api.tasks')
    expect(window.location.search).toContain('periodo=30d')
    expect(window.history.length).toBe(before + 1)
    await waitFor(() => expect(asked('operations')).toContainEqual(expect.objectContaining({ operations: ['api.tasks'], period: '30d' })))
    expect(await within(dialog).findByText('Lista de tarefas')).toBeTruthy()
    expect(mocks.start).toHaveBeenCalledWith('observability.detail.open')
    await waitFor(() => expect(mocks.interaction.ok).toHaveBeenCalled())
    act(() => {
      window.history.replaceState(null, '', '/observabilidade/opex?aba=operacoes&periodo=30d')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('Ctrl + clique deixa o navegador abrir outra aba', async () => {
    page('?aba=operacoes')
    fireEvent.click(await screen.findByRole('link', { name: 'API de tarefas' }), { ctrlKey: true })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('aberto por link direto, fechar tira só o detalhe da URL', async () => {
    page('?aba=operacoes&periodo=30d&detalhe=api.tasks')
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(window.location.search).toBe('?aba=operacoes&periodo=30d'))
  })
})

describe('vínculos na tela', () => {
  it('confirmar muda na hora, sem esperar o servidor', async () => {
    let finish = (_value: unknown) => {}
    mocks.put.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    page('?aba=associacoes')
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar' }))
    expect(await screen.findByText('Confirmada')).toBeTruthy()
    expect(mocks.put).toHaveBeenCalledWith('/observability/links', { project: 'opex', operation: 'api.tasks', taskId: 't1', state: 'confirmed', origin: 'hypothesis' })
    answers.associations = associations([association({ state: 'confirmed', reason: null })])
    await act(async () => finish({ data: { data: { state: 'confirmed' } } }))
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith('Vínculo confirmado'))
    expect(screen.getByRole('button', { name: 'Desfazer' })).toBeTruthy()
  })

  it('a página vem do servidor', async () => {
    answers.associations = envelope({ ...associations([association()]).data, total: 120 })
    page('?aba=associacoes')
    expect(await screen.findByText('Página 1 de 3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
    await waitFor(() => expect(asked('associations').at(-1)).toMatchObject({ page: 2 }))
  })

  it('recusa do servidor devolve a hipótese e avisa', async () => {
    mocks.put.mockRejectedValue(new Error('A tarefa foi removida'))
    page('?aba=associacoes')
    const refuse = await screen.findByRole('button', { name: 'Recusar' })
    // Sem resposta da releitura: só a reversão pode trazer a hipótese de volta.
    mocks.post.mockReturnValue(new Promise(() => {}))
    fireEvent.click(refuse)
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('A tarefa foi removida'))
    expect(await screen.findByText('Hipótese')).toBeTruthy()
  })

  it('a tarefa abre com o caminho de volta, filtros incluídos', async () => {
    page('?aba=associacoes&periodo=30d')
    const href = (await screen.findByRole('link', { name: /OPE-1/ })).getAttribute('href')!
    const target = new URL(href, 'http://opex.local')
    expect(target.pathname).toBe('/tarefas/ope-1')
    cleanup()
    show(<ReturnLink />, `${target.pathname}${target.search}`)
    expect(screen.getByRole('link', { name: 'Voltar à observabilidade' }).getAttribute('href')).toBe('/observabilidade/opex?aba=associacoes&periodo=30d')
    cleanup()
    show(<ReturnLink />, '/tarefas/ope-1')
    expect(screen.queryByRole('link')).toBeNull()
  })
})

describe('projeto arquivado', () => {
  const zaturno = () => show(<ProjectPage project="zaturno" name="Zaturno" archivedAt={registration.archivedAt} />, '/observabilidade/zaturno?aba=associacoes')
  beforeEach(() => {
    const get = mocks.get.getMockImplementation()!
    mocks.get.mockImplementation(async (url: string) => (url === '/observability/projects/zaturno' ? { data: { data: registration } } : get(url)))
    const post = mocks.post.getMockImplementation()!
    mocks.post.mockImplementation(async (url: string, body: { query: string }) => {
      if (!/archive|restore/.test(url)) return post(url, body)
      registration = { ...registration, archivedAt: url.endsWith('/archive') ? '2026-12-24T12:00:00Z' : null, version: registration.version + 1 }
      return { data: { data: registration } }
    })
  })

  it('arquivar pede confirmação, avisa na página e deixa os vínculos só para leitura; restaurar desfaz', async () => {
    registration = detail({ id: 'zaturno', name: 'Zaturno' })
    zaturno()
    expect(await screen.findByRole('button', { name: 'Confirmar' })).toBeTruthy()
    const button = screen.getAllByRole('button', { name: 'Arquivar' })[0]!
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
    fireEvent.click(button)
    const dialog = await screen.findByRole('alertdialog').catch(() => screen.findByRole('dialog'))
    expect(within(dialog).getByText('O período arquivado fica como lacuna, mesmo depois de restaurar.')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Arquivar' }))
    expect(await screen.findByText(/Projeto arquivado em/)).toBeTruthy()
    expect(mocks.post).toHaveBeenCalledWith('/observability/projects/zaturno/archive', { version: 3 })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/observability/projects/zaturno/restore', { version: 4 }))
    await waitFor(() => expect(screen.queryByText(/Projeto arquivado em/)).toBeNull())
  })
})

describe('aba da tarefa', () => {
  it('sem medição convida a abrir o painel; com entrega, mostra versões e vínculos', async () => {
    answers.task = { projects: [] }
    show(<TaskObservabilityTab taskId="t1" />, '/tarefas/ope-1')
    expect((await screen.findByRole('link', { name: 'Abrir a observabilidade' })).getAttribute('href')).toBe('/observabilidade')
    cleanup()
    answers.task = { projects: [{ id: 'opex', name: 'Opex', archived: false, state: 'ok', releases: [{ id: 'b2', label: '1.0.0', startedAt: '2026-12-23T12:00:00Z' }], confirmed: [association({ state: 'confirmed' })], hypotheses: [] }] }
    show(<TaskObservabilityTab taskId="t1" />, '/tarefas/ope-1')
    expect((await screen.findByRole('link', { name: 'Opex' })).getAttribute('href')).toBe('/observabilidade/opex?tarefas=t1')
    expect(screen.getByRole('link', { name: 'API de tarefas' }).getAttribute('href')).toBe('/observabilidade/opex?detalhe=api.tasks')
  })

  it('nome longo de projeto e de operação quebra linha em vez de ser cortado (OPE-284)', async () => {
    const project = 'Projeto com um nome bem longo para caber em 320 px'
    const operation = 'Operação com um rótulo bem longo para caber em 320 px'
    answers.task = { projects: [{ id: 'opex', name: project, archived: false, state: 'ok', releases: [], confirmed: [association({ state: 'confirmed', label: operation })], hypotheses: [] }] }
    show(<TaskObservabilityTab taskId="t1" />, '/tarefas/ope-1')
    await screen.findByRole('link', { name: project })
    for (const name of [project, operation]) expect([...screen.getByRole('link', { name }).classList]).toEqual(expect.arrayContaining(['block', 'whitespace-normal', 'break-words']))
  })
})
