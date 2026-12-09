/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'
import type { ComposeServicesDto, EnvironmentDto, EnvironmentEnvValuesDto, EnvironmentsListDto } from '@/features/environments/types'
import { EMPTY_SERVICE_VALUES } from '@/features/environments/service-overrides'
import { ED25519_PRIVATE } from '../../helpers/ssh-keys'

/** Página Novo/Editar ambiente (OPE-211): seções, variáveis, leitura do compose, serviços, salvar e sair. */

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  refetch: vi.fn(),
  read: vi.fn(),
  action: vi.fn(),
  push: vi.fn(),
  envValuesOpen: [] as boolean[],
  values: { data: undefined as EnvironmentEnvValuesDto | undefined, isError: false, isFetching: false },
  readState: { isPending: false, isError: false },
  list: { isLoading: false, isError: false, data: undefined as EnvironmentsListDto | undefined, error: null, refetch: vi.fn() },
  toast: Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }),
  servers: { data: [] as unknown[], isLoading: false },
  saveServer: vi.fn(),
}))

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }), usePathname: () => '/ambientes/e1/editar', useSearchParams: () => new URLSearchParams() }))
vi.mock('@/features/agentic/hooks/useAgentic', () => ({ useCentrals: () => ({ data: [{ id: 'c1', projectName: 'Loja', repo: 'nandobfer/loja' }, { id: 'c2', projectName: 'CRM', repo: 'nandobfer/crm' }], isLoading: false }) }))
// Repositórios do Opex para o vínculo do adotado/gerenciado com o cliente (OPE-264).
vi.mock('@/features/github/hooks/useGithub', () => ({
  useGithubLinks: () => ({ data: [{ id: 'p1', name: 'casaludica.mkt', repo: 'nandobfer/casaludica.mkt' }, { id: 'p2', name: 'casaludica.mkt.api', repo: 'nandobfer/casaludica.mkt.api' }], isLoading: false }),
}))
vi.mock('@/features/environments/hooks/useEnvironments', () => ({
  useEnvironments: () => mocks.list,
  useEnvironmentsRealtime: () => undefined,
  useSaveEnvironment: () => ({ mutate: mocks.save, isPending: false }),
  useEnvironmentEnvValues: (_id: string | null, open: boolean) => {
    mocks.envValuesOpen.push(open)
    return { ...mocks.values, refetch: mocks.refetch }
  },
  useReadComposeServices: () => ({ mutate: mocks.read, ...mocks.readState }),
  useEnvironmentAction: () => ({ mutate: mocks.action, isPending: false }),
  useRegistryStatus: () => ({ data: { running: true, port: 5050, detail: 'No ar' }, isError: false }),
}))
vi.mock('@/features/environments/hooks/useEnvironmentServers', () => ({
  useEnvironmentServers: () => mocks.servers,
  useSaveEnvironmentServer: () => ({ mutate: mocks.saveServer, isPending: false }),
  useTestServerConnection: () => ({ mutate: vi.fn(), isPending: false }),
  useInspectPrivateKey: () => ({ mutateAsync: vi.fn(async () => ({ type: 'ed25519', fingerprint: 'SHA256:abc', encrypted: false, comment: null })) }),
  useRevealServerSecret: () => ({ mutate: vi.fn(), isPending: false }),
}))
// O modal do deploy tem os próprios testes: aqui basta saber qual deploy ele abriu (OPE-247).
vi.mock('@/features/environments/components/DeployDialog', () => ({
  DeployDialog: ({ deployId, onClose }: { deployId: string | null; onClose: () => void }) =>
    deployId ? (
      <div data-testid="deploy-dialog">
        {deployId}
        <button type="button" onClick={onClose}>
          Fechar modal
        </button>
      </div>
    ) : null,
}))
vi.mock('@/features/environments/hooks/useEnvironmentCompose', () => ({
  useEnvironmentCompose: () => ({ isLoading: false, isError: false, data: undefined, refetch: vi.fn() }),
  useComposeRevision: () => ({ isLoading: false, isError: false, data: undefined }),
  useSaveCompose: () => ({ mutate: vi.fn(), isPending: false }),
  useRestoreCompose: () => ({ mutate: vi.fn(), isPending: false }),
}))

import { EnvironmentEditorForm } from '@/features/environments/components/editor/EnvironmentEditorForm'
import { EnvironmentEditorPage } from '@/features/environments/components/editor/EnvironmentEditorPage'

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
  limitsConfigured: true,
  deployedLimits: null,
  composeOverrides: null,
  deployedComposeOverrides: null,
  deployedOn: { buildOn: 'server', runOn: 'server' },
  deployedVersion: null,
  deployedComposeVersion: null,
  lastDeploy: null,
  services: [],
  createdAt: '2026-11-27T10:00:00.000Z',
  updatedAt: '2026-11-27T10:00:00.000Z',
  ...overrides,
})

const COMPOSE: ComposeServicesDto = {
  services: [
    { name: 'app', hasBuild: true, declared: { memoryGb: null, swapGb: null, cpus: null }, limitStyle: { memory: 'deploy', cpus: 'deploy' }, values: { ...EMPTY_SERVICE_VALUES, command: ['npm', 'start'], restart: 'unless-stopped', environment: [{ key: 'TOKEN', value: 'do-compose' }] }, unreadable: { ports: ['8080:${ALVO}'], volumes: [] } },
    { name: 'db', hasBuild: false, declared: { memoryGb: 1, swapGb: null, cpus: null }, limitStyle: { memory: 'service', cpus: 'service' }, values: { ...EMPTY_SERVICE_VALUES, image: 'mongo:7' }, unreadable: { ports: [], volumes: [] } },
  ],
}

const HOSTS = { server: { cpus: 8, memoryGb: 31 }, pc: null }

/** Servidores (OPE-242): o do Opex e um remoto pronto. */
const serverDto = (overrides: Record<string, unknown>) => ({
  id: 'srv-opex',
  kind: 'opex',
  isDefault: true,
  name: 'Servidor do Opex',
  host: '10.0.0.1',
  port: 22,
  username: 'burgos',
  authKind: 'key',
  hasPassword: false,
  hasPrivateKey: true,
  hasPassphrase: false,
  keyInfo: null,
  hostFingerprint: 'SHA256:x',
  hostKeyMismatch: null,
  lastTest: { ok: true, at: '2026-11-27T10:00:00.000Z', steps: [] },
  settings: { baseDir: 'opex-envs', registryPort: 5050, keepTags: 5, portLinkHost: '' },
  readiness: 'ready',
  reason: null,
  environmentCount: 0,
  environments: [],
  createdAt: '',
  updatedAt: '2026-11-27T10:00:00.000Z',
  ...overrides,
})
const SERVER_OPEX = serverDto({})
const SERVER_PROD = serverDto({ id: 'a'.repeat(24), kind: 'custom', isDefault: false, name: 'Produção', host: 'prod.example', username: 'deploy' })
const open = (value: EnvironmentDto | null = env()) => render(<EnvironmentEditorForm env={value} pcAvailable pcReason={null} hosts={HOSTS} />)
const respond = () => mocks.read.mockImplementation((_input: unknown, options: { onSuccess: (result: ComposeServicesDto) => void }) => options.onSuccess(COMPOSE))
const saveButton = () => screen.getAllByRole('button', { name: 'Salvar' })[0]!
const valueInput = (index: number) => screen.getByLabelText(`Valor da variável ${index}`) as HTMLInputElement
const savedInput = () => mocks.save.mock.calls.at(-1)![0]
const servicesSection = () => document.getElementById('ambiente-servicos')!
const panel = () => within(screen.getByLabelText(/^Serviço (app|db)$/))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.envValuesOpen = []
  mocks.servers = { data: [SERVER_OPEX, SERVER_PROD], isLoading: false }
  mocks.readState = { isPending: false, isError: false }
  mocks.values = { data: { items: [{ key: 'TOKEN', value: 'segredo' }] }, isError: false, isFetching: false }
  window.history.replaceState(null, '', '/ambientes/e1/editar')
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(cleanup)

describe('página e seções', () => {
  it('Editar abre com o salvo, o índice das seções e as variáveis lidas à parte (skeleton e depois os valores)', async () => {
    mocks.values = { data: undefined, isError: false, isFetching: true }
    const view = open()
    expect(screen.getByRole('heading', { name: 'Editar Loja' })).toBeTruthy()
    const nav = screen.getByRole('navigation', { name: 'Seções do ambiente' })
    expect(within(nav).getAllByRole('link').map((link) => link.textContent)).toEqual(['Identificação', 'Origem', 'Servidor e SSH', 'Execução', 'Variáveis extras', 'Recursos', 'Serviços do compose'])
    expect(screen.getByLabelText('Carregando as variáveis')).toBeTruthy()
    expect(saveButton().hasAttribute('disabled')).toBe(true)
    expect(mocks.envValuesOpen.every(Boolean)).toBe(true)
    mocks.values = { data: { items: [{ key: 'TOKEN', value: 'segredo' }] }, isError: false, isFetching: false }
    view.rerender(<EnvironmentEditorForm env={env()} pcAvailable pcReason={null} hosts={HOSTS} />)
    await waitFor(() => expect(valueInput(1).value).toBe('segredo'))
    expect(saveButton().hasAttribute('disabled')).toBe(false)
    expect(screen.getByText('Tudo salvo')).toBeTruthy()
  })

  it('erro ao ler as variáveis: Salvar bloqueado, com Tentar novamente', () => {
    mocks.values = { data: undefined, isError: true, isFetching: false }
    open()
    expect(saveButton().hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getAllByRole('button', { name: /Tentar novamente/ })[0]!)
    expect(mocks.refetch).toHaveBeenCalled()
  })

  it('alterar marca a seção no índice e o status; o tempo real (env novo do servidor) não reseta o que foi digitado', async () => {
    const view = open()
    await waitFor(() => expect(valueInput(1).value).toBe('segredo'))
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Loja nova' } })
    await waitFor(() => expect(screen.getByText('Alterações não salvas em Identificação')).toBeTruthy())
    expect(within(screen.getByRole('navigation', { name: 'Seções do ambiente' })).getByLabelText('alterada')).toBeTruthy()
    view.rerender(<EnvironmentEditorForm env={env({ services: [] })} pcAvailable pcReason={null} hosts={HOSTS} />)
    expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Loja nova')
  })

  it('alteração feita em outro lugar: aviso com Recarregar (descarta) e Manter', async () => {
    const view = open()
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Minha edição' } })
    view.rerender(<EnvironmentEditorForm env={env({ name: 'Loja do agente', updatedAt: '2026-11-27T11:00:00.000Z' })} pcAvailable pcReason={null} hosts={HOSTS} />)
    expect(screen.getByText(/foi alterado em outro lugar/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Recarregar' }))
    await waitFor(() => expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Loja do agente'))
    expect(screen.queryByText(/foi alterado em outro lugar/)).toBeNull()
  })

  it('salvar com erro rola até a primeira seção com erro e o índice mostra o alerta', async () => {
    open()
    await waitFor(() => expect(valueInput(1).value).toBe('segredo'))
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: '' } })
    await act(async () => fireEvent.click(saveButton()))
    expect(mocks.save).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole('button', { name: /Erro em Identificação/ })).toBeTruthy())
    expect(within(screen.getByRole('navigation', { name: 'Seções do ambiente' })).getByLabelText('com erro')).toBeTruthy()
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
  })

  it('Editar salvo fica na página: "Tudo salvo" e o aviso com Fazer deploy (abre o modal do deploy na página, OPE-247)', async () => {
    mocks.save.mockImplementation((_values: unknown, options: { onSuccess: (saved: EnvironmentDto) => void }) => options.onSuccess(env({ updatedAt: '2026-11-27T12:00:00.000Z' })))
    mocks.action.mockImplementation((_input: unknown, options: { onSuccess: (result: { deployId: string }) => void }) => options.onSuccess({ deployId: 'd9' }))
    open()
    await waitFor(() => expect(valueInput(1).value).toBe('segredo'))
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Loja 2' } })
    await act(async () => fireEvent.click(saveButton()))
    await waitFor(() => expect(screen.getByText(/Salvo. As mudanças valem no próximo deploy/)).toBeTruthy())
    expect(screen.getByText('Tudo salvo')).toBeTruthy()
    expect(mocks.push).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Fazer deploy/ }))
    expect(mocks.action).toHaveBeenCalledWith({ action: 'deploy' }, expect.anything())
    expect(mocks.push).not.toHaveBeenCalled()
    expect(screen.getByTestId('deploy-dialog').textContent).toContain('d9')
    // Fechar o aviso "Salvo" não fecha o modal.
    fireEvent.click(screen.getByRole('button', { name: 'Fechar o aviso' }))
    expect(screen.getByTestId('deploy-dialog').textContent).toContain('d9')
  })

  it('OPE-264: adotado escolhe o repositório do cliente (Nenhum tira); a central só explica que herda o da central', async () => {
    const adopted = env({ source: { kind: 'adopted', machine: 'server', workingDir: '/home/casaludica/casaludica.mkt', configFiles: ['/home/casaludica/casaludica.mkt/docker-compose.yml'], projectName: 'casaludicamkt', git: true, pullOnRedeploy: false }, projectId: 'p1' })
    open(adopted)
    await waitFor(() => expect(valueInput(1).value).toBe('segredo'))
    expect(screen.getByText('casaludica.mkt (nandobfer/casaludica.mkt)')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Repositório do cliente'))
    fireEvent.click(await screen.findByText('casaludica.mkt.api'))
    await act(async () => fireEvent.click(saveButton()))
    await waitFor(() => expect(mocks.save).toHaveBeenCalled())
    expect(savedInput()).toMatchObject({ projectId: 'p2' })
    fireEvent.click(screen.getByLabelText('Repositório do cliente'))
    fireEvent.click(await screen.findByText('Nenhum'))
    await act(async () => fireEvent.click(saveButton()))
    await waitFor(() => expect(savedInput()).toMatchObject({ projectId: null }))
    cleanup()
    open()
    expect(screen.queryByLabelText('Repositório do cliente')).toBeNull()
    expect(screen.getByText('Os clientes do repositório da central veem este ambiente no portal.')).toBeTruthy()
  })

  it('Cancelar com alterações pede para descartar; sem alterações volta direto', async () => {
    open()
    await waitFor(() => expect(valueInput(1).value).toBe('segredo'))
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' })[0]!)
    expect(mocks.push).toHaveBeenCalledWith('/ambientes')
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Outra' } })
    await waitFor(() => expect(screen.getByText(/Alterações não salvas/)).toBeTruthy())
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' })[0]!)
    expect(screen.getByText('Descartar alterações?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Descartar e sair' }))
    expect(mocks.push).toHaveBeenCalledTimes(2)
  })
})

describe('Novo', () => {
  it('o nome gera o slug; a central é escolhida pela busca; o compose é lido sozinho; criar volta para a lista', async () => {
    respond()
    mocks.save.mockImplementation((_values: unknown, options: { onSuccess: (saved: EnvironmentDto) => void }) => options.onSuccess(env()))
    open(null)
    expect(screen.getByRole('heading', { name: 'Novo ambiente' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Loja Homologação' } })
    expect((screen.getByLabelText('Slug') as HTMLInputElement).value).toBe('loja-homologacao')
    expect(mocks.read).not.toHaveBeenCalled()
    fireEvent.click(screen.getByLabelText('Central (repositório)'))
    fireEvent.click(await screen.findByText('CRM'))
    await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(1))
    expect(mocks.read.mock.calls[0]![0]).toEqual({ source: expect.objectContaining({ kind: 'central', centralId: 'c2', services: [] }) })
    // Serviços do compose lido viram atalhos para escolher os do ambiente.
    fireEvent.click(await screen.findByRole('button', { name: 'Incluir o serviço db' }))
    expect(screen.getByText('Só db sobe(m) no ambiente.')).toBeTruthy()
    await act(async () => fireEvent.click(screen.getAllByRole('button', { name: 'Criar ambiente' })[0]!))
    await waitFor(() => expect(mocks.save).toHaveBeenCalled())
    expect(savedInput()).toMatchObject({ name: 'Loja Homologação', slug: 'loja-homologacao', source: { centralId: 'c2', services: ['db'] } })
    expect(mocks.push).toHaveBeenCalledWith('/ambientes')
  })

  it('mudar a ref lê o compose de novo depois da espera', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      respond()
      open()
      await act(async () => vi.advanceTimersByTime(10))
      expect(mocks.read).toHaveBeenCalledTimes(1)
      fireEvent.change(screen.getByLabelText('Ref (branch, tag ou commit)'), { target: { value: 'release' } })
      await act(async () => vi.advanceTimersByTime(300))
      expect(mocks.read).toHaveBeenCalledTimes(1)
      await act(async () => vi.advanceTimersByTime(900))
      expect(mocks.read).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('serviços do compose', () => {
  it('lista os serviços lidos com selos; Editar abre com o valor do compose; Voltar ao do compose desfaz; salvar envia os ajustes', async () => {
    respond()
    open(env({ composeOverrides: { services: [{ service: 'antigo', ...EMPTY_SERVICE_VALUES, restart: 'always' }], yaml: '' } }))
    await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(1))
    const list = within(screen.getByRole('listbox', { name: 'Serviços do compose' }))
    expect(list.getAllByRole('option').map((option) => option.textContent)).toEqual([expect.stringContaining('app'), expect.stringContaining('db'), expect.stringContaining('antigo')])
    expect(list.getByText('não está no compose')).toBeTruthy()
    expect(list.getByText('mongo:7')).toBeTruthy()
    // O primeiro serviço vem escolhido.
    expect(panel().getByText('npm start')).toBeTruthy()
    expect(panel().getByText(/Não foi possível ler este item do compose: 8080:\$\{ALVO\}/)).toBeTruthy()
    fireEvent.click(panel().getByRole('button', { name: 'Editar Command' }))
    await waitFor(() => expect((panel().getByLabelText('command de app') as HTMLInputElement).value).toBe('npm start'))
    fireEvent.click(panel().getByRole('button', { name: 'Editar Environment' }))
    await waitFor(() => expect(panel().getByText(/O environment do serviço vence as Variáveis extras com o mesmo nome: TOKEN/)).toBeTruthy())
    fireEvent.click(panel().getByRole('button', { name: 'Voltar Environment ao do compose' }))
    expect(mocks.toast).toHaveBeenCalledWith('Environment de app voltou ao do compose', expect.objectContaining({ action: expect.objectContaining({ label: 'Desfazer' }) }))
    await act(async () => fireEvent.click(saveButton()))
    await waitFor(() => expect(mocks.save).toHaveBeenCalled())
    expect(savedInput().composeOverrides.services).toEqual([
      { service: 'antigo', ...EMPTY_SERVICE_VALUES, restart: 'always' },
      { service: 'app', ...EMPTY_SERVICE_VALUES, command: ['npm', 'start'] },
    ])
  })

  it('escolher por clique, por ↑/↓ e pela URL (?servico=)', async () => {
    respond()
    window.history.replaceState(null, '', '/ambientes/e1/editar?servico=db')
    open()
    await waitFor(() => expect(screen.getByLabelText('Serviço db')).toBeTruthy())
    fireEvent.keyDown(screen.getByRole('listbox', { name: 'Serviços do compose' }), { key: 'ArrowUp' })
    await waitFor(() => expect(screen.getByLabelText('Serviço app')).toBeTruthy())
    fireEvent.click(screen.getByRole('option', { name: /db/ }))
    await waitFor(() => expect(screen.getByLabelText('Serviço db')).toBeTruthy())
    expect(window.location.search).toBe('?servico=db')
    // No celular, a lista vira um seletor com busca.
    expect(screen.getByRole('button', { name: 'Serviço' })).toBeTruthy()
  })

  it('Desfazer os ajustes deste serviço pede confirmação', async () => {
    respond()
    open(env({ composeOverrides: { services: [{ service: 'app', ...EMPTY_SERVICE_VALUES, image: 'nginx:1.27' }], yaml: '' } }))
    await waitFor(() => expect(panel().getByText(/Com imagem própria/)).toBeTruthy())
    fireEvent.click(panel().getByRole('button', { name: /Desfazer os ajustes deste serviço/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Desfazer os ajustes' }))
    await act(async () => fireEvent.click(saveButton()))
    await waitFor(() => expect(mocks.save).toHaveBeenCalled())
    expect(savedInput().composeOverrides.services).toEqual([])
  })

  it('falha na leitura: aviso com Tentar novamente e os ajustes salvos continuam na lista', async () => {
    mocks.readState = { isPending: false, isError: true }
    open(env({ composeOverrides: { services: [{ service: 'app', ...EMPTY_SERVICE_VALUES, restart: 'always' }], yaml: '' } }))
    await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(1))
    expect(within(servicesSection()).getByText(/Não foi possível ler o compose da origem/)).toBeTruthy()
    expect(screen.getByLabelText('Serviço app')).toBeTruthy()
    fireEvent.click(within(servicesSection()).getByRole('button', { name: /Tentar novamente/ }))
    expect(mocks.read).toHaveBeenCalledTimes(2)
  })

  it('limites "Por serviço": a seção Recursos resume e leva ao grupo Recursos do painel do serviço', async () => {
    respond()
    open(env({ limits: { mode: 'service', services: [{ service: 'db', memoryGb: 2, swapGb: null, cpus: null }] } }))
    await waitFor(() => expect(mocks.read).toHaveBeenCalled())
    const resources = within(document.getElementById('ambiente-recursos')!)
    expect(resources.getByText('Sem limite')).toBeTruthy()
    fireEvent.click(resources.getByRole('button', { name: 'Ajustar os limites de db' }))
    await waitFor(() => expect(screen.getByLabelText('Serviço db')).toBeTruthy())
    expect(panel().getByText(/No compose: RAM 1 GiB/)).toBeTruthy()
    expect((document.getElementById('environment-limits-db-memory') as HTMLInputElement).value).toBe('2')
  })

  it('YAML avançado: erro com a linha bloqueia Salvar; as chaves aparecem como chips no painel', async () => {
    respond()
    open(env({ composeOverrides: { services: [], yaml: 'app:\n  stop_signal: SIGINT\n' } }))
    await waitFor(() => expect(panel().getByText('stop_signal')).toBeTruthy())
    const editor = screen.getByLabelText('YAML avançado (bloco services: do override)') as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: 'app:\n  env_file: x\n' } })
    await waitFor(() => expect(document.body.textContent).toContain('app.env_file não pode ir no YAML avançado'))
    await act(async () => fireEvent.click(saveButton()))
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('"O que muda no deploy": o override com os valores do environment ocultos e o selo de diferença', async () => {
    respond()
    open(env({ composeOverrides: { services: [{ service: 'app', ...EMPTY_SERVICE_VALUES, environment: [{ key: 'SENHA', value: 'segredo-real' }] }], yaml: '' } }))
    await waitFor(() => expect(mocks.read).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: /O que muda no deploy/ }))
    const preview = screen.getByLabelText('Override do próximo deploy')
    expect(preview.textContent).toContain('SENHA: "[valor oculto]"')
    expect(preview.textContent).not.toContain('segredo-real')
    expect(screen.getByText('Difere do implantado')).toBeTruthy()
  })
})

describe('EnvironmentEditorPage', () => {
  const list = (items: EnvironmentDto[]): EnvironmentsListDto => ({ items, unmanaged: [], pcAvailable: true, pcReason: null, hosts: HOSTS } as unknown as EnvironmentsListDto)

  it('carregando, não encontrado e erro', () => {
    mocks.list = { ...mocks.list, isLoading: true, data: undefined }
    const view = render(<EnvironmentEditorPage id="e1" />)
    expect(screen.getByLabelText('Carregando o ambiente')).toBeTruthy()
    mocks.list = { ...mocks.list, isLoading: false, data: list([]) }
    view.rerender(<EnvironmentEditorPage id="e1" />)
    expect(screen.getByText('Ambiente não encontrado')).toBeTruthy()
    mocks.list = { ...mocks.list, isError: true, data: undefined }
    view.rerender(<EnvironmentEditorPage id="e1" />)
    expect(screen.getByText('Não foi possível carregar o ambiente')).toBeTruthy()
    mocks.list = { ...mocks.list, isError: false, data: list([env()]) }
    view.rerender(<EnvironmentEditorPage id="e1" />)
    expect(screen.getByRole('heading', { name: 'Editar Loja' })).toBeTruthy()
  })
})

/** Esperas do fluxo de criar servidor no diálogo: a validação e o envio podem passar de 1 s num runner carregado (CI). */
const SLOW = { timeout: 5_000 }

describe('OPE-242: Servidor e SSH', () => {
  const section = () => within(document.getElementById('ambiente-servidor')!)
  const pickServer = async (name: string) => {
    fireEvent.click(document.getElementById('environment-server')!)
    const options = await screen.findAllByText(name)
    fireEvent.click(options.at(-1)!)
  }

  it('padrão: o Servidor do Opex, com o resumo; sem o modo do código', () => {
    open(null)
    expect(section().getByTestId('server-summary').textContent).toContain('Servidor do Opex')
    expect(section().queryByRole('radiogroup', { name: 'Como o código chega ao servidor' })).toBeNull()
  })

  it('escolher um servidor remoto: grava o id, deixa build e execução no servidor e mostra o modo do código (imagem desabilitada)', async () => {
    respond()
    mocks.save.mockImplementation((_values: unknown, options: { onSuccess: (saved: EnvironmentDto) => void }) => options.onSuccess(env()))
    open(env({ buildOn: 'pc', runOn: 'server' }))
    await pickServer('Produção')
    const group = await section().findByRole('radiogroup', { name: 'Como o código chega ao servidor' })
    const image = within(group).getByRole('radio', { name: /Disponível em breve/ })
    expect(image.hasAttribute('disabled')).toBe(true)
    expect(within(group).getByRole('radio', { name: /Transferir o código pelo Opex/ }).getAttribute('aria-checked')).toBe('true')
    // O PC fica desligado com o motivo.
    const pc = within(screen.getByRole('radiogroup', { name: 'Build em' })).getByRole('radio', { name: /OPE-243/ })
    expect(pc.hasAttribute('disabled')).toBe(true)
    fireEvent.click(within(group).getByRole('radio', { name: /Clonar no servidor/ }))
    await act(async () => fireEvent.click(saveButton()))
    await waitFor(() => expect(mocks.save).toHaveBeenCalled())
    expect(savedInput()).toMatchObject({ serverId: 'a'.repeat(24), codeDelivery: 'clone', buildOn: 'server', runOn: 'server' })
  })

  it('implantado com o servidor trocado: avisa que o próximo deploy move e pergunta sobre a origem', async () => {
    open(env({ deployedOn: { buildOn: 'server', runOn: 'server', serverId: null } }))
    await pickServer('Produção')
    expect((await section().findByText(/O próximo deploy sobe em Produção e derruba em Servidor do Opex/)).textContent).toContain('volumes e a pasta')
  })

  it('servidor sem prontidão: o motivo com "Resolver em <nome>", que abre o servidor no diálogo', async () => {
    mocks.servers = { data: [SERVER_OPEX, serverDto({ id: 'a'.repeat(24), kind: 'custom', isDefault: false, name: 'Produção', readiness: 'untrusted', reason: 'Confie na identidade do servidor' })], isLoading: false }
    open(env({ serverId: 'a'.repeat(24) }))
    fireEvent.click(section().getByRole('button', { name: 'Resolver em Produção' }))
    expect(await screen.findByRole('heading', { name: 'Editar Produção' })).toBeTruthy()
  })

  it('Novo servidor sem sair do editor: cria, fecha o diálogo e escolhe o criado, sem perder o que foi digitado', async () => {
    const created = serverDto({ id: 'c'.repeat(24), kind: 'custom', isDefault: false, name: 'Homologação' })
    mocks.saveServer.mockImplementation((_values: unknown, options: { onSuccess: (saved: unknown) => void }) => {
      mocks.servers = { data: [SERVER_OPEX, SERVER_PROD, created], isLoading: false }
      options.onSuccess(created)
    })
    open(null)
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Loja Nova' } })
    fireEvent.click(document.getElementById('environment-server')!)
    fireEvent.click(await screen.findByRole('button', { name: /Novo servidor/ }, SLOW))
    const dialog = within(await screen.findByRole('dialog', undefined, SLOW))
    await act(async () => fireEvent.change(document.getElementById('server-name')!, { target: { value: 'Homologação' } }))
    await act(async () => fireEvent.change(document.getElementById('server-host')!, { target: { value: 'homolog.example' } }))
    await act(async () => fireEvent.change(document.getElementById('server-username')!, { target: { value: 'deploy' } }))
    await act(async () => fireEvent.change(document.getElementById('server-private-key')!, { target: { value: ED25519_PRIVATE } }))
    // A chave só entra no formulário depois da impressão digital (WebCrypto, fora dos microtasks do act): sob a carga
    // do CI o clique chegava antes e o envio era recusado sem chave. Espera o cartão da chave carregada.
    await dialog.findByText('SHA256:abc', undefined, SLOW)
    await act(async () => fireEvent.click(dialog.getByRole('button', { name: 'Criar servidor' })))
    await waitFor(() => expect(mocks.saveServer).toHaveBeenCalled(), SLOW)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), SLOW)
    expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Loja Nova')
    expect(section().getByTestId('server-summary').textContent).toContain('Homologação')
  }, 30_000)
})
