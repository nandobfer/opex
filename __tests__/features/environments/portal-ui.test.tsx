/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { PortalEnvironmentDto } from '@/features/environments/types'

/** Portal › Ambientes: todos veem o estado, o uso, os logs e os deploys; só o admin implanta (com confirmação), levanta e reinicia. */

const mocks = vi.hoisted(() => ({
  isAdmin: true,
  query: {} as { data?: PortalEnvironmentDto[]; isLoading: boolean; isFetching: boolean; error: unknown; refetch: () => void },
  mutate: vi.fn(),
  readLogs: vi.fn(),
  /** Leitura dos logs pedida pelo modal do deploy (o launcher), presa à resposta controlada pelo teste. */
  modalLogs: vi.fn(),
}))

vi.mock('framer-motion', async () => (await import('../../helpers/framer-motion')).framerMotionMock())
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))
vi.mock('@/features/orcamentos/portal/ClientePortalContext', () => ({ useClientePortal: () => ({ isAdmin: mocks.isAdmin, clientId: 'c1' }) }))
vi.mock('@/features/environments/portal/hooks', async () => {
  const { OWNER_DEPLOYS_API } = await import('@/features/environments/components/deploys-api')
  // A fonte do portal (rotas de /api/cliente/ambientes), conferida pelo modal do deploy abaixo.
  const portalApi = { ...OWNER_DEPLOYS_API, eventsPath: (id: string) => `/api/cliente/ambientes/deploys/${id}/events` }
  return {
    usePortalEnvironments: () => mocks.query,
    usePortalEnvironmentAction: () => ({ mutate: mocks.mutate, isPending: false, variables: undefined }),
    usePortalEnvironmentLogs: () => ({ mutate: mocks.readLogs, isPending: false, variables: undefined }),
    usePortalDeploysApi: () => portalApi,
    usePortalEnvironmentsRealtime: vi.fn(),
  }
})
vi.mock('@/features/environments/components/DeployDialog', async () => {
  const { useEnvironmentDeploysApi } = await import('@/features/environments/components/deploys-api')
  return {
    DeployDialog: ({ deployId, onClose, onEnvironmentLogs }: { deployId: string | null; onClose: () => void; onEnvironmentLogs?: (id: string) => void }) => {
      const { eventsPath } = useEnvironmentDeploysApi()
      return deployId ? (
        <div data-testid="deploy-dialog">
          <span data-testid="deploy-events">{eventsPath(deployId)}</span>
          <button type="button" onClick={onClose}>
            Fechar modal
          </button>
          <button type="button" onClick={() => onEnvironmentLogs?.('e1')}>
            Logs do ambiente
          </button>
        </div>
      ) : null
    },
  }
})
vi.mock('@/features/environments/hooks/useEnvironments', () => ({
  useEnvironmentLogs: () => ({ mutate: (_input: unknown, options: unknown) => mocks.modalLogs(options) }),
}))
vi.mock('@/features/environments/components/DeployHistoryDialog', () => ({
  DeployHistoryDialog: ({ env }: { env: { name: string } | null }) => (env ? <div data-testid="history-dialog">{env.name}</div> : null),
}))
vi.mock('@/features/environments/components/LogsDialog', () => ({
  LogsDialog: ({ title, output }: { title: string; output: string | null }) => (output === null ? null : <div data-testid="logs-dialog">{`${title}: ${output}`}</div>),
}))

import { ClienteAmbientesPage } from '@/features/environments/portal/ClienteAmbientesPage'

const openMenu = () => fireEvent.pointerDown(screen.getByRole('button', { name: 'Mais ações de Loja' }), { button: 0, pointerType: 'mouse' })

const env = (overrides: Partial<PortalEnvironmentDto> = {}): PortalEnvironmentDto => ({
  id: 'e1',
  name: 'Loja',
  slug: 'loja',
  ref: 'main',
  origin: 'central',
  health: 'running',
  deployedVersion: '1.2.0',
  services: [{ service: 'app', container: 'loja-app-1', state: 'running', status: 'Up', version: '1.2.0', listen: [{ container: 3000, protocol: 'tcp', published: 4100, hostIp: null, reach: 'link' }], limits: null, usage: { cpuPercent: 10, memoryBytes: 92 * 1024 ** 2, swapBytes: 0, diskBytes: null, volumes: [], diskCheckedAt: null } }],
  usageContext: { machine: 'server', capacity: { cpus: 2, memoryGb: 4, swapGb: 0, disk: { totalBytes: 100 * 1024 ** 3, usedBytes: 0 } } },
  serverName: 'Agência Boz',
  portLinkHost: '189.24.7.73',
  portLinks: true,
  lastDeploy: { id: 'd1', kind: 'deploy', status: 'success', ref: 'main', commit: null, buildOn: 'server', runOn: 'server', error: null, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), durationMs: 1000, version: '1.2.0', skipBuild: false, resumed: false, composeVersion: null },
  deployProgress: null,
  deploying: false,
  blockedReason: null,
  logsBlockedReason: null,
  ...overrides,
})

const search = async (text: string) => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  fireEvent.change(screen.getByRole('textbox', { name: 'Busca' }), { target: { value: text } })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(600)
  })
  vi.useRealTimers()
}

beforeEach(() => {
  window.history.replaceState(null, '', '/cliente/ambientes')
  mocks.isAdmin = true
  mocks.query = { data: [env()], isLoading: false, isFetching: false, error: null, refetch: vi.fn() }
  mocks.mutate.mockClear()
  mocks.readLogs.mockReset()
  mocks.modalLogs.mockReset()
})
afterEach(cleanup)

describe('portal › ambientes', () => {
  it('card com estado, versão, containers e portas (host configurado); o admin implanta só depois de confirmar', () => {
    render(<ClienteAmbientesPage />)
    expect(screen.getByText('Loja')).toBeTruthy()
    expect(screen.getByText('No ar')).toBeTruthy()
    expect(screen.getByText('v1.2.0')).toBeTruthy()
    expect(screen.getByText('1/1 no ar')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Abrir http://189.24.7.73:4100' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Implantar/ }))
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(screen.getByText('Implantar Loja?')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Implantar' }).at(-1)!)
    expect(mocks.mutate).toHaveBeenCalledWith({ id: 'e1', action: 'deploy' })
  })

  it('OPE-264: ambiente sem ref (adotado ou gerenciado) esconde o selo e confirma com o texto neutro', () => {
    mocks.query = { ...mocks.query, data: [env({ ref: null })] }
    render(<ClienteAmbientesPage />)
    expect(screen.queryByText(/^ref /)).toBeNull()
    expect(screen.queryByText(/ref padrão/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Implantar/ }))
    expect(screen.getByText(/O ambiente é reconstruído e publicado novamente/)).toBeTruthy()
    cleanup()
    mocks.query = { ...mocks.query, data: [env()] }
    render(<ClienteAmbientesPage />)
    expect(screen.getByText('ref main')).toBeTruthy()
  })

  it('levantar (no menu) não pede confirmação; nunca implantado bloqueia levantar e reiniciar', () => {
    render(<ClienteAmbientesPage />)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Levantar' }))
    expect(mocks.mutate).toHaveBeenCalledWith({ id: 'e1', action: 'up' })
    cleanup()
    mocks.query = { ...mocks.query, data: [env({ health: 'never', services: [], deployedVersion: null, lastDeploy: null })] }
    render(<ClienteAmbientesPage />)
    expect(screen.getByText('Nunca implantado')).toBeTruthy()
    openMenu()
    expect(screen.getByRole('menuitem', { name: /^Levantar/ }).getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByRole('menuitem', { name: /^Reiniciar/ }).getAttribute('aria-disabled')).toBe('true')
  })

  it('OPE-265: Derrubar no menu do admin (entre Levantar e Reiniciar) só roda depois de confirmar', () => {
    render(<ClienteAmbientesPage />)
    openMenu()
    const labels = screen.getAllByRole('menuitem').map((item) => item.textContent?.trim())
    expect(labels.slice(0, 3)).toEqual(['Levantar', 'Derrubar', 'Reiniciar'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Derrubar' }))
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(screen.getByText('Derrubar Loja?')).toBeTruthy()
    expect(screen.getByText(/Os dados \(volumes\) são mantidos/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Derrubar' }))
    expect(mocks.mutate).toHaveBeenCalledWith({ id: 'e1', action: 'down' })
  })

  it('OPE-265: Derrubar desabilitado com o motivo no deploy em andamento e sem implantar; fora do menu de quem não é admin', () => {
    mocks.query = { ...mocks.query, data: [env({ health: 'never', services: [], deployedVersion: null, lastDeploy: null })] }
    render(<ClienteAmbientesPage />)
    openMenu()
    expect(screen.getByRole('menuitem', { name: /^Derrubar/ }).getAttribute('aria-disabled')).toBe('true')
    cleanup()
    mocks.query = { ...mocks.query, data: [env({ deploying: true })] }
    render(<ClienteAmbientesPage />)
    openMenu()
    expect(screen.getByRole('menuitem', { name: /^Derrubar/ }).getAttribute('aria-disabled')).toBe('true')
    cleanup()
    mocks.isAdmin = false
    mocks.query = { ...mocks.query, data: [env()] }
    render(<ClienteAmbientesPage />)
    openMenu()
    expect(screen.queryByRole('menuitem', { name: /Derrubar/ })).toBeNull()
  })

  it('deploy em andamento bloqueia as ações e mostra "Implantando"', () => {
    mocks.query = { ...mocks.query, data: [env({ deploying: true })] }
    render(<ClienteAmbientesPage />)
    expect(screen.getByText('Implantando')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Implantar/ }).hasAttribute('disabled')).toBe(true)
  })

  it('usuário comum vê o estado e o uso sem as ações; Logs e histórico para todos (OPE-265)', () => {
    mocks.isAdmin = false
    render(<ClienteAmbientesPage />)
    expect(screen.getByText('Loja')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Implantar/ })).toBeNull()
    expect(screen.getByTestId('environment-usage-summary')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Logs/ })).toBeTruthy()
    openMenu()
    expect(screen.queryByRole('menuitem', { name: /Levantar/ })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: /Histórico de deploys/ }))
    expect(screen.getByTestId('history-dialog').textContent).toBe('Loja')
  })

  it('OPE-265: Logs lê pela rota do portal e abre o terminal com a saída', () => {
    mocks.readLogs.mockImplementation((_input: { id: string }, options: { onSuccess: (output: string) => void }) => options.onSuccess('app-1 | pronto'))
    render(<ClienteAmbientesPage />)
    fireEvent.click(screen.getByRole('button', { name: /Logs/ }))
    expect(mocks.readLogs).toHaveBeenCalledWith({ id: 'e1' }, expect.anything())
    expect(screen.getByTestId('logs-dialog').textContent).toBe('Loja: app-1 | pronto')
  })

  it('OPE-265: o último deploy abre o modal com a fonte do portal (log pelas rotas de /api/cliente)', () => {
    render(<ClienteAmbientesPage />)
    fireEvent.click(screen.getByRole('button', { name: /Último deploy ok/ }))
    expect(screen.getByTestId('deploy-events').textContent).toBe('/api/cliente/ambientes/deploys/d1/events')
  })

  type Pending = { onSuccess?: (result: { output: string }) => void }

  it('Logs do ambiente no modal: os logs chegam e só então o modal fecha', async () => {
    mocks.modalLogs.mockImplementation((options: Pending) => options.onSuccess?.({ output: 'linha 1' }))
    render(<ClienteAmbientesPage />)
    fireEvent.click(screen.getByRole('button', { name: /Último deploy ok/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Logs do ambiente' }))
    expect(screen.queryByTestId('deploy-dialog')).toBeNull()
    expect(screen.getByTestId('logs-dialog').textContent).toContain('linha 1')
  })

  it('regressão F6: logs pedidos no modal, fechado e reaberto antes da resposta: a resposta antiga não fecha o modal nem abre os logs', async () => {
    let pending: Pending = {}
    mocks.modalLogs.mockImplementation((options: Pending) => {
      pending = options
    })
    render(<ClienteAmbientesPage />)
    fireEvent.click(screen.getByRole('button', { name: /Último deploy ok/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Logs do ambiente' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fechar modal' }))
    fireEvent.click(screen.getByRole('button', { name: /Último deploy ok/ }))
    await act(async () => pending.onSuccess?.({ output: 'logs antigos' }))
    expect(screen.getByTestId('deploy-dialog')).toBeTruthy()
    expect(screen.queryByTestId('logs-dialog')).toBeNull()
  })

  it('OPE-265: skeleton com a faixa de uso e as barras de cada container', () => {
    mocks.query = { ...mocks.query, data: undefined, isLoading: true }
    render(<ClienteAmbientesPage />)
    const skeleton = screen.getByTestId('environment-card-skeleton')
    expect(skeleton.querySelectorAll('[data-skeleton-usage-summary]')).toHaveLength(2)
    expect(skeleton.querySelectorAll('[data-skeleton-container-usage]')).toHaveLength(4)
  })

  it('vazio e erro com tentar novamente', () => {
    mocks.query = { ...mocks.query, data: [] }
    render(<ClienteAmbientesPage />)
    expect(screen.getByText('Nenhum ambiente')).toBeTruthy()
    cleanup()
    mocks.query = { ...mocks.query, data: undefined, error: new Error('falhou') }
    render(<ClienteAmbientesPage />)
    expect(screen.getByText('Não foi possível carregar os ambientes')).toBeTruthy()
  })
})

describe('portal › ambientes › filtros (OPE-265)', () => {
  const two = () => [env(), env({ id: 'e2', name: 'Blog', slug: 'blog', origin: 'adopted', ref: null, services: [] })]

  it('a barra traz busca, Máquina, Situação e Origem; a Origem não oferece "Não gerenciado"', () => {
    mocks.query = { ...mocks.query, data: two() }
    render(<ClienteAmbientesPage />)
    expect(screen.getByRole('textbox', { name: 'Busca' })).toBeTruthy()
    for (const label of ['Máquina', 'Situação', 'Origem']) expect(screen.getAllByText(label).length).toBeGreaterThan(0)
    expect(screen.getByText('2 REGISTROS')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Origem' }))
    expect(screen.getByText('Adotado')).toBeTruthy()
    expect(screen.queryByText('Não gerenciado')).toBeNull()
  })

  it('buscar deixa só o card que casa; sem resultado, "Limpar filtros" volta a lista inteira', async () => {
    mocks.query = { ...mocks.query, data: two() }
    render(<ClienteAmbientesPage />)
    await search('4100')
    expect(screen.getByText('Loja')).toBeTruthy()
    expect(screen.queryByText('Blog')).toBeNull()
    await search('nada-com-isso')
    expect(screen.getByText('Nenhum ambiente com estes filtros')).toBeTruthy()
    expect(screen.queryByText('Nenhum ambiente')).toBeNull()
    // A ação do vazio (o X do cartão de filtros tem o mesmo nome).
    const empty = screen.getByText('Nenhum ambiente com estes filtros').closest('div')!.parentElement!
    fireEvent.click(within(empty).getByRole('button', { name: 'Limpar filtros' }))
    expect(await screen.findByText('Blog')).toBeTruthy()
    expect(screen.getByText('Loja')).toBeTruthy()
  })

  it('Origem pela URL filtra os cards', () => {
    window.history.replaceState(null, '', '/cliente/ambientes?origins=adopted')
    mocks.query = { ...mocks.query, data: two() }
    render(<ClienteAmbientesPage />)
    expect(screen.getByText('Blog')).toBeTruthy()
    expect(screen.queryByText('Loja')).toBeNull()
  })
})
