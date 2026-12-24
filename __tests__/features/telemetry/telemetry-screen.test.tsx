/** @vitest-environment happy-dom */

import '../../helpers/integrations-render'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TelemetryCoverageDto, TelemetryDiagnosticsDto, TelemetryOperationDto, TelemetryProjectDto } from '@/features/telemetry/types'

/** Integrações › Telemetria: situação das fontes, números por operação e cobertura dos projetos. */

const mocks = vi.hoisted(() => ({
  tab: 'geral',
  diagnostics: {} as Record<string, unknown>,
  coverage: {} as Record<string, unknown>,
  environment: vi.fn(),
  verify: vi.fn(),
  refetch: vi.fn(),
}))
vi.mock('framer-motion', async () => (await import('../../helpers/framer-motion')).framerMotionMock())
vi.mock('@nandobfer/integracoes/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useIntegrationTab: () => ({ tab: mocks.tab, requestTab: vi.fn(), pendingTab: null, confirmDiscard: vi.fn(), cancelDiscard: vi.fn() }),
  IntegrationTabs: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DetailHeader: () => <h1>Telemetria</h1>,
}))
vi.mock('@/features/telemetry/hooks/useTelemetryData', () => ({
  useTelemetryRealtime: () => undefined,
  useTelemetryDiagnostics: (environment: unknown) => {
    mocks.environment(environment)
    return { refetch: mocks.refetch, ...mocks.diagnostics }
  },
  useTelemetryCoverage: () => ({ refetch: mocks.refetch, ...mocks.coverage }),
  useVerifyTelemetry: () => ({ mutate: mocks.verify, isPending: false }),
}))

import { getIntegrationDef } from '@/features/integrations/registry/definitions'
import { collectionCells, instrumentationCell, registrationCells } from '@/features/telemetry/components/CoverageTab'
import { TelemetryEditorForm } from '@/features/telemetry/components/TelemetryEditorForm'

const show = (tab: string) => {
  mocks.tab = tab
  return render(
    <TelemetryEditorForm
      def={getIntegrationDef('telemetria')}
      data={{ id: 'telemetria', stored: true, publicValues: {}, secrets: {}, health: { status: 'ok' }, swaggerUrl: null, encryptionKeyConfigured: true } as never}
      draft={{ swaggerUrl: '', publicValues: { productionEnabled: true, samplePercent: 100 }, secrets: {} }}
      setDraft={vi.fn()}
      dirty={false}
      pending={false}
      onSave={async () => true}
      onUndo={vi.fn()}
    />,
  )
}

const operation: TelemetryOperationDto = { name: 'tasks.list.filter', label: 'Filtrar a lista de tarefas', description: null, side: 'browser', count: 10, estimated: 20, ok: 8, error: 1, cancelled: 1, errors: [{ type: 'network', count: 1 }], averageMs: 120, p95Ms: 250, p95Above: false, lastAt: null, prometheus: { count: 9, errors: 1 }, umami: { event: 'task_filter_apply', count: 4 } }

const diagnostics: TelemetryDiagnosticsDto = {
  environment: 'production',
  currentEnvironment: 'production',
  settings: { enabled: true, sampleRate: 0.5 },
  hours: 24,
  sources: [
    { id: 'browser', state: 'partial', message: 'Medições perdidas por falha de envio: 2.', lastAt: '2026-12-24T12:00:00.000Z', checkedAt: null },
    { id: 'server', state: 'receiving', message: null, lastAt: '2026-12-24T12:00:00.000Z', checkedAt: null },
    { id: 'prometheus', state: 'transport', message: 'O Prometheus não respondeu', lastAt: null, checkedAt: '2026-12-24T12:00:00.000Z' },
    { id: 'umami', state: 'denied', message: 'O Umami recusou a chave de API', lastAt: null, checkedAt: '2026-12-24T12:00:00.000Z' },
  ],
  operations: [operation],
  transport: { batches: 3, dropped: 0, failed: 2, refused: 0, rejected: 3, rejectedBy: [{ reason: 'rate', count: 3 }], limited: 0, sends: 3, averageSendMs: 40 },
  releases: [
    { version: '1.2.4', buildId: 'c', commit: 'fedcba9876', startedAt: '2026-12-24T12:00:00.000Z', count: 2, operations: [{ ...operation, count: 2, estimated: 2, ok: 0, error: 2, cancelled: 0, errors: [{ type: 'server', count: 2 }], prometheus: { count: 2, errors: 2 } }] },
    { version: '1.2.3', buildId: 'b', commit: 'abcdef1234', startedAt: '2026-12-23T12:00:00.000Z', count: 8, operations: [{ ...operation, count: 8, estimated: 8, error: 0, cancelled: 0, errors: [], prometheus: null }] },
  ],
}

const project = (change: Partial<TelemetryProjectDto> = {}): TelemetryProjectDto => ({ id: 'opex', name: 'Opex', prometheus: null, umami: null, version: null, commit: null, ...change })
const prometheus = (change: object = {}) => ({ up: true, lastScrapeAt: null, checkedAt: '2026-12-24T12:00:00.000Z', sdk: true, enabled: true, ...change })
const coverage = (change: Partial<TelemetryCoverageDto> = {}): TelemetryCoverageDto => ({
  days: 7,
  checkedAt: '2026-12-24T12:00:00.000Z',
  sources: [
    { id: 'prometheus', state: 'receiving', message: null, checkedAt: null },
    { id: 'umami', state: 'receiving', message: null, checkedAt: null },
  ],
  projects: [project()],
  ...change,
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.diagnostics = { data: diagnostics, isError: false }
  mocks.coverage = { data: coverage(), isError: false }
})
afterEach(cleanup)

describe('aba Geral', () => {
  it('tem um interruptor por ambiente, a amostragem e os dois acessos ao Umami com instruções', () => {
    show('geral')
    for (const label of ['Coletar em produção', 'Coletar nas prévias', 'Coletar em desenvolvimento', 'Amostragem', 'Usuário do Umami', 'Senha do Umami', 'Chave de API do Umami']) expect(screen.getAllByText(label).length).toBeGreaterThan(0)
    expect(within(screen.getByRole('region', { name: 'Como dar acesso ao Umami' })).getByText(/3\.4\.0 ou mais recente/)).toBeTruthy()
  })
})

describe('aba Diagnóstico', () => {
  it('mostra a situação de cada fonte com o motivo e os números com unidade e denominador', () => {
    show('diagnostico')
    expect(within(screen.getByRole('article', { name: 'Navegador' })).getByText('Recebendo com perdas')).toBeTruthy()
    expect(within(screen.getByRole('article', { name: 'Servidor' })).getByText('Recebendo')).toBeTruthy()
    expect(within(screen.getByRole('article', { name: 'Prometheus' })).getByText('Falha de transporte')).toBeTruthy()
    expect(within(screen.getByRole('article', { name: 'Umami' })).getByText('O Umami recusou a chave de API')).toBeTruthy()
    const table = screen.getByRole('region', { name: 'Operações' })
    expect(table.textContent).toContain('amostragem atual de 50%')
    expect(table.textContent).toContain('8 de 10 (80%)')
    expect(table.textContent).toContain('≈ 20 no total')
    expect(table.textContent).toContain('Rede: 1')
    expect(table.textContent).toContain('95% em até 250 ms')
    expect(screen.getByRole('region', { name: 'Envio do navegador' }).textContent).toContain('Limite de envios: 3')
  })

  it('mostra em qual versão cada erro aconteceu', () => {
    show('diagnostico')
    const versions = within(screen.getByRole('region', { name: 'Versões medidas' }))
    expect(versions.getByRole('rowgroup', { name: 'v1.2.4 · fedcba9' }).textContent).toContain('Servidor: 2')
    expect(versions.getByRole('rowgroup', { name: 'v1.2.3 · abcdef1' }).textContent).toContain('0 (0%)')
  })

  it('por versão, avisa que o Prometheus e o Umami não comprovam a versão do navegador', () => {
    const read = { ...operation, name: 'tasks.list.read', label: 'Ler as tarefas no servidor', side: 'server' as const, prometheus: { count: 7, errors: 0 }, umami: null }
    mocks.diagnostics = { data: { ...diagnostics, releases: [{ ...diagnostics.releases[0]!, operations: [{ ...operation, prometheus: null, umami: { event: 'task_filter_apply', count: null } }, read] }] }, isError: false }
    show('diagnostico')
    const cells = (region: string, name: RegExp) => within(within(screen.getByRole('region', { name: region })).getByRole('row', { name })).getAllByRole('cell').slice(-2).map(({ textContent }) => textContent)
    expect(cells('Versões medidas', /Filtrar a lista/)).toEqual(['Não comprovada', 'Não comprovada'])
    expect(cells('Versões medidas', /Ler as tarefas/)).toEqual(['7', 'Sem evento'])
    expect(cells('Operações', /Filtrar a lista/)).toEqual(['9Erros: 1', '4'])
  })

  it('fora de produção não mostra as contagens do Prometheus e do Umami', () => {
    mocks.diagnostics = { data: { ...diagnostics, environment: 'preview' }, isError: false }
    show('diagnostico')
    expect(screen.queryByRole('columnheader', { name: /Prometheus/ })).toBeNull()
  })

  it('troca de ambiente e verifica na hora', () => {
    show('diagnostico')
    fireEvent.click(screen.getByText('Prévias'))
    expect(mocks.environment).toHaveBeenLastCalledWith('preview')
    fireEvent.click(screen.getByRole('button', { name: /Verificar agora/ }))
    expect(mocks.verify).toHaveBeenCalledOnce()
  })

  it('carregando mostra o esqueleto; com erro, tenta de novo', () => {
    mocks.diagnostics = { data: undefined, isError: false }
    const view = show('diagnostico')
    expect(screen.getByRole('status', { name: 'Carregando' })).toBeTruthy()
    view.unmount()
    mocks.diagnostics = { data: undefined, isError: true, error: new Error('x') }
    show('diagnostico')
    fireEvent.click(screen.getByRole('button', { name: /Tentar novamente/ }))
    expect(mocks.refetch).toHaveBeenCalledOnce()
  })
})

describe('aba Cobertura', () => {
  it('cadastro sem recepção não aparece como coleta', () => {
    const item = project({ prometheus: prometheus({ up: false }), umami: { domain: 'x', pageviews: 0, events: 0, checkedAt: '' } })
    expect(registrationCells(item, coverage()).map(({ label }) => label)).toEqual(['Prometheus', 'Umami'])
    expect(instrumentationCell(item, coverage()).label).toBe('Desconhecida')
    expect(collectionCells(item, coverage()).map(({ label }) => label)).toEqual(['Prometheus sem resposta', 'Umami sem visitas'])
  })

  it('fonte que nunca respondeu fica como não verificada, e não como sem cadastro', () => {
    const unread = coverage({ sources: [{ id: 'prometheus', state: 'unchecked', message: null, checkedAt: null }, { id: 'umami', state: 'denied', message: 'Recusado', checkedAt: null }] })
    expect(registrationCells(project(), unread).map(({ label }) => label)).toEqual(['Não verificado', 'Não verificado'])
    expect(registrationCells(project(), coverage()).map(({ label }) => label)).toEqual(['Sem alvo no Prometheus', 'Sem site no Umami'])
  })

  it.each([
    [prometheus(), 'SDK ligado'],
    [prometheus({ enabled: false }), 'SDK com a coleta desligada'],
    [prometheus({ sdk: false, enabled: null }), 'Só métricas próprias'],
  ])('instrumentação %#: %s', (value, label) => {
    expect(instrumentationCell(project({ prometheus: value }), coverage()).label).toBe(label)
  })

  it('avisa que a fonte falhou e que os dados são da última leitura', () => {
    mocks.coverage = { data: coverage({ sources: [{ id: 'prometheus', state: 'receiving', message: null, checkedAt: null }, { id: 'umami', state: 'denied', message: 'O Umami recusou o acesso.', checkedAt: null }], projects: [project({ version: '1.2.3' })] }), isError: false }
    show('cobertura')
    expect(screen.getByText('Umami: Acesso negado')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Projetos' })).getByText('v1.2.3')).toBeTruthy()
  })
})
