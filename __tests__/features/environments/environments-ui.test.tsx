/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'
import type { DeployEvent, DeployStreamEvent, EnvironmentDeploySummaryDto, EnvironmentDto, UnmanagedProjectDto } from '@/features/environments/types'

/** Ambientes: regras de tela, opções de máquina com o PC fechado, histórico, log, mover e não gerenciados (o card fica em `environment-card-ui`). */

const mocks = vi.hoisted(() => ({
  action: vi.fn(),
  deploys: { isLoading: false, isError: false, data: [] as unknown[], error: null, refetch: vi.fn() },
  readNdjson: vi.fn(),
  snapshot: vi.fn(),
}))

const srv = vi.hoisted(() => {
  const base = { port: 22, username: 'deploy', authKind: 'key', hasPassword: false, hasPrivateKey: true, hasPassphrase: false, keyInfo: null, hostFingerprint: 'SHA256:x', hostKeyMismatch: null, lastTest: null, settings: { baseDir: 'opex-envs', registryPort: 5050, keepTags: 5, portLinkHost: '' }, readiness: 'ready', reason: null, environmentCount: 0, environments: [], createdAt: '', updatedAt: '' }
  return {
    list: [
      { ...base, id: 'srv-opex', kind: 'opex', isDefault: true, name: 'Servidor do Opex', host: '10.0.0.1' },
      { ...base, id: 'a'.repeat(24), kind: 'custom', isDefault: false, name: 'Produção', host: 'prod.example' },
      { ...base, id: 'c'.repeat(24), kind: 'custom', isDefault: false, name: 'Homologação', host: 'hml.example' },
    ],
  }
})
vi.mock('framer-motion', () => framerMotionMock())
vi.mock('@/features/environments/hooks/useEnvironments', () => ({
  useEnvironmentAction: () => ({ mutate: mocks.action, isPending: false }),
  useEnvironmentDeploys: () => mocks.deploys,
}))
vi.mock('@/features/environments/hooks/useEnvironmentServers', () => ({ useEnvironmentServers: () => ({ data: srv.list, isLoading: false }) }))
vi.mock('@/lib/ndjson-client', () => ({ readNdjson: mocks.readNdjson }))
// OPE-188: o retrato em JSON (`?snapshot=1`) vai em paralelo ao stream; por padrão falha, e os casos olham só o stream.
vi.mock('@/lib/stream-json', () => ({ fetchStreamJson: mocks.snapshot }))
vi.mock('@nandobfer/integracoes/react', () => ({ IntegrationConsole: () => <div data-testid="console" /> }))

import { MoveDialog } from '@/features/environments/components/MoveDialog'
import { UnmanagedList } from '@/features/environments/components/UnmanagedList'
import { DeployLog } from '@/features/environments/components/DeployLog'
import { DeployHistoryDialog } from '@/features/environments/components/DeployHistoryDialog'
import { formatDuration, formValuesOf, groupByMachine, healthOf, machineOptions, moveWarning, slugify, versionLabel } from '@/features/environments/view'

const env = (overrides: Partial<EnvironmentDto> = {}): EnvironmentDto => ({
  id: 'e1',
  name: 'Loja',
  slug: 'loja',
  source: { kind: 'central', centralId: 'c1', ref: 'main', composeFile: 'docker-compose.yml', services: [], projectName: 'loja' },
  envKeys: ['TOKEN'],
  ports: [4100],
  healthUrl: null,
  buildOn: 'server',
  runOn: 'server',
  limits: { mode: 'shared', memoryGb: null, cpus: null, swapGb: null },
  limitsConfigured: false,
  deployedLimits: null,
  deployedOn: { buildOn: 'server', runOn: 'server' },
  deployedVersion: '1.43.0',
  lastDeploy: null,
  services: [{ service: 'app', container: 'loja-app-1', state: 'running', status: 'Up', ports: '', listen: [], cpu: '1.5%', memory: '120MiB / 8GiB', version: '1.44.0', limits: null }],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...overrides,
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.snapshot.mockRejectedValue(new Error('sem retrato'))
})
afterEach(cleanup)

describe('regras de tela', () => {
  it('agrupa pela máquina de execução, saúde e slug sugerido', () => {
    const groups = groupByMachine([env(), env({ id: 'e2', deployedOn: null, runOn: 'pc' })])
    expect([groups.server.length, groups.pc.length]).toEqual([1, 1])
    expect(healthOf(env())).toBe('running')
    expect(healthOf(env({ services: [], deployedOn: null }))).toBe('never')
    expect(slugify('Loja Virtual — Homologação')).toBe('loja-virtual-homologacao')
  })

  it('PC fechado: opção desabilitada com o motivo', () => {
    expect(machineOptions(false, 'Túnel fechado')[1]).toMatchObject({ value: 'pc', disabled: true, title: 'Túnel fechado' })
    expect(machineOptions(true, null)[1]!.disabled).toBe(false)
  })

  it('edição: variáveis voltam só com o nome (valor vazio mantém)', () => {
    expect(formValuesOf(env(), { centralId: '', projectName: '' }).env).toEqual([{ key: 'TOKEN', value: '' }])
  })

  it('aviso do mover: mesma porta derruba antes; volumes não migram', () => {
    expect(moveWarning(env(), 'pc')).toContain('derrubado na origem antes')
    expect(moveWarning(env({ ports: [] }), 'pc')).toContain('Sobe no destino')
    expect(moveWarning(env(), 'server')).toBeNull()
  })
})


const deploy = (overrides: Partial<EnvironmentDeploySummaryDto> = {}): EnvironmentDeploySummaryDto => ({
  id: 'd1',
  kind: 'deploy',
  status: 'success',
  ref: 'main',
  commit: 'abc123def4567890',
  buildOn: 'pc',
  runOn: 'server',
  error: null,
  startedAt: '2026-10-28T15:27:58.000Z',
  finishedAt: '2026-10-28T15:31:10.000Z',
  durationMs: 192_000,
  version: '1.44.0',
  skipBuild: true,
  resumed: true,
  ...overrides,
})

describe('versão e histórico de deploys', () => {
  it('versão: a dos containers no ar (por serviço quando diferem); sem ela, a do último deploy', () => {
    expect(versionLabel(env())).toEqual({ text: 'v1.44.0', live: true })
    const two = env({ services: [...env().services, { ...env().services[0]!, service: 'worker', version: '1.40.0' }] })
    expect(versionLabel(two)!.text).toBe('app v1.44.0 · worker v1.40.0')
    expect(versionLabel(env({ services: [] }))).toEqual({ text: 'v1.43.0', live: false })
    expect(versionLabel(env({ services: [], deployedVersion: null }))).toBeNull()
    expect([formatDuration(45_000), formatDuration(192_000), formatDuration(3_900_000)]).toEqual(['45 s', '3 min 12 s', '1 h 05 min'])
  })


  it('histórico: data, duração, build → execução, resultado, ref@commit, versão, marcas e erro; a linha abre o modal do deploy (OPE-247)', () => {
    mocks.deploys.data = [deploy(), deploy({ id: 'd2', kind: 'move', status: 'failed', durationMs: 45_000, ref: 'feature', commit: null, error: 'Sobe no servidor falhou (código 1)', skipBuild: false, resumed: false, version: null })]
    const onOpenDeploy = vi.fn()
    render(<DeployHistoryDialog env={env()} onClose={vi.fn()} onOpenDeploy={onOpenDeploy} />)
    expect(screen.getAllByText(/28\/10\/2026/, { selector: 'span' })).toHaveLength(2)
    expect(screen.getByText('· 3 min 12 s')).toBeTruthy()
    expect(screen.getByText('· 45 s')).toBeTruthy()
    expect(screen.getAllByText('Build no pc → execução no servidor')).toHaveLength(2)
    expect(screen.getByText('main @ abc123de', { selector: 'span' })).toBeTruthy()
    expect(screen.getByText('v1.44.0')).toBeTruthy()
    expect(screen.getByText('Build reaproveitado')).toBeTruthy()
    expect(screen.getByText('Recuperado após reinício')).toBeTruthy()
    expect(screen.getByText('Mover')).toBeTruthy()
    expect(screen.getByText('Sobe no servidor falhou (código 1)')).toBeTruthy()
    expect(screen.getByText('Mover').closest('a')).toBeNull()
    fireEvent.click(screen.getByText('Mover').closest('button')!)
    expect(onOpenDeploy).toHaveBeenCalledWith('d2')
  })

  it('histórico vazio', () => {
    mocks.deploys.data = []
    render(<DeployHistoryDialog env={env()} onClose={vi.fn()} onOpenDeploy={vi.fn()} />)
    expect(screen.getByText('Nenhum deploy ainda')).toBeTruthy()
  })
})

describe('log do deploy ao vivo', () => {
  afterEach(() => vi.useRealTimers())

  it('OPE-188: o retrato em JSON mostra o log e o status enquanto o stream está preso (inspeção de rede)', async () => {
    mocks.readNdjson.mockImplementation(() => new Promise(() => undefined))
    mocks.snapshot.mockResolvedValue({ lines: [{ type: 'log', text: 'Deploy de Loja\n' }, { type: 'status', status: 'success', error: null }] })
    render(<DeployLog deployId="d1" />)
    expect(await screen.findByText('Concluído')).toBeTruthy()
    expect(mocks.snapshot).toHaveBeenCalledWith('/api/environments/deploys/d1/events?snapshot=1', expect.objectContaining({ method: 'POST' }))
    mocks.readNdjson.mockReset()
  })

  it('regressão: a conexão cai (o app reiniciou) → reconecta e mostra o status final, sem "Falhou"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mocks.readNdjson.mockRejectedValueOnce(new TypeError('network error')).mockImplementationOnce(async (_path: string, onEvent: (event: DeployEvent) => void) => {
      onEvent({ type: 'log', text: 'Deploy de Loja\n' })
      onEvent({ type: 'status', status: 'success', error: null })
    })
    render(<DeployLog deployId="d1" />)
    expect(await screen.findByText('Reconectando ao servidor…')).toBeTruthy()
    expect(screen.queryByText(/Falhou/)).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    expect(await screen.findByText('Concluído')).toBeTruthy()
    expect(mocks.readNdjson).toHaveBeenCalledTimes(2)
  })

  it('regressão: o limite de reconexão conta desde a queda, não desde a abertura do log (build longo)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let drop!: () => void
    mocks.readNdjson
      .mockImplementationOnce(async (_path: string, onEvent: (event: DeployEvent) => void) => {
        onEvent({ type: 'log', text: 'Build no servidor\n' })
        await new Promise<void>((resolve) => (drop = resolve))
        throw new TypeError('network error')
      })
      .mockRejectedValueOnce(new TypeError('network error'))
      .mockImplementationOnce(async (_path: string, onEvent: (event: DeployEvent) => void) => onEvent({ type: 'status', status: 'success', error: null }))
    render(<DeployLog deployId="d1" />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4 * 60_000)
    })
    await act(async () => drop())
    expect(await screen.findByText('Reconectando ao servidor…')).toBeTruthy()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    expect(screen.queryByText(/Sem conexão com o servidor/)).toBeNull()
    expect(screen.getByText('Reconectando ao servidor…')).toBeTruthy()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    expect(await screen.findByText('Concluído')).toBeTruthy()
  })

  it('sem conseguir reconectar por mais de 3 min desde a queda: desiste com a mensagem', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mocks.readNdjson.mockRejectedValue(new TypeError('network error'))
    render(<DeployLog deployId="d1" />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(190_000)
    })
    expect(await screen.findByText(/Sem conexão com o servidor/)).toBeTruthy()
    expect(screen.getByText(/Feche e abra o deploy de novo para tentar/)).toBeTruthy()
    mocks.readNdjson.mockReset()
  })

  it('regressão F1: o id vai codificado no caminho dos dois POSTs (retrato e stream)', async () => {
    mocks.readNdjson.mockImplementationOnce(async () => undefined)
    render(<DeployLog deployId="a/../b?c" />)
    await act(async () => undefined)
    expect(mocks.snapshot.mock.calls[0]![0]).toBe('/api/environments/deploys/a%2F..%2Fb%3Fc/events?snapshot=1')
    expect(mocks.readNdjson.mock.calls[0]![0]).toBe('/api/environments/deploys/a%2F..%2Fb%3Fc/events')
  })

  it('OPE-265: no portal do cliente, o log vem pela rota do portal (fonte do contexto)', async () => {
    const { EnvironmentDeploysApiProvider, OWNER_DEPLOYS_API } = await import('@/features/environments/components/deploys-api')
    const portal = { ...OWNER_DEPLOYS_API, eventsPath: (id: string) => `/api/cliente/ambientes/deploys/${encodeURIComponent(id)}/events` }
    mocks.readNdjson.mockImplementationOnce(async () => undefined)
    render(
      <EnvironmentDeploysApiProvider value={portal}>
        <DeployLog deployId="d1" />
      </EnvironmentDeploysApiProvider>,
    )
    await act(async () => undefined)
    expect(mocks.snapshot.mock.calls[0]![0]).toBe('/api/cliente/ambientes/deploys/d1/events?snapshot=1')
    expect(mocks.readNdjson.mock.calls[0]![0]).toBe('/api/cliente/ambientes/deploys/d1/events')
  })

  it('onFinished avisa o status final uma vez (o modal relê o resumo)', async () => {
    mocks.readNdjson.mockImplementationOnce(async (_path: string, onEvent: (event: DeployEvent) => void) => {
      onEvent({ type: 'log', text: 'tudo\n' })
      onEvent({ type: 'status', status: 'success', error: null })
    })
    const onFinished = vi.fn()
    render(<DeployLog deployId="d1" onFinished={onFinished} />)
    expect(await screen.findByText('Concluído')).toBeTruthy()
    expect(onFinished).toHaveBeenCalledTimes(1)
    expect(onFinished).toHaveBeenCalledWith('success')
  })

  it('stream que fecha sem status (outro processo cuida do deploy) também reconecta', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mocks.readNdjson.mockImplementationOnce(async (_path: string, onEvent: (event: DeployEvent) => void) => onEvent({ type: 'log', text: 'parcial\n' })).mockImplementationOnce(async (_path: string, onEvent: (event: DeployEvent) => void) => {
      onEvent({ type: 'status', status: 'failed', error: 'Sobe no servidor falhou (código 1)' })
    })
    render(<DeployLog deployId="d1" />)
    expect(await screen.findByText('Reconectando ao servidor…')).toBeTruthy()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    expect(await screen.findByText('Falhou: Sobe no servidor falhou (código 1)')).toBeTruthy()
  })
})

describe('barra de progresso do deploy (OPE-202)', () => {
  afterEach(() => vi.useRealTimers())

  const START = '2026-11-26T15:00:00.000Z'
  const meta = (estimateMs: number | null, serverNow = new Date().toISOString()): DeployStreamEvent => ({ type: 'meta', startedAt: START, serverNow, estimateMs, sampleSize: estimateMs === null ? 0 : 5, initial: false })
  /** Stream que entrega os eventos e fica aberto até `finish` (deploy em andamento). */
  function liveStream(events: DeployStreamEvent[]) {
    let push!: (event: DeployStreamEvent) => void
    let finish!: () => void
    mocks.readNdjson.mockImplementationOnce(async (_path: string, onEvent: (event: DeployStreamEvent) => void) => {
      push = onEvent
      for (const event of events) onEvent(event)
      await new Promise<void>((resolve) => (finish = resolve))
    })
    return { push: (event: DeployStreamEvent) => push(event), finish: () => finish() }
  }
  const progressbar = () => screen.queryByRole('progressbar')

  it('em andamento com estimativa: % coerente, decorrido e restante', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date(Date.parse(START) + 72_000))
    liveStream([meta(200_000), { type: 'log', text: 'Build\n' }])
    render(<DeployLog deployId="d1" />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(progressbar()!.getAttribute('aria-valuenow')).toBe('36')
    expect(progressbar()!.getAttribute('aria-label')).toMatch(/tempo decorrido sobre a duração prevista/)
    expect(screen.getByText(/há 01:1\d · restam ~02:0\d/)).toBeTruthy()
  })

  it.each([
    ['atrasado 2 min', -120_000],
    ['adiantado 2 min', 120_000],
  ])('relógio do navegador %s em relação ao servidor: o decorrido segue o servidor', async (_label, offset) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const serverNow = new Date(Date.parse(START) + 72_000)
    vi.setSystemTime(new Date(serverNow.getTime() + offset))
    liveStream([meta(200_000, serverNow.toISOString())])
    render(<DeployLog deployId="d1" />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(progressbar()!.getAttribute('aria-valuenow')).toBe('36')
    expect(screen.getByText(/há 01:1\d · restam ~02:0\d/)).toBeTruthy()
  })

  it('sem histórico: barra indeterminada, sem aria-valuenow, só o decorrido', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date(Date.parse(START) + 72_000))
    liveStream([meta(null)])
    render(<DeployLog deployId="d1" />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(progressbar()!.hasAttribute('aria-valuenow')).toBe(false)
    expect(screen.getByText(/^há 01:1\d$/)).toBeTruthy()
  })

  it('ao concluir ou falhar a barra sai de cena e o status final continua', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const ok = liveStream([meta(200_000)])
    render(<DeployLog deployId="d1" />)
    expect(await screen.findByRole('progressbar')).toBeTruthy()
    await act(async () => ok.push({ type: 'status', status: 'success', error: null }))
    expect(screen.getByText('Concluído')).toBeTruthy()
    expect(progressbar()).toBeNull()
    cleanup()
    const bad = liveStream([meta(200_000)])
    render(<DeployLog deployId="d2" />)
    expect(await screen.findByRole('progressbar')).toBeTruthy()
    await act(async () => bad.push({ type: 'status', status: 'failed', error: 'up -d falhou' }))
    expect(screen.getByText('Falhou: up -d falhou')).toBeTruthy()
    expect(progressbar()).toBeNull()
  })

  it('deploy já encerrado (aberto pelo histórico, sem meta): nenhuma barra', async () => {
    mocks.readNdjson.mockImplementationOnce(async (_path: string, onEvent: (event: DeployStreamEvent) => void) => {
      onEvent({ type: 'log', text: 'tudo\n' })
      onEvent({ type: 'status', status: 'success', error: null })
    })
    render(<DeployLog deployId="d1" />)
    expect(await screen.findByText('Concluído')).toBeTruthy()
    expect(progressbar()).toBeNull()
  })

  it('reconexão com um novo meta não zera o relógio (segue o startedAt absoluto)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date(Date.parse(START) + 72_000))
    mocks.readNdjson.mockImplementationOnce(async (_path: string, onEvent: (event: DeployStreamEvent) => void) => {
      onEvent(meta(null))
      throw new TypeError('network error')
    })
    liveStream([meta(null)])
    render(<DeployLog deployId="d1" />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100)
    })
    expect(mocks.readNdjson).toHaveBeenCalledTimes(2)
    expect(screen.getByText(/^há 01:1\d$/)).toBeTruthy()
  })
})

describe('mover e não gerenciados', () => {
  it('mover para o PC mostra o aviso e manda build/execução', () => {
    render(<MoveDialog env={env()} pcAvailable pcReason={null} onClose={vi.fn()} onStarted={vi.fn()} />)
    fireEvent.click(screen.getAllByRole('radio', { name: 'PC' })[1]!)
    expect(screen.getByText(/derrubado na origem antes/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Mover e implantar' }))
    expect(mocks.action).toHaveBeenCalledWith({ action: 'move', buildOn: 'server', runOn: 'pc', serverId: null }, expect.anything())
  })

  it('projetos não gerenciados com e sem git, com a ação Adotar', () => {
    const projects: UnmanagedProjectDto[] = [
      { machine: 'server', projectName: 'loja', workingDir: '/home/u/loja', configFiles: ['/home/u/loja/docker-compose.yml'], git: true, containers: 2, running: 1 },
      { machine: 'pc', projectName: 'scratch', workingDir: '/tmp/scratch', configFiles: ['/tmp/scratch/compose.yml'], git: false, containers: 1, running: 1 },
    ]
    const onAdopt = vi.fn()
    render(<UnmanagedList projects={projects} onAdopt={onAdopt} />)
    expect(screen.getByText('sem git')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Adotar' })[1]!)
    expect(onAdopt).toHaveBeenCalledWith(projects[1])
  })
})

describe('OPE-242: mover entre servidores e o deploy da troca', () => {
  const deployed = () => env({ deployedOn: { buildOn: 'server', runOn: 'server', serverId: null }, serverId: null, serverName: 'Servidor do Opex', serverChangePending: false, codeDelivery: 'transfer' } as Partial<EnvironmentDto>)

  it('trocar o servidor: aviso + pergunta da origem; "Mover e implantar" só com a escolha; Apagar vira destrutivo', async () => {
    render(<MoveDialog env={deployed()} pcAvailable pcReason={null} onClose={vi.fn()} onStarted={vi.fn()} />)
    fireEvent.click(document.getElementById('move-server')!)
    fireEvent.click((await screen.findAllByText('Produção')).at(-1)!)
    expect(await screen.findByTestId('origin-cleanup')).toBeTruthy()
    expect(screen.getByText(/os dados em Servidor do Opex não vão para Produção/)).toBeTruthy()
    const confirm = screen.getByRole('button', { name: 'Mover e implantar' })
    expect(confirm.hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: /Apagar em Servidor do Opex/ }))
    const destructive = screen.getByRole('button', { name: 'Mover e apagar a origem' })
    expect(destructive.hasAttribute('disabled')).toBe(false)
    fireEvent.click(destructive)
    expect(mocks.action).toHaveBeenCalledWith({ action: 'move', buildOn: 'server', runOn: 'server', serverId: 'a'.repeat(24), codeDelivery: 'transfer', originCleanup: 'delete', expectedOriginServerId: 'srv-opex', expectedServerId: 'a'.repeat(24) }, expect.anything())
  })

  it('F2 (rodada 2): com uma origem pendente, um terceiro servidor é bloqueado com o motivo; voltar para a origem pergunta por onde está', async () => {
    // Implantado em Produção e ainda rodando no Servidor do Opex (o mover anterior não o derrubou).
    const env = { ...deployed(), serverId: 'a'.repeat(24), deployedOn: { buildOn: 'server' as const, runOn: 'server' as const, serverId: 'a'.repeat(24) }, pendingOriginServerId: 'srv-opex', originServerId: 'srv-opex', serverChangePending: true }
    render(<MoveDialog env={env} pcAvailable pcReason={null} onClose={vi.fn()} onStarted={vi.fn()} />)
    fireEvent.click(document.getElementById('move-server')!)
    fireEvent.click((await screen.findAllByText('Homologação')).at(-1)!)
    expect((await screen.findByRole('alert')).textContent).toMatch(/ainda roda em Servidor do Opex .* e em Produção/)
    expect(screen.queryByTestId('origin-cleanup')).toBeNull()
    expect(screen.getByRole('button', { name: 'Mover e implantar' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(document.getElementById('move-server')!)
    fireEvent.click((await screen.findAllByText('Servidor do Opex')).at(-1)!)
    expect(screen.queryByText(/ainda roda em Servidor do Opex/)).toBeNull()
    expect(screen.getByText(/os dados em Produção não vão para Servidor do Opex/)).toBeTruthy()
  })

  it('no mesmo servidor não há pergunta', () => {
    render(<MoveDialog env={deployed()} pcAvailable pcReason={null} onClose={vi.fn()} onStarted={vi.fn()} />)
    fireEvent.click(screen.getAllByRole('radio', { name: 'PC' })[0]!)
    expect(screen.queryByTestId('origin-cleanup')).toBeNull()
    expect(screen.getByRole('button', { name: 'Mover e implantar' }).hasAttribute('disabled')).toBe(false)
  })

  it('deploy da troca salva no Editar: "Implantar em Y" só com a escolha, e leva a ref e a escolha', async () => {
    const { DeployServerChangeDialog } = await import('@/features/environments/components/DeployServerChangeDialog')
    const onConfirm = vi.fn()
    render(<DeployServerChangeDialog env={{ ...deployed(), serverName: 'Produção', serverChangePending: true }} fromName="Servidor do Opex" onClose={vi.fn()} onConfirm={onConfirm} />)
    const button = screen.getByRole('button', { name: /Implantar em Produção/ })
    expect(button.hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: /Manter em Servidor do Opex/ }))
    fireEvent.click(screen.getByRole('button', { name: /Implantar em Produção/ }))
    expect(onConfirm).toHaveBeenCalledWith({ ref: '', originCleanup: 'keep', expectedOriginServerId: null, expectedServerId: null })
  })

  it('F3: a escolha é descartada quando o destino muda, mesmo que volte ao primeiro destino com o diálogo aberto', async () => {
    const { DeployServerChangeDialog } = await import('@/features/environments/components/DeployServerChangeDialog')
    const onConfirm = vi.fn()
    const base = { ...deployed(), serverChangePending: true, originServerId: null }
    const view = render(<DeployServerChangeDialog env={{ ...base, serverId: 'b'.repeat(24), serverName: 'Produção' }} fromName="Servidor do Opex" onClose={vi.fn()} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('radio', { name: /Apagar em Servidor do Opex/ }))
    expect(screen.getByRole('button', { name: /Mover e apagar a origem/ }).hasAttribute('disabled')).toBe(false)
    // Outra aba salvou C como destino; o mesmo card recebe o DTO novo.
    view.rerender(<DeployServerChangeDialog env={{ ...base, serverId: 'c'.repeat(24), serverName: 'Homologação' }} fromName="Servidor do Opex" onClose={vi.fn()} onConfirm={onConfirm} />)
    const button = screen.getByRole('button', { name: /Implantar em Homologação/ })
    expect(button.hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('radio', { name: /Apagar em Servidor do Opex/ }).getAttribute('aria-checked')).toBe('false')
    fireEvent.click(button)
    expect(onConfirm).not.toHaveBeenCalled()
    view.rerender(<DeployServerChangeDialog env={{ ...base, serverId: 'b'.repeat(24), serverName: 'Produção' }} fromName="Servidor do Opex" onClose={vi.fn()} onConfirm={onConfirm} />)
    expect(screen.getByRole('button', { name: /Implantar em Produção/ }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('radio', { name: /Apagar em Servidor do Opex/ }).getAttribute('aria-checked')).toBe('false')
    fireEvent.click(screen.getByRole('radio', { name: /Manter em Servidor do Opex/ }))
    fireEvent.click(screen.getByRole('button', { name: /Implantar em Produção/ }))
    expect(onConfirm).toHaveBeenCalledWith({ ref: '', originCleanup: 'keep', expectedOriginServerId: null, expectedServerId: 'b'.repeat(24) })
  })
})
