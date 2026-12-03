/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { framerMotionMock } from '../../helpers/framer-motion'
import type { EnvironmentDeploySummaryDto, EnvironmentDto } from '@/features/environments/types'

/**
 * Regressões da revisão da OPE-247: deploy recém-iniciado já reabre pelo card antes de a lista ser relida (F2), e o
 * relógio da barra vem da resposta real do servidor, sem recalibrar nas escritas otimistas (F3).
 */

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }))

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), api: { get: mocks.get, post: mocks.post } }))
vi.mock('@/lib/pusher/client', () => ({ acquireChannel: vi.fn(), releaseChannel: vi.fn(), isPusherClientAvailable: () => false }))

import { environmentsKey, useEnvironmentAction, useEnvironments } from '@/features/environments/hooks/useEnvironments'
import { EnvironmentCard, type CardIntent } from '@/features/environments/components/EnvironmentCard'
import { listSkewMs, withStartedDeploy, type EnvironmentsListData } from '@/features/environments/started-deploy'

const NEW_DEPLOY = '6aff3402386f0b26bb310999'

const env = (overrides: Partial<EnvironmentDto> = {}): EnvironmentDto => ({
  id: 'e1',
  name: 'Loja',
  slug: 'loja',
  source: { kind: 'managed', projectName: 'loja', services: [], composeVersion: 1 },
  envKeys: [],
  ports: [],
  healthUrl: null,
  buildOn: 'server',
  runOn: 'server',
  limits: { mode: 'shared', memoryGb: null, cpus: null, swapGb: null },
  limitsConfigured: false,
  deployedLimits: null,
  composeOverrides: null,
  deployedComposeOverrides: null,
  deployedOn: null,
  deployedVersion: null,
  deployedComposeVersion: 1,
  lastDeploy: null,
  deployProgress: null,
  services: [],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
})

const list = (items: EnvironmentDto[], receivedAt: number, checkedAt = new Date(receivedAt).toISOString()): EnvironmentsListData => ({
  items,
  unmanaged: [],
  pcAvailable: true,
  pcReason: null,
  hosts: { server: null, pc: null },
  portLinkHost: null,
  serverAvailable: true,
  serverReason: null,
  serverId: null,
  checkedAt,
  receivedAt,
})

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

/** Os cards como a página monta: dados da consulta e o relógio pela resposta do servidor. */
function Cards({ onIntent }: { onIntent: (intent: CardIntent) => void }) {
  const query = useEnvironments()
  const data = query.data
  if (!data) return null
  const clock = { serverNow: data.checkedAt, skewMs: listSkewMs(data) }
  return (
    <ul>
      {data.items.map((item) => (
        <li key={item.id} data-testid={`card-${item.id}`}>
          <EnvironmentCard env={item} pcAvailable linkHost="h" clock={clock} onIntent={onIntent} />
        </li>
      ))}
    </ul>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // A releitura da lista fica pendente (o servidor ainda inspeciona os Dockers).
  mocks.get.mockImplementation(() => new Promise(() => undefined))
})
afterEach(cleanup)

describe('F2: deploy recém-iniciado com a releitura da lista pendente', () => {
  it('o primeiro deploy já mostra "Implantando" com Ver log e o Último deploy desse deploy; fechar e reabrir pelo card abre o mesmo', async () => {
    client.setQueryData(environmentsKey, list([env()], Date.now()))
    mocks.post.mockResolvedValue({ data: { success: true, data: { deployId: NEW_DEPLOY, output: null } } })
    const onIntent = vi.fn()
    render(<Cards onIntent={onIntent} />, { wrapper })
    expect(screen.getByText('Nenhum deploy ainda')).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Deploy$/ })))
    await waitFor(() => expect(onIntent).toHaveBeenCalledWith({ kind: 'deploy-started', deployId: NEW_DEPLOY }))
    expect(mocks.get).toHaveBeenCalled()
    const strip = screen.getByTestId('environment-deploy-progress')
    fireEvent.click(within(strip).getByRole('button', { name: /Ver log/ }))
    expect(onIntent).toHaveBeenLastCalledWith({ kind: 'open-deploy', deployId: NEW_DEPLOY })
    fireEvent.click(screen.getByRole('button', { name: /Último deploy em andamento/ }))
    expect(onIntent).toHaveBeenLastCalledWith({ kind: 'open-deploy', deployId: NEW_DEPLOY })
  })

  it('regressão F5: redeploy com estimativa e a lista pendente: o card usa o início e a estimativa do servidor (os do modal)', async () => {
    const t0 = Date.now()
    const realStart = new Date(t0 - 30_000).toISOString()
    const previous: EnvironmentDeploySummaryDto = { id: 'old', kind: 'deploy', status: 'success', ref: null, commit: null, buildOn: 'server', runOn: 'server', error: null, startedAt: '2026-12-01T00:00:00.000Z', finishedAt: '2026-12-01T00:02:00.000Z', durationMs: 120_000, version: null, skipBuild: false, resumed: false, composeVersion: null }
    client.setQueryData(environmentsKey, list([env({ lastDeploy: previous, deployedOn: { buildOn: 'server', runOn: 'server' } })], t0))
    const progress = { deployId: NEW_DEPLOY, startedAt: realStart, estimateMs: 120_000, sampleSize: 5, initial: false }
    mocks.post.mockResolvedValue({ data: { success: true, data: { deployId: NEW_DEPLOY, output: null, progress, serverNow: new Date(t0).toISOString() } } })
    const onIntent = vi.fn()
    render(<Cards onIntent={onIntent} />, { wrapper })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Redeploy$/ })))
    await waitFor(() => expect(onIntent).toHaveBeenCalledWith({ kind: 'deploy-started', deployId: NEW_DEPLOY }))
    const strip = screen.getByTestId('environment-deploy-progress')
    expect(strip.querySelector('[data-deploy-progress]')!.getAttribute('data-deploy-progress')).toBe('estimated')
    // 30 s de 2 min: 25%, como o `meta` do mesmo deploy no modal.
    expect(Number(within(strip).getByRole('progressbar').getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(24)
    expect(strip.textContent).toMatch(/há 00:3\d · restam ~01:[23]\d/)
    expect(client.getQueryData<EnvironmentsListData>(environmentsKey)!.items[0]!.deployProgress).toEqual(progress)
  })

  it('regressão F6: Reiniciar de B falha depois de A iniciar o deploy: A mantém Implantando e Ver log; só os serviços de B voltam', async () => {
    const b = env({ id: 'e2', name: 'CRM', slug: 'crm', deployedOn: { buildOn: 'server', runOn: 'server' }, services: [{ service: 'app', container: 'crm-app-1', state: 'running', status: 'Up', ports: '', listen: [], cpu: null, memory: null, version: null, limits: null, usage: { cpuPercent: null, memoryBytes: null, swapBytes: null, diskBytes: null, volumes: [], diskCheckedAt: null } }] })
    client.setQueryData(environmentsKey, list([env(), b], Date.now()))
    let failRestart!: (error: Error) => void
    mocks.post.mockImplementation((url: string) => (url.includes('/e2/') ? new Promise((_resolve, reject) => (failRestart = reject)) : Promise.resolve({ data: { success: true, data: { deployId: NEW_DEPLOY, output: null, progress: null } } })))
    const { renderHook } = await import('@testing-library/react')
    const restart = renderHook(() => useEnvironmentAction('e2'), { wrapper })
    const deploy = renderHook(() => useEnvironmentAction('e1'), { wrapper })
    await act(async () => {
      restart.result.current.mutate({ action: 'restart' })
    })
    expect(client.getQueryData<EnvironmentsListData>(environmentsKey)!.items[1]!.services[0]!.state).toBe('restarting')
    await act(async () => {
      deploy.result.current.mutate({ action: 'deploy', ref: '' })
    })
    await waitFor(() => expect(client.getQueryData<EnvironmentsListData>(environmentsKey)!.items[0]!.lastDeploy?.id).toBe(NEW_DEPLOY))
    await act(async () => {
      failRestart(new Error('falhou'))
    })
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled())
    const cached = client.getQueryData<EnvironmentsListData>(environmentsKey)!
    expect(cached.items[0]!.lastDeploy).toMatchObject({ id: NEW_DEPLOY, status: 'running' })
    expect(cached.items[0]!.deployProgress?.deployId).toBe(NEW_DEPLOY)
    expect(cached.items[1]!.services[0]!.state).toBe('running')
  })

  it('regressão F8: deploy que já falhou quando a ação respondeu, com a lista pendente: o card mostra a falha, nunca "Implantando"', async () => {
    client.setQueryData(environmentsKey, list([env({ deployedOn: { buildOn: 'server', runOn: 'server' } })], Date.now()))
    const finished: EnvironmentDeploySummaryDto = { id: NEW_DEPLOY, kind: 'deploy', status: 'failed', ref: null, commit: null, buildOn: 'server', runOn: 'server', error: 'build falhou', startedAt: new Date(Date.now() - 2_000).toISOString(), finishedAt: new Date().toISOString(), durationMs: 2_000, version: null, skipBuild: false, resumed: false, composeVersion: null }
    mocks.post.mockResolvedValue({ data: { success: true, data: { deployId: NEW_DEPLOY, output: null, progress: null, finished, serverNow: new Date().toISOString() } } })
    const onIntent = vi.fn()
    render(<Cards onIntent={onIntent} />, { wrapper })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Redeploy$/ })))
    await waitFor(() => expect(onIntent).toHaveBeenCalledWith({ kind: 'deploy-started', deployId: NEW_DEPLOY }))
    expect(screen.queryByTestId('environment-deploy-progress')).toBeNull()
    expect(screen.queryByText('Implantando')).toBeNull()
    expect(screen.getByRole('button', { name: /^Redeploy$/ }).hasAttribute('disabled')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: /Último deploy com falha/ }))
    expect(onIntent).toHaveBeenLastCalledWith({ kind: 'open-deploy', deployId: NEW_DEPLOY })
  })

  it('regressão F8 (rodada 4): a lista já tem o MESMO deploy em andamento quando o POST volta encerrado: o card recebe o resultado e sai de "Implantando"', async () => {
    const startedAt = new Date(Date.now() - 3_000).toISOString()
    const runningSame: EnvironmentDeploySummaryDto = { id: NEW_DEPLOY, kind: 'deploy', status: 'running', ref: null, commit: null, buildOn: 'server', runOn: 'server', error: null, startedAt, finishedAt: null, durationMs: null, version: null, skipBuild: false, resumed: false, composeVersion: null }
    const finished: EnvironmentDeploySummaryDto = { ...runningSame, status: 'failed', error: 'build falhou', finishedAt: new Date().toISOString(), durationMs: 3_000 }
    // POST pendente; enquanto isso a leitura disparada pelo evento de início grava o deploy como em andamento.
    let answer!: (value: unknown) => void
    mocks.post.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    client.setQueryData(environmentsKey, list([env({ deployedOn: { buildOn: 'server', runOn: 'server' } })], Date.now()))
    const onIntent = vi.fn()
    render(<Cards onIntent={onIntent} />, { wrapper })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Redeploy$/ })))
    await act(async () => {
      client.setQueryData(environmentsKey, list([env({ deployedOn: { buildOn: 'server', runOn: 'server' }, lastDeploy: runningSame, deployProgress: { deployId: NEW_DEPLOY, startedAt, estimateMs: 60_000, sampleSize: 3, initial: false } })], Date.now()))
    })
    await waitFor(() => expect(screen.getByTestId('environment-deploy-progress')).toBeTruthy())
    await act(async () => answer({ data: { success: true, data: { deployId: NEW_DEPLOY, output: null, progress: null, finished, serverNow: new Date().toISOString() } } }))
    await waitFor(() => expect(onIntent).toHaveBeenCalledWith({ kind: 'deploy-started', deployId: NEW_DEPLOY }))
    expect(screen.queryByTestId('environment-deploy-progress')).toBeNull()
    expect(screen.getByRole('button', { name: /Último deploy com falha/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Redeploy$/ }).hasAttribute('disabled')).toBe(false)
    expect(client.getQueryData<EnvironmentsListData>(environmentsKey)!.items[0]!.deployProgress).toBeNull()
  })

  it('estados já conhecidos e deploys mais novos na lista ficam como estão', () => {
    const base: EnvironmentDeploySummaryDto = { id: NEW_DEPLOY, kind: 'deploy', status: 'failed', ref: null, commit: null, buildOn: 'server', runOn: 'server', error: 'x', startedAt: '2026-12-03T10:00:00.000Z', finishedAt: '2026-12-03T10:00:05.000Z', durationMs: 5_000, version: null, skipBuild: false, resumed: false, composeVersion: null }
    const started = { environmentId: 'e1', deployId: NEW_DEPLOY, kind: 'deploy' as const, ref: null }
    // O mesmo deploy já terminado na lista (ex.: sucesso lido depois) não é trocado pelo resumo da resposta.
    const known = list([env({ lastDeploy: { ...base, status: 'success', error: null } })], 1_000)
    expect(withStartedDeploy(known, { ...started, finished: base }, 2_000).items[0]!.lastDeploy!.status).toBe('success')
    // Um deploy mais novo já na lista vale mais que a resposta deste.
    const newer = list([env({ lastDeploy: { ...base, id: 'newer', status: 'running', startedAt: '2026-12-03T10:01:00.000Z', finishedAt: null, durationMs: null } })], 1_000)
    expect(withStartedDeploy(newer, { ...started, finished: base }, 2_000).items[0]!.lastDeploy!.id).toBe('newer')
    expect(withStartedDeploy(newer, { ...started, progress: { deployId: NEW_DEPLOY, startedAt: base.startedAt, estimateMs: null, sampleSize: 0, initial: false } }, 2_000).items[0]!.lastDeploy!.id).toBe('newer')
  })

  it('redeploy: o rodapé deixa de abrir a execução anterior', () => {
    const previous: EnvironmentDeploySummaryDto = { id: 'old', kind: 'deploy', status: 'success', ref: 'main', commit: null, buildOn: 'server', runOn: 'server', error: null, startedAt: '2026-12-01T00:00:00.000Z', finishedAt: '2026-12-01T00:02:00.000Z', durationMs: 120_000, version: null, skipBuild: false, resumed: false, composeVersion: null }
    const next = withStartedDeploy(list([env({ lastDeploy: previous, deployedOn: { buildOn: 'server', runOn: 'server' } })], 1_000), { environmentId: 'e1', deployId: NEW_DEPLOY, kind: 'deploy', ref: null }, 5_000)
    expect(next.items[0]!.lastDeploy).toMatchObject({ id: NEW_DEPLOY, status: 'running' })
    expect(next.items[0]!.deployProgress).toMatchObject({ deployId: NEW_DEPLOY, estimateMs: null })
  })

  it('a leitura seguinte do servidor reconcilia (o item passa a ser o que o servidor mandou)', () => {
    const started = withStartedDeploy(list([env()], 1_000), { environmentId: 'e1', deployId: NEW_DEPLOY, kind: 'deploy', ref: null }, 5_000)
    // O mesmo deploy já na lista do servidor não é sobrescrito pelo otimista.
    const fromServer = list([env({ lastDeploy: { ...started.items[0]!.lastDeploy!, startedAt: '2026-12-03T10:00:00.000Z' } })], 6_000)
    expect(withStartedDeploy(fromServer, { environmentId: 'e1', deployId: NEW_DEPLOY, kind: 'deploy', ref: null }, 7_000).items[0]!.lastDeploy!.startedAt).toBe('2026-12-03T10:00:00.000Z')
  })

  it('o início otimista usa o relógio do servidor (diferença medida na resposta da lista)', () => {
    // Navegador 30 s adiantado: chegou em 130_000, o servidor carimbou 100_000.
    const started = withStartedDeploy(list([env()], 130_000, new Date(100_000).toISOString()), { environmentId: 'e1', deployId: NEW_DEPLOY, kind: 'deploy', ref: null }, 140_000)
    expect(started.items[0]!.lastDeploy!.startedAt).toBe(new Date(110_000).toISOString())
  })
})

describe('F3: relógio da barra pela resposta do servidor', () => {
  afterEach(() => vi.useRealTimers())

  it('reiniciar outro ambiente 8 s depois da leitura não faz a barra do deploy em andamento voltar', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const t0 = Date.now()
    const startedAt = new Date(t0 - 60_000).toISOString()
    const running: EnvironmentDeploySummaryDto = { id: NEW_DEPLOY, kind: 'deploy', status: 'running', ref: null, commit: null, buildOn: 'server', runOn: 'server', error: null, startedAt, finishedAt: null, durationMs: null, version: null, skipBuild: false, resumed: false, composeVersion: null }
    const a = env({ lastDeploy: running, deployedOn: { buildOn: 'server', runOn: 'server' }, deployProgress: { deployId: NEW_DEPLOY, startedAt, estimateMs: 600_000, sampleSize: 5, initial: false } })
    const b = env({ id: 'e2', name: 'CRM', slug: 'crm', deployedOn: { buildOn: 'server', runOn: 'server' }, services: [{ service: 'app', container: 'crm-app-1', state: 'running', status: 'Up', ports: '', listen: [], cpu: null, memory: null, version: null, limits: null, usage: { cpuPercent: null, memoryBytes: null, swapBytes: null, diskBytes: null, volumes: [], diskCheckedAt: null } }] })
    client.setQueryData(environmentsKey, list([a, b], t0))
    mocks.post.mockImplementation(() => new Promise(() => undefined))
    render(<Cards onIntent={vi.fn()} />, { wrapper })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000)
    })
    const detail = () => screen.getByTestId('environment-deploy-progress').textContent ?? ''
    expect(detail()).toMatch(/há 01:0[89]/)
    // Escrita otimista em B (Reiniciar): o `dataUpdatedAt` muda, os carimbos da resposta não.
    const { result } = await import('@testing-library/react').then(({ renderHook }) => renderHook(() => useEnvironmentAction('e2'), { wrapper }))
    await act(async () => {
      result.current.mutate({ action: 'restart' })
      await vi.advanceTimersByTimeAsync(300)
    })
    const cached = client.getQueryData<EnvironmentsListData>(environmentsKey)!
    expect(cached.items[1]!.services[0]!.state).toBe('restarting')
    expect(client.getQueryState(environmentsKey)!.dataUpdatedAt - t0).toBeGreaterThanOrEqual(8_000)
    expect(cached.receivedAt).toBe(t0)
    expect(listSkewMs(cached)).toBe(0)
    expect(detail()).toMatch(/há 01:0[89]/)
  })
})
