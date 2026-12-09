/** @vitest-environment happy-dom */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { NextRequest } from 'next/server'
import { framerMotionMock } from '../../helpers/framer-motion'
import type { EnvironmentDeploySummaryDto, EnvironmentDto, EnvironmentsListDto } from '@/features/environments/types'

/**
 * Deploy em modal em `/ambientes` (OPE-247, no lugar da página do log da OPE-208): dados do cabeçalho, a rota antiga
 * que redireciona, e todos os gatilhos que abrem o modal sem navegar.
 */

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  redirect: vi.fn(),
  action: vi.fn(),
  deployFind: vi.fn(),
  envFind: vi.fn(),
  list: { isLoading: false, isError: false, data: undefined as EnvironmentsListDto | undefined, error: null, refetch: vi.fn(), dataUpdatedAt: Date.now() },
}))

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn() }), redirect: mocks.redirect }))
vi.mock('@/features/environments/server/models', () => {
  const chain = (fn: (id: string) => unknown) => (id: string) => ({ select: () => ({ lean: async () => fn(id) }) })
  return {
    environmentsDb: vi.fn(async () => undefined),
    EnvironmentDeploy: { findById: chain((id) => mocks.deployFind(id)) },
    Environment: { findById: chain((id) => mocks.envFind(id)) },
  }
})
vi.mock('@/features/environments/server/service', () => ({ deploySummary: (deploy: { _id: string; status: string }) => ({ id: String(deploy._id), status: deploy.status }) }))
vi.mock('@/features/environments/hooks/useEnvironments', () => ({
  useEnvironments: () => mocks.list,
  useEnvironmentsRealtime: () => undefined,
  useEnvironmentAction: () => ({ mutate: mocks.action, isPending: false }),
  // OPE-265: os logs do atalho vêm da fonte do contexto; aqui, a mesma leitura do dono (`logs`).
  useEnvironmentLogs: () => ({ mutate: (_input: unknown, options: unknown) => mocks.action({ action: 'logs' }, options) }),
}))
// O modal tem os próprios testes: aqui basta saber qual deploy ele recebeu e fechá-lo.
vi.mock('@/features/environments/components/DeployDialog', () => ({
  DeployDialog: ({ deployId, onClose, onEnvironmentLogs, canOpenEnvironmentLogs }: { deployId: string | null; onClose: () => void; onEnvironmentLogs?: (id: string) => void; canOpenEnvironmentLogs?: (id: string) => boolean }) =>
    deployId ? (
      <div data-testid="deploy-dialog">
        {deployId}
        <button type="button" onClick={onClose}>
          Fechar modal
        </button>
        {onEnvironmentLogs && canOpenEnvironmentLogs?.('e1') && (
          <button type="button" onClick={() => onEnvironmentLogs('e1')}>
            Logs do ambiente
          </button>
        )}
      </div>
    ) : null,
}))
vi.mock('@/features/environments/components/LogsDialog', () => ({
  LogsDialog: ({ output }: { output: string | null }) => (output === null ? null : <div data-testid="logs-dialog">{output}</div>),
}))
vi.mock('@/features/environments/components/DeployHistoryDialog', () => ({
  DeployHistoryDialog: ({ env, onOpenDeploy }: { env: EnvironmentDto | null; onOpenDeploy: (id: string) => void }) =>
    env ? (
      <div data-testid="history-dialog">
        <button type="button" onClick={() => onOpenDeploy('dh')}>
          Linha do histórico
        </button>
      </div>
    ) : null,
}))
vi.mock('@/features/environments/components/MoveDialog', () => ({
  MoveDialog: ({ env, onStarted }: { env: EnvironmentDto | null; onStarted: (id: string) => void }) =>
    env ? (
      <button type="button" onClick={() => onStarted('dm')}>
        Mover e implantar
      </button>
    ) : null,
}))
for (const name of ['AdoptDialog', 'ComposeDialog', 'DeleteEnvironmentDialog']) {
  vi.doMock(`@/features/environments/components/${name}`, () => ({ [name]: () => null }))
}
vi.mock('@/features/environments/components/builder/BuilderCard', () => ({ BuilderCard: () => null }))
vi.mock('@/features/environments/server/estimate', () => ({ loadDeployEstimate: async () => ({ estimateMs: 120_000, sampleSize: 4, initial: false }) }))
vi.mock('@/features/environments/server/settings', () => ({ envLog: { warn: vi.fn() } }))

import { loadDeployPage, loadStartedDeploy, REMOVED_ENVIRONMENT_NAME } from '@/features/environments/server/deploy-page'
import { GET } from '@/app/api/environments/deploys/[deployId]/route'
import DeployRedirectPage from '@/app/(app)/ambientes/deploys/[deployId]/page'
import { deployPath } from '@/features/environments/constants'
import { withoutDeployParam } from '@/features/environments/hooks/useDeployQueryParam'

const OID = '6aff3402386f0b26bb31047b'
const ENV_OID = '6aff3402386f0b26bb31047c'

beforeEach(() => {
  vi.clearAllMocks()
  window.history.replaceState(null, '', '/ambientes')
})
afterEach(cleanup)

describe('dados do modal (servidor)', () => {
  it('devolve o resumo do deploy e o nome do ambiente', async () => {
    mocks.deployFind.mockResolvedValue({ _id: OID, status: 'running', environmentId: ENV_OID })
    mocks.envFind.mockResolvedValue({ name: 'Loja' })
    expect(await loadDeployPage(OID)).toEqual({ deploy: { id: OID, status: 'running' }, environmentId: ENV_OID, environmentName: 'Loja' })
  })

  it('ambiente apagado: nome de reserva', async () => {
    mocks.deployFind.mockResolvedValue({ _id: OID, status: 'failed', environmentId: ENV_OID })
    mocks.envFind.mockResolvedValue(null)
    expect((await loadDeployPage(OID))!.environmentName).toBe(REMOVED_ENVIRONMENT_NAME)
  })

  it('id inválido ou deploy inexistente: null', async () => {
    expect(await loadDeployPage('nao-e-id')).toBeNull()
    expect(mocks.deployFind).not.toHaveBeenCalled()
    mocks.deployFind.mockResolvedValue(null)
    expect(await loadDeployPage(OID)).toBeNull()
  })

  it('deploy recém-iniciado: em andamento traz o progresso; já encerrado traz o resumo final (regressão F8); sem leitura, os dois null', async () => {
    mocks.deployFind.mockResolvedValue({ _id: OID, status: 'running', environmentId: ENV_OID, kind: 'deploy', startedAt: '2026-12-03T10:00:00.000Z' })
    expect(await loadStartedDeploy(OID)).toEqual({ progress: { deployId: OID, startedAt: '2026-12-03T10:00:00.000Z', estimateMs: 120_000, sampleSize: 4, initial: false }, finished: null })
    mocks.deployFind.mockResolvedValue({ _id: OID, status: 'failed', environmentId: ENV_OID })
    expect(await loadStartedDeploy(OID)).toEqual({ progress: null, finished: { id: OID, status: 'failed' } })
    mocks.deployFind.mockRejectedValue(new Error('mongo caiu'))
    expect(await loadStartedDeploy(OID)).toEqual({ progress: null, finished: null })
  })

  it('GET /api/environments/deploys/[id]: 200 com os dados; 404 DEPLOY_NOT_FOUND', async () => {
    mocks.deployFind.mockResolvedValue({ _id: OID, status: 'success', environmentId: ENV_OID })
    mocks.envFind.mockResolvedValue({ name: 'Loja' })
    const res = await GET(new NextRequest(`http://localhost/api/environments/deploys/${OID}`), { params: Promise.resolve({ deployId: OID }) })
    expect(res.status).toBe(200)
    expect((await res.json()).data.environmentName).toBe('Loja')
    mocks.deployFind.mockResolvedValue(null)
    const missing = await GET(new NextRequest(`http://localhost/api/environments/deploys/${OID}`), { params: Promise.resolve({ deployId: OID }) })
    expect(missing.status).toBe(404)
    expect((await missing.json()).code).toBe('DEPLOY_NOT_FOUND')
  })
})

describe('links do deploy', () => {
  it('deployPath leva a /ambientes?deploy=<id> (codificado)', () => {
    expect(deployPath('d1')).toBe('/ambientes?deploy=d1')
    expect(deployPath('a/b')).toBe('/ambientes?deploy=a%2Fb')
  })

  it('a rota antiga /ambientes/deploys/<id> redireciona para o modal', async () => {
    await DeployRedirectPage({ params: Promise.resolve({ deployId: 'd9' }) })
    expect(mocks.redirect).toHaveBeenCalledWith('/ambientes?deploy=d9')
  })

  it('tirar o ?deploy= preserva os outros parâmetros', () => {
    expect(withoutDeployParam('/ambientes', '?deploy=d9&busca=loja')).toBe('/ambientes?busca=loja')
    expect(withoutDeployParam('/ambientes', '?deploy=d9')).toBe('/ambientes')
  })
})

describe('Ambientes abre o modal do deploy (sem navegar)', () => {
  // A primeira importação da página (grafo grande) sai do prazo de 5 s do teste: sob a carga do CI ela estourava o primeiro caso.
  beforeAll(async () => {
    await import('@/features/environments/components/EnvironmentsPage')
  })
  const running: EnvironmentDeploySummaryDto = { id: 'd9', kind: 'deploy', status: 'running', ref: 'main', commit: null, buildOn: 'server', runOn: 'server', error: null, startedAt: new Date().toISOString(), finishedAt: null, durationMs: null, version: null, skipBuild: false, resumed: false, composeVersion: null }
  const env = (overrides: Partial<EnvironmentDto> = {}): EnvironmentDto => ({
    id: 'e1',
    name: 'Loja',
    slug: 'loja',
    source: { kind: 'central', centralId: 'c1', ref: 'main', composeFile: 'docker-compose.yml', services: [], projectName: 'loja' },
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
    deployedOn: { buildOn: 'server', runOn: 'server' },
    deployedVersion: null,
    deployedComposeVersion: null,
    lastDeploy: null,
    services: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  })
  const list = (items: EnvironmentDto[]): EnvironmentsListDto => ({ items, unmanaged: [], pcAvailable: true, pcReason: null, hosts: { server: null, pc: null }, portLinkHost: null, serverAvailable: true, serverReason: null, serverId: null, checkedAt: new Date().toISOString() })
  const openMenu = () => fireEvent.pointerDown(screen.getByRole('button', { name: 'Mais ações de Loja' }), { button: 0, pointerType: 'mouse' })
  const renderPage = async () => {
    const { EnvironmentsPage } = await import('@/features/environments/components/EnvironmentsPage')
    return render(<EnvironmentsPage />)
  }

  it('deploy iniciado no card abre o modal; fechar e reabrir pelo card mostra o mesmo deploy, sem novo deploy', async () => {
    mocks.list.data = list([env()])
    mocks.action.mockImplementation((_input: unknown, options: { onSuccess: (result: { deployId: string | null; output: string | null }) => void }) => options.onSuccess({ deployId: 'd9', output: null }))
    const view = await renderPage()
    fireEvent.click(screen.getByRole('button', { name: /Redeploy/ }))
    const buttons = await screen.findAllByRole('button', { name: /Redeploy/ })
    fireEvent.click(buttons[buttons.length - 1]!)
    expect(mocks.action).toHaveBeenCalledWith({ action: 'deploy', ref: '' }, expect.anything())
    expect(mocks.push).not.toHaveBeenCalled()
    expect(screen.getByTestId('deploy-dialog').textContent).toContain('d9')
    fireEvent.click(screen.getByRole('button', { name: 'Fechar modal' }))
    expect(screen.queryByTestId('deploy-dialog')).toBeNull()
    // O deploy aparece em andamento na lista: reabrir pelo "Último deploy" e pelo "Ver log" da barra.
    mocks.list.data = list([env({ lastDeploy: running, deployProgress: { deployId: 'd9', startedAt: running.startedAt, estimateMs: 60_000, sampleSize: 3, initial: false } })])
    const { EnvironmentsPage } = await import('@/features/environments/components/EnvironmentsPage')
    view.rerender(<EnvironmentsPage />)
    fireEvent.click(screen.getByRole('button', { name: /Último deploy em andamento/ }))
    expect(screen.getByTestId('deploy-dialog').textContent).toContain('d9')
    fireEvent.click(screen.getByRole('button', { name: 'Fechar modal' }))
    fireEvent.click(screen.getByRole('button', { name: /Ver log/ }))
    expect(screen.getByTestId('deploy-dialog').textContent).toContain('d9')
    expect(mocks.action).toHaveBeenCalledTimes(1)
  })

  describe('regressão F4: Logs do ambiente no modal', () => {
    type Options = { onSuccess?: (result: { deployId: string | null; output: string | null }) => void; onError?: (error: Error) => void }
    const openModalFromFooter = async () => {
      await renderPage()
      fireEvent.click(screen.getByRole('button', { name: /Último deploy/ }))
    }

    it('durante um deploy do ambiente o atalho não aparece (o servidor recusaria)', async () => {
      mocks.list.data = list([env({ lastDeploy: running })])
      await openModalFromFooter()
      expect(screen.getByTestId('deploy-dialog')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Logs do ambiente' })).toBeNull()
    })

    it('PC fechado: o atalho segue a regra do botão Logs do card e não aparece', async () => {
      mocks.list.data = { ...list([env({ runOn: 'pc', deployedOn: { buildOn: 'pc', runOn: 'pc' }, lastDeploy: { ...running, status: 'success' } })]), pcAvailable: false }
      await openModalFromFooter()
      expect(screen.queryByRole('button', { name: 'Logs do ambiente' })).toBeNull()
    })

    it('ação recusada: o modal do deploy continua aberto e nenhum log abre', async () => {
      mocks.list.data = list([env({ lastDeploy: { ...running, status: 'success' } })])
      mocks.action.mockImplementation((_input: unknown, options: Options) => options.onError?.(new Error('recusado')))
      await openModalFromFooter()
      fireEvent.click(screen.getByRole('button', { name: 'Logs do ambiente' }))
      expect(mocks.action).toHaveBeenCalledWith({ action: 'logs' }, expect.anything())
      expect(screen.getByTestId('deploy-dialog')).toBeTruthy()
      expect(screen.queryByTestId('logs-dialog')).toBeNull()
    })

    it('logs lidos: só então o modal do deploy fecha e os logs aparecem', async () => {
      mocks.list.data = list([env({ lastDeploy: { ...running, status: 'success' } })])
      mocks.action.mockImplementation((_input: unknown, options: Options) => options.onSuccess?.({ deployId: null, output: 'linha 1' }))
      await openModalFromFooter()
      fireEvent.click(screen.getByRole('button', { name: 'Logs do ambiente' }))
      expect(screen.queryByTestId('deploy-dialog')).toBeNull()
      expect(screen.getByTestId('logs-dialog').textContent).toBe('linha 1')
    })

    describe('regressão F7: resposta tardia dos logs', () => {
      let pending: Options = {}
      beforeEach(() => {
        mocks.list.data = list([env({ lastDeploy: { ...running, status: 'success' } })])
        mocks.action.mockImplementation((_input: unknown, options: Options) => {
          pending = options
        })
      })

      it('trocar do deploy A para o B com os logs de A pendentes: B continua aberto e os logs de A são descartados', async () => {
        await openModalFromFooter()
        expect(screen.getByTestId('deploy-dialog').textContent).toContain('d9')
        fireEvent.click(screen.getByRole('button', { name: 'Logs do ambiente' }))
        fireEvent.click(screen.getByRole('button', { name: 'Fechar modal' }))
        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: /^Histórico de deploys/ }))
        fireEvent.click(await screen.findByRole('button', { name: 'Linha do histórico' }))
        expect(screen.getByTestId('deploy-dialog').textContent).toContain('dh')
        await act(async () => pending.onSuccess?.({ deployId: null, output: 'logs de A' }))
        expect(screen.getByTestId('deploy-dialog').textContent).toContain('dh')
        expect(screen.queryByTestId('logs-dialog')).toBeNull()
      })

      it('fechar e reabrir o MESMO deploy antes da resposta: a resposta antiga não fecha o modal reaberto', async () => {
        await openModalFromFooter()
        fireEvent.click(screen.getByRole('button', { name: 'Logs do ambiente' }))
        fireEvent.click(screen.getByRole('button', { name: 'Fechar modal' }))
        fireEvent.click(screen.getByRole('button', { name: /Último deploy/ }))
        expect(screen.getByTestId('deploy-dialog').textContent).toContain('d9')
        await act(async () => pending.onSuccess?.({ deployId: null, output: 'logs antigos' }))
        expect(screen.getByTestId('deploy-dialog').textContent).toContain('d9')
        expect(screen.queryByTestId('logs-dialog')).toBeNull()
      })

      it('modal fechado antes da resposta: os logs não abrem sozinhos depois', async () => {
        await openModalFromFooter()
        fireEvent.click(screen.getByRole('button', { name: 'Logs do ambiente' }))
        fireEvent.click(screen.getByRole('button', { name: 'Fechar modal' }))
        await act(async () => pending.onSuccess?.({ deployId: null, output: 'logs de A' }))
        expect(screen.queryByTestId('logs-dialog')).toBeNull()
        expect(screen.queryByTestId('deploy-dialog')).toBeNull()
      })
    })
  })

  it('Mover e implantar abre o modal do deploy da mudança', async () => {
    mocks.list.data = list([env()])
    await renderPage()
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /^Mover/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Mover e implantar' }))
    expect(screen.getByTestId('deploy-dialog').textContent).toContain('dm')
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('linha do Histórico fecha o histórico e abre o modal', async () => {
    mocks.list.data = list([env()])
    await renderPage()
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /^Histórico de deploys/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Linha do histórico' }))
    expect(screen.queryByTestId('history-dialog')).toBeNull()
    expect(screen.getByTestId('deploy-dialog').textContent).toContain('dh')
  })

  it('?deploy=<id> abre o modal uma vez e sai da URL (filtros ficam; estado null no replaceState)', async () => {
    mocks.list.data = list([env()])
    window.history.replaceState(null, '', '/ambientes?deploy=d5&busca=loja')
    const replace = vi.spyOn(window.history, 'replaceState')
    await act(async () => {
      await renderPage()
    })
    expect(screen.getByTestId('deploy-dialog').textContent).toContain('d5')
    expect(replace).toHaveBeenCalledWith(null, '', '/ambientes?busca=loja')
    expect(window.location.search).toBe('?busca=loja')
    replace.mockRestore()
  })
})
