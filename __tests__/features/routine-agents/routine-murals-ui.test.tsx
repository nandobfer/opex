/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Murais na página do agente rotineiro (OPE-255): uma aba por mural depois de Segredos (na ordem, ao vivo), os estados
 * da aba (skeleton, não encontrado, erro, vazio) e a ponte com o iframe isolado (sandbox, dados entregues no `ready`,
 * gravação otimista do dono com reversão e toast na falha, relato de erro só na tela do mural).
 */

const mocks = vi.hoisted(() => ({
  murals: [] as unknown[],
  detail: null as unknown,
  detailState: { isLoading: false, isError: false, error: null as unknown },
  data: undefined as unknown,
  postOps: vi.fn(),
  fetchData: vi.fn(),
  postError: vi.fn(async () => undefined),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  refetch: vi.fn(),
}))

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('sonner', () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess, info: vi.fn(), warning: vi.fn() } }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, replace: mocks.replace }), useSearchParams: () => new URLSearchParams(window.location.search), usePathname: () => window.location.pathname }))
vi.mock('@/hooks/useInstanceInfo', () => ({ useInstanceInfo: () => ({ data: undefined }) }))
vi.mock('@/features/routine-agents/hooks/useRoutineRealtime', () => ({ useRoutineRealtime: () => {} }))
vi.mock('@/features/routine-agents/components/chat/RoutineChatColumn', () => ({ useRoutineChatCollapsed: () => ({ collapsed: false, setCollapsed: () => {} }), RoutineChatColumn: () => <aside /> }))
vi.mock('@/features/routine-agents/components/page/RoutineOverviewTab', () => ({ RoutineOverviewTab: () => <div>visão geral</div> }))
vi.mock('@/features/routine-agents/components/page/secrets/RoutineSecretsTab', () => ({ RoutineSecretsTab: () => <div>segredos</div> }))
vi.mock('@/features/routine-agents/components/editor/RoutineAgentEditor', () => ({ RoutineAgentEditor: () => null }))
vi.mock('@/features/routine-agents/hooks/useRoutineRuns', () => ({ useTriggerRoutineRun: () => ({ mutate: vi.fn(), isPending: false }), useRoutineRuns: () => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() }), useCancelRoutineRun: () => ({ mutate: vi.fn(), isPending: false }) }))
vi.mock('@/features/routine-agents/hooks/useRoutineAgents', () => ({
  useRoutineAgent: () => ({ data: agentDto(), isLoading: false, isError: false, refetch: vi.fn() }),
  useRoutineAgentStatus: () => ({ mutate: vi.fn(), isPending: false }),
  useRoutineClonePreview: () => ({ data: undefined, isLoading: true, isError: false, refetch: vi.fn() }),
  useCloneRoutineAgent: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('@/features/routine-agents/hooks/useRoutineMurals', () => ({
  useRoutineMurals: () => ({ data: mocks.murals, isLoading: false, isError: false }),
  useRoutineMural: () => ({ data: mocks.detail, ...mocks.detailState, refetch: mocks.refetch }),
  useRoutineMuralData: () => ({ data: mocks.data, isLoading: false, isError: false, error: null, refetch: mocks.refetch }),
  fetchMuralData: mocks.fetchData,
  postMuralOps: mocks.postOps,
  postMuralError: mocks.postError,
  isNotFound: (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status === 404,
}))

import { RoutineAgentPage } from '@/features/routine-agents/components/page/RoutineAgentPage'
import { RoutineMuralTab } from '@/features/routine-agents/components/murals/RoutineMuralTab'
import { MuralFrame } from '@/features/routine-agents/components/murals/MuralFrame'
import { routineKeys } from '@/features/routine-agents/hooks/keys'
import { EMPTY_ROUTINE_LIMITS } from '@/features/routine-agents/schemas'
import type { MuralDetailDto, MuralSummaryDto } from '@/features/routine-agents/murals/types'
import type { RoutineAgentDto } from '@/features/routine-agents/types'

const AGENT = 'a'.repeat(24)
const M1 = '1'.repeat(24)
const M2 = '2'.repeat(24)

function agentDto(): RoutineAgentDto {
  return {
    id: AGENT, name: 'Candidatador', title: 'Agente Candidatador', generated: { name: false, objective: false }, slug: 'candidatador', objective: 'Candidatar', instructions: '', engine: 'opex',
    opex: { provider: 'anthropic', model: 'claude', variant: null, enabledTools: [], enabledMcpServers: [] }, opencode: { model: 'a/b', variant: null, agent: null, enabledMcps: [] },
    confirmIrreversible: false, limits: EMPTY_ROUTINE_LIMITS, triggers: [], schedule: [], status: 'active',
    provisioning: { status: 'ok', error: null, at: null, channels: [], extras: [], blocked: [], warnings: [], steps: { agent: true, token: true, channels: true, extras: true, workdir: true } },
    webhookEnabled: false, workdir: null, engramindAgent: 'opex/rotineiro-candidatador', channel: 'c', lastRun: null, nextFireAt: null, activeRuns: 0, clonedFrom: null, missingSecrets: [],
    createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
  } as RoutineAgentDto
}

const summary = (id: string, name: string, extra: Partial<MuralSummaryDto> = {}): MuralSummaryDto => ({
  id, name, description: `Descrição de ${name}`, order: 0, revision: 2, layoutRevision: 1, layoutEmpty: false, dataBytes: 10, layoutSizes: { html: 10, css: 0, js: 10 },
  createdBy: { kind: 'agent', agentId: AGENT, agentName: 'Agente Candidatador', runId: 'r1', sessionId: null },
  lastChange: { part: 'data', by: { kind: 'agent', agentId: AGENT, agentName: 'Agente Candidatador', runId: 'r1', sessionId: null }, at: new Date().toISOString() },
  createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...extra,
})
const detail = (extra: Partial<MuralDetailDto> = {}): MuralDetailDto => ({ ...summary(M1, 'Candidaturas'), layout: { html: '<div id="app"></div>', css: '', js: 'opex.onChange(() => {})' }, css: '.bg-card{}', cssWarning: null, ...extra })

let client: QueryClient
const wrap = (node: ReactNode) => <QueryClientProvider client={client}>{node}</QueryClientProvider>

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  window.history.replaceState(null, '', `/agentes-rotineiros/${AGENT}`)
  mocks.murals = []
  mocks.detail = detail()
  mocks.detailState = { isLoading: false, isError: false, error: null }
  mocks.data = { data: { colunas: [] }, revision: 2 }
  vi.clearAllMocks()
})
afterEach(() => cleanup())

describe('abas dos murais na página do agente', () => {
  it('uma aba por mural depois de Segredos, na ordem, com o nome cortado e o inteiro na dica', () => {
    mocks.murals = [summary(M1, 'Candidaturas'), summary(M2, 'Quadro das candidaturas enviadas pelos Candidatadores', { order: 1 })]
    render(wrap(<RoutineAgentPage id={AGENT} />))
    const labels = screen.getAllByRole('radio').map((tab) => tab.textContent)
    expect(labels.slice(0, 5)).toEqual(['Visão geral', 'Execuções', 'Entradas', 'Memórias', 'Segredos'])
    expect(labels[5]).toBe('Candidaturas')
    expect(labels[6]!.endsWith('…')).toBe(true)
    expect(screen.getAllByRole('radio')[6]!.getAttribute('title')).toBe('Quadro das candidaturas enviadas pelos Candidatadores')
  })

  it('um mural criado com a página aberta vira aba ao vivo, com toast para abrir', () => {
    mocks.murals = [summary(M1, 'Candidaturas')]
    const view = render(wrap(<RoutineAgentPage id={AGENT} />))
    expect(screen.queryByRole('radio', { name: 'Resumo' })).toBeNull()
    mocks.murals = [summary(M1, 'Candidaturas'), summary(M2, 'Resumo', { order: 1 })]
    view.rerender(wrap(<RoutineAgentPage id={AGENT} />))
    expect(screen.getAllByRole('radio').map((tab) => tab.textContent)).toContain('Resumo')
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Agente Candidatador criou o mural "Resumo"', expect.objectContaining({ action: expect.objectContaining({ label: 'Abrir' }) }))
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)
  })

  it('?aba=mural-<id> abre a aba do mural', () => {
    mocks.murals = [summary(M1, 'Candidaturas')]
    window.history.replaceState(null, '', `/agentes-rotineiros/${AGENT}?aba=mural-${M1}`)
    render(wrap(<RoutineAgentPage id={AGENT} />))
    expect(screen.getByTestId('mural-card').getAttribute('data-mural')).toBe(M1)
  })
})

describe('estados da aba do mural', () => {
  const tab = () => render(wrap(<RoutineMuralTab agentId={AGENT} muralId={M1} chatDisabledReason={null} runDisabledReason={null} onOpenChat={mocks.push} onGoOverview={mocks.replace} />))

  it('carregando: skeleton com o cabeçalho e o corpo do card', () => {
    mocks.detailState = { isLoading: true, isError: false, error: null }
    tab()
    const skeleton = screen.getByTestId('mural-skeleton')
    expect(skeleton.getAttribute('aria-busy')).toBe('true')
    expect(skeleton.querySelectorAll('[data-slot="skeleton"], .animate-pulse').length).toBeGreaterThan(2)
  })

  it('não encontrado: vazio com "Ver a Visão geral"', () => {
    mocks.detailState = { isLoading: false, isError: true, error: { response: { status: 404 } } }
    mocks.detail = undefined
    tab()
    expect(screen.getByText('Mural não encontrado')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ver a Visão geral' }))
    expect(mocks.replace).toHaveBeenCalled()
  })

  it('erro: Tentar novamente refaz as consultas', () => {
    mocks.detailState = { isLoading: false, isError: true, error: { message: 'falhou' } }
    mocks.detail = undefined
    tab()
    fireEvent.click(screen.getByRole('button', { name: /Tentar novamente/ }))
    expect(mocks.refetch).toHaveBeenCalled()
  })

  it('layout vazio: ícone, texto e a ação de conversar com o agente', () => {
    mocks.detail = detail({ layoutEmpty: true, layout: { html: '', css: '', js: '' } })
    tab()
    expect(screen.getByText('O agente ainda não escreveu o layout deste mural')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Conversar com o agente' }))
    expect(mocks.push).toHaveBeenCalled()
    expect(screen.queryByTestId('mural-frame')).toBeNull()
  })

  it('com layout: cabeçalho com o autor e o iframe isolado (sem allow-same-origin)', () => {
    tab()
    expect(screen.getByTestId('mural-header').textContent).toContain('Atualizado por Agente Candidatador')
    const frame = screen.getByTestId('mural-frame')
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-popups allow-popups-to-escape-sandbox')
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(frame.getAttribute('srcdoc')).toContain('Content-Security-Policy')
  })
})

describe('ponte com o iframe', () => {
  const initial = { data: { colunas: [{ id: 'enviada', cards: [{ id: 'c1' }] }, { id: 'entrevista', cards: [] }] }, revision: 2 }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

  /** Monta o mural e simula o documento do iframe: `ready` pela janela, depois tudo pela porta recebida no `connect`. */
  const mount = () => {
    client.setQueryData(routineKeys.muralData(AGENT, M1), initial)
    const view = render(wrap(<MuralFrame agentId={AGENT} detail={detail()} data={client.getQueryData(routineKeys.muralData(AGENT, M1))} />))
    const frame = screen.getByTestId('mural-frame') as HTMLIFrameElement
    const token = /var TOKEN = "([^"]+)"/.exec(frame.getAttribute('srcdoc') ?? '')![1]!
    const target = frame.contentWindow!
    const viaWindow: Record<string, unknown>[] = []
    const viaPort: Record<string, unknown>[] = []
    let port: MessagePort | null = null
    vi.spyOn(target, 'postMessage').mockImplementation(((message: Record<string, unknown>, _origin: string, transfer?: MessagePort[]) => {
      viaWindow.push(message)
      if (message.type === 'connect' && transfer?.[0]) {
        port = transfer[0]
        port.onmessage = (event) => void viaPort.push(event.data as Record<string, unknown>)
      }
    }) as never)
    const fromWindow = (data: Record<string, unknown>, source: unknown = target) =>
      act(() => {
        window.dispatchEvent(new MessageEvent('message', { data: { token, ...data }, origin: 'null', source: source as MessageEventSource }))
      })
    const fromFrame = async (data: Record<string, unknown>) => {
      port!.postMessage({ token, ...data })
      await act(tick)
    }
    const ready = async () => {
      fromWindow({ type: 'ready' })
      await act(tick)
    }
    return { view, frame, token, viaWindow, viaPort, fromWindow, fromFrame, ready }
  }

  it('no ready entrega a porta (connect) e, por ela, os dados; nada de dados pela janela; outra janela é ignorada', async () => {
    const { viaWindow, viaPort, fromWindow, ready, token } = mount()
    fromWindow({ type: 'ready' }, window)
    expect(viaWindow).toEqual([])
    await ready()
    expect(viaWindow).toEqual([{ type: 'connect', token }])
    expect(viaPort[0]).toMatchObject({ type: 'data', token, revision: 2, source: 'init', data: initial.data })
  })

  it('interativo: aplica na hora (otimista) e, se a gravação falhar, reverte com os dados relidos e toast', async () => {
    const { viaPort, fromFrame, ready } = mount()
    await ready()
    mocks.postOps.mockRejectedValueOnce({ response: { data: { error: { message: 'O mural mudou' } } } })
    mocks.fetchData.mockResolvedValueOnce({ data: { colunas: [{ id: 'enviada', cards: [{ id: 'c1' }] }] }, revision: 5 })
    await fromFrame({ type: 'update', requestId: '1', ops: [{ op: 'move', from: '/colunas/[id=enviada]/cards/[id=c1]', path: '/colunas/[id=entrevista]/cards/-' }] })
    expect(viaPort[1]).toMatchObject({ type: 'data', source: 'owner', data: { colunas: [{ id: 'enviada', cards: [] }, { id: 'entrevista', cards: [{ id: 'c1' }] }] } })
    await waitFor(() => expect(viaPort.some((message) => message.source === 'rollback')).toBe(true))
    expect(viaPort.find((message) => message.source === 'rollback')).toMatchObject({ revision: 5 })
    expect(viaPort.find((message) => message.type === 'result')).toMatchObject({ requestId: '1', result: { ok: false } })
    expect(client.getQueryData(routineKeys.muralData(AGENT, M1))).toMatchObject({ revision: 5 })
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('Não foi possível salvar a alteração no mural'))
  })

  it('falha da gravação E da releitura: o iframe e o cache voltam ao último estado confirmado', async () => {
    const { viaPort, fromFrame, ready } = mount()
    await ready()
    mocks.postOps.mockRejectedValueOnce(new Error('rede'))
    mocks.fetchData.mockRejectedValueOnce(new Error('rede'))
    await fromFrame({ type: 'update', requestId: '1', ops: [{ op: 'replace', path: '/colunas', value: [] }] })
    await waitFor(() => expect(viaPort.some((message) => message.source === 'rollback')).toBe(true))
    expect(viaPort.find((message) => message.source === 'rollback')).toMatchObject({ data: initial.data, revision: 2 })
    expect(client.getQueryData(routineKeys.muralData(AGENT, M1))).toEqual(initial)
  })

  it('gravações do dono saem uma de cada vez, na ordem; o iframe termina com os dados e a revisão do servidor', async () => {
    const { viaPort, fromFrame, ready } = mount()
    await ready()
    let finishA!: (value: unknown) => void
    mocks.postOps.mockImplementationOnce(() => new Promise((resolve) => (finishA = resolve)))
    mocks.postOps.mockResolvedValueOnce({ data: { campo: 'B' }, revision: 4 })
    await fromFrame({ type: 'update', requestId: 'A', ops: [{ op: 'replace', path: '', value: { campo: 'A' } }] })
    await fromFrame({ type: 'update', requestId: 'B', ops: [{ op: 'replace', path: '', value: { campo: 'B' } }] })
    // B ainda não foi enviado: espera A responder.
    expect(mocks.postOps).toHaveBeenCalledTimes(1)
    expect(viaPort.at(-1)).toMatchObject({ source: 'owner', data: { campo: 'B' }, revision: 2 })
    await act(async () => {
      finishA({ data: { campo: 'A' }, revision: 3 })
      await tick()
    })
    await waitFor(() => expect(viaPort.filter((message) => message.type === 'result')).toHaveLength(2))
    expect(mocks.postOps.mock.calls.map((call) => call[2])).toEqual([[{ op: 'replace', path: '', value: { campo: 'A' } }], [{ op: 'replace', path: '', value: { campo: 'B' } }]])
    expect(viaPort.filter((message) => message.type === 'result').map((message) => message.requestId)).toEqual(['A', 'B'])
    // A última vista enviada é a confirmada (B, revisão 4): a revisão do SDK avança mesmo com os dados iguais aos otimistas.
    expect(viaPort.filter((message) => message.type === 'data').at(-1)).toMatchObject({ data: { campo: 'B' }, revision: 4 })
    expect(client.getQueryData(routineKeys.muralData(AGENT, M1))).toEqual({ data: { campo: 'B' }, revision: 4 })
  })

  it('operações fora do contrato são respondidas com erro pelo requestId (a Promise do SDK não fica pendurada)', async () => {
    const { viaPort, fromFrame, ready } = mount()
    await ready()
    await fromFrame({ type: 'update', requestId: '9', ops: [] })
    await waitFor(() => expect(viaPort.find((message) => message.type === 'result')).toMatchObject({ requestId: '9', result: { ok: false, error: expect.stringContaining('Operações inválidas') } }))
    await fromFrame({ type: 'update', requestId: '10', ops: [{ op: 'remove', path: '/naoexiste' }] })
    await waitFor(() => expect(viaPort.find((message) => message.requestId === '10')).toMatchObject({ result: { ok: false } }))
    expect(mocks.postOps).not.toHaveBeenCalled()
  })

  it('o iframe navega com uma gravação pendente: a resposta não é entregue ao documento que tomou o lugar do mural', async () => {
    const { viaPort, viaWindow, fromFrame, ready, frame } = mount()
    await ready()
    let finish!: (value: unknown) => void
    mocks.postOps.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    await fromFrame({ type: 'update', requestId: 'p', ops: [{ op: 'replace', path: '/colunas', value: [] }] })
    const before = viaPort.length
    const windowBefore = viaWindow.length
    // Primeiro load (o srcdoc) e um segundo: o mural saiu da própria página.
    fireEvent.load(frame)
    fireEvent.load(frame)
    await act(async () => {
      finish({ data: { colunas: [] }, revision: 3 })
      await tick()
    })
    expect(viaPort.length).toBe(before)
    expect(viaWindow.length).toBe(windowBefore)
  })

  it('erro do layout: aviso na aba e relato só com a tela e a aba deste mural', async () => {
    window.history.replaceState(null, '', `/agentes-rotineiros/${AGENT}?aba=mural-${M1}`)
    const { fromFrame, view, ready } = mount()
    await ready()
    await fromFrame({ type: 'error', kind: 'error', message: 'x is not defined', line: 3, column: 2 })
    expect(screen.getByTestId('mural-error-notice').textContent).toContain('x is not defined')
    expect(mocks.postError).toHaveBeenCalledTimes(1)
    expect(mocks.postError).toHaveBeenCalledWith(AGENT, M1, expect.objectContaining({ message: 'x is not defined', line: 3, layoutRevision: 1 }))
    // Fora da tela do mural (rota trocada, componente ainda montado): nenhum relato.
    window.history.replaceState(null, '', '/tarefas')
    view.rerender(wrap(<MuralFrame agentId={AGENT} detail={detail()} data={undefined} />))
    await fromFrame({ type: 'error', kind: 'error', message: 'outro erro', line: 1, column: 1 })
    expect(mocks.postError).toHaveBeenCalledTimes(1)
    // Mesma página, mas a aba já é outra (o mural ainda montado na saída animada): nenhum relato.
    window.history.replaceState(null, '', `/agentes-rotineiros/${AGENT}?aba=execucoes`)
    await fromFrame({ type: 'error', kind: 'error', message: 'na transição', line: 1, column: 1 })
    expect(mocks.postError).toHaveBeenCalledTimes(1)
    // De volta à tela do mural, o relato legítimo volta a sair.
    window.history.replaceState(null, '', `/agentes-rotineiros/${AGENT}?aba=mural-${M1}`)
    await fromFrame({ type: 'error', kind: 'error', message: 'terceiro erro', line: 1, column: 1 })
    expect(mocks.postError).toHaveBeenCalledTimes(2)
  })

  it('resize ajusta a altura do iframe ao conteúdo', async () => {
    const { fromFrame, ready } = mount()
    await ready()
    await fromFrame({ type: 'resize', height: 2400 })
    expect((screen.getByTestId('mural-frame') as HTMLIFrameElement).style.height).toBe('2400px')
  })
})

describe('cabeçalho ao vivo', () => {
  it('renomear ou gravar dados atualiza o cabeçalho e o título pela lista, sem recarregar o iframe', () => {
    mocks.murals = [summary(M1, 'Candidaturas')]
    const props = { agentId: AGENT, muralId: M1, chatDisabledReason: null, runDisabledReason: null, onOpenChat: vi.fn(), onGoOverview: vi.fn() }
    const view = render(wrap(<RoutineMuralTab {...props} />))
    const srcdoc = screen.getByTestId('mural-frame').getAttribute('srcdoc')
    mocks.murals = [summary(M1, 'Quadro novo', { lastChange: { part: 'data', by: { kind: 'owner' }, at: new Date().toISOString() } })]
    view.rerender(wrap(<RoutineMuralTab {...props} />))
    expect(screen.getByTestId('mural-header').textContent).toContain('Quadro novo')
    expect(screen.getByTestId('mural-header').textContent).toContain('Atualizado por você')
    expect(screen.getByTestId('mural-frame').getAttribute('title')).toBe('Mural Quadro novo')
    expect(screen.getByTestId('mural-frame').getAttribute('srcdoc')).toBe(srcdoc)
  })
})
