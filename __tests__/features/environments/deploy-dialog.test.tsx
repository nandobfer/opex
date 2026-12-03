/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AxiosError, AxiosHeaders } from 'axios'
import { framerMotionMock } from '../../helpers/framer-motion'
import type { EnvironmentDeployInfoDto, EnvironmentDeploySummaryDto } from '@/features/environments/types'

/** Modal do deploy (OPE-247): cabeçalho pelo resumo, log ao vivo, resultado no fim, 404 e os atalhos do rodapé. */

const mocks = vi.hoisted(() => ({
  query: { data: undefined as EnvironmentDeployInfoDto | undefined, isLoading: false, isError: false, error: null as unknown, refetch: vi.fn() },
  ids: [] as (string | null)[],
}))

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('@/features/environments/hooks/useEnvironments', () => ({
  environmentDeployKey: (id: string | null) => ['environments', 'deploy', id],
  useEnvironmentDeploy: (id: string | null) => {
    mocks.ids.push(id)
    return mocks.query
  },
}))
vi.mock('@/features/environments/components/DeployLog', () => ({
  DeployLog: ({ deployId, onFinished }: { deployId: string; onFinished?: (status: string) => void }) => (
    <div data-testid="deploy-log">
      {deployId}
      <button type="button" onClick={() => onFinished?.('success')}>
        terminar
      </button>
    </div>
  ),
}))

import { DeployDialog } from '@/features/environments/components/DeployDialog'
import { deployDescription, deployResultText } from '@/features/environments/deploy-view'

const D1 = '6aff3402386f0b26bb31047b'
const D2 = '6aff3402386f0b26bb31047c'

const summary = (overrides: Partial<EnvironmentDeploySummaryDto> = {}): EnvironmentDeploySummaryDto => ({
  id: 'd1',
  kind: 'deploy',
  status: 'running',
  ref: 'main',
  commit: 'abc123def4567890',
  buildOn: 'pc',
  runOn: 'server',
  error: null,
  startedAt: '2026-11-27T15:00:00.000Z',
  finishedAt: null,
  durationMs: null,
  version: null,
  skipBuild: false,
  resumed: false,
  composeVersion: null,
  ...overrides,
})

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

beforeEach(() => {
  vi.clearAllMocks()
  client = new QueryClient()
  mocks.ids = []
  mocks.query = { data: { deploy: summary(), environmentId: 'e1', environmentName: 'Loja' }, isLoading: false, isError: false, error: null, refetch: vi.fn() }
})
afterEach(cleanup)

describe('textos do modal', () => {
  it('descrição: onde, ref @ commit e início; sem ref nem commit, sem "@"', () => {
    expect(deployDescription(summary())).toMatch(/Build no pc → execução no servidor · main @ abc123de · iniciado em 27\/11\/2026/)
    expect(deployDescription(summary({ ref: null, commit: null }))).not.toContain('@')
  })

  it('resultado: só no sucesso, com versão e ref @ commit', () => {
    expect(deployResultText(summary({ status: 'success', version: '1.2.3' }))).toBe('Implantado · v1.2.3 · main @ abc123de')
    expect(deployResultText(summary({ status: 'success', kind: 'move', version: null, ref: null, commit: null }))).toBe('Movido e implantado')
    expect(deployResultText(summary({ status: 'failed' }))).toBeNull()
  })
})

describe('DeployDialog', () => {
  it('aberto: título e descrição do resumo e o log do deploy; sem resultado enquanto roda', () => {
    render(<DeployDialog deployId={D1} onClose={vi.fn()} />, { wrapper })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Deploy de Loja' })).toBeTruthy()
    expect(within(dialog).getByText(/main @ abc123de/)).toBeTruthy()
    expect(within(dialog).getByTestId('deploy-log').textContent).toContain(D1)
    expect(within(dialog).queryByTestId('deploy-result')).toBeNull()
  })

  it('mudança de máquina: o título se ajusta', () => {
    mocks.query.data = { deploy: summary({ kind: 'move' }), environmentId: 'e1', environmentName: 'Loja' }
    render(<DeployDialog deployId={D1} onClose={vi.fn()} />, { wrapper })
    expect(screen.getByRole('heading', { name: 'Mudança de máquina de Loja' })).toBeTruthy()
  })

  it('concluído: mostra a versão e o commit; o fim do log relê o resumo', () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    mocks.query.data = { deploy: summary({ status: 'success', version: '1.44.0' }), environmentId: 'e1', environmentName: 'Loja' }
    render(<DeployDialog deployId={D1} onClose={vi.fn()} />, { wrapper })
    expect(screen.getByTestId('deploy-result').textContent).toContain('Implantado · v1.44.0 · main @ abc123de')
    fireEvent.click(screen.getByRole('button', { name: 'terminar' }))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['environments', 'deploy', D1] })
  })

  it('deploy inexistente (404): "Deploy não encontrado", sem log', () => {
    mocks.query = { data: undefined, isLoading: false, isError: true, refetch: vi.fn(), error: new AxiosError('404', '404', undefined, undefined, { status: 404, statusText: '', headers: {}, config: { headers: new AxiosHeaders() }, data: { success: false, error: 'Deploy não encontrado', code: 'DEPLOY_NOT_FOUND' } }) }
    render(<DeployDialog deployId={D2} onClose={vi.fn()} />, { wrapper })
    expect(screen.getByText('Deploy não encontrado')).toBeTruthy()
    expect(screen.queryByTestId('deploy-log')).toBeNull()
  })

  it('Fechar chama onClose; Logs do ambiente só quando o ambiente pode ler os logs', () => {
    const onClose = vi.fn()
    const onLogs = vi.fn()
    render(<DeployDialog deployId={D1} onClose={onClose} onEnvironmentLogs={onLogs} canOpenEnvironmentLogs={() => true} />, { wrapper })
    fireEvent.click(screen.getByRole('button', { name: /Logs do ambiente/ }))
    expect(onLogs).toHaveBeenCalledWith('e1')
    fireEvent.click(screen.getAllByRole('button', { name: 'Fechar' })[0]!)
    expect(onClose).toHaveBeenCalled()
    cleanup()
    render(<DeployDialog deployId={D1} onClose={vi.fn()} onEnvironmentLogs={onLogs} canOpenEnvironmentLogs={() => false} />, { wrapper })
    expect(screen.queryByRole('button', { name: /Logs do ambiente/ })).toBeNull()
  })

  it.each([['../../integrations?x=1'], ['d1'], ['6aff3402386f0b26bb31047b/../x']])('regressão F1: id de link fora do formato (%s) não dispara leitura do resumo nem do log', (bad) => {
    render(<DeployDialog deployId={bad} onClose={vi.fn()} />, { wrapper })
    expect(screen.getByText('Deploy não encontrado')).toBeTruthy()
    expect(screen.queryByTestId('deploy-log')).toBeNull()
    expect(mocks.ids.every((id) => id === null)).toBe(true)
  })

  it('fechado: nada na tela e nenhuma leitura', () => {
    render(<DeployDialog deployId={null} onClose={vi.fn()} />, { wrapper })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mocks.ids.every((id) => id === null)).toBe(true)
  })
})
