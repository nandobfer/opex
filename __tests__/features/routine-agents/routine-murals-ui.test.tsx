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
import { MURAL_MAX_PENDING_UPDATES } from '@/features/routine-agents/murals/limits'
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

  it('OPE-256: mural compartilhado com o agente vira aba com o toast "agora aparece neste agente"', () => {
    mocks.murals = [summary(M1, 'Candidaturas')]
    const view = render(wrap(<RoutineAgentPage id={AGENT} />))
    mocks.murals = [summary(M1, 'Candidaturas'), summary(M2, 'Kanban', { order: 1, createdBy: { kind: 'agent', agentId: 'b'.repeat(24), agentName: 'Agente Outro', runId: null, sessionId: null } })]
    view.rerender(wrap(<RoutineAgentPage id={AGENT} />))
    expect(mocks.toastSuccess).toHaveBeenCalledWith('O mural "Kanban" agora aparece neste agente', expect.objectContaining({ action: expect.objectContaining({ label: 'Abrir' }) }))
  })

  it('OPE-256: o mural aberto sumiu (excluído ou sem acesso) → volta para a Visão geral com o aviso', async () => {
    mocks.murals = [summary(M1, 'Candidaturas')]
    window.history.replaceState(null, '', `/agentes-rotineiros/${AGENT}?aba=mural-${M1}`)
    const view = render(wrap(<RoutineAgentPage id={AGENT} />))
    expect(screen.getByTestId('mural-card')).toBeTruthy()
    mocks.murals = []
    view.rerender(wrap(<RoutineAgentPage id={AGENT} />))
    const { toast } = await import('sonner')
    expect(toast.info).toHaveBeenCalledWith('O mural "Candidaturas" não está mais neste agente', expect.anything())
    await waitFor(() => expect(screen.queryByTestId('mural-card')).toBeNull())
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

  /**
   * Monta o mural e simula o documento do iframe: ele cria o canal, avisa `ready` pela janela com uma ponta e fala por
   * ela (`docPort`). A página nunca envia nada pela janela (`viaWindow` fica vazio).
   */
  const mount = (node?: ReactNode) => {
    client.setQueryData(routineKeys.muralData(AGENT, M1), initial)
    const view = render(wrap(node ?? <MuralFrame agentId={AGENT} detail={detail()} data={client.getQueryData(routineKeys.muralData(AGENT, M1))} />))
    const frame = screen.getByTestId('mural-frame') as HTMLIFrameElement
    // O iframe atual (a troca de layout pode montar outro elemento, com crossfade).
    const current = () => screen.getAllByTestId('mural-frame').at(-1) as HTMLIFrameElement
    const tokenOf = () => /var TOKEN = "([^"]+)"/.exec(current().getAttribute('srcdoc') ?? '')![1]!
    const viaWindow: unknown[] = []
    const spied = new Set<Window>()
    const spy = () => {
      const target = current().contentWindow!
      if (!spied.has(target)) {
        spied.add(target)
        vi.spyOn(target, 'postMessage').mockImplementation(((message: unknown) => void viaWindow.push(message)) as never)
      }
      return target
    }
    spy()
    /** Um documento conectado: a ponta dele e o que recebeu por ela. */
    const connect = async (token = tokenOf(), source: unknown = spy()) => {
      const channel = new MessageChannel()
      const received: Record<string, unknown>[] = []
      channel.port1.onmessage = (event) => void received.push(event.data as Record<string, unknown>)
      act(() => {
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'ready', token }, origin: 'null', source: source as MessageEventSource, ports: [channel.port2] }))
      })
      await act(tick)
      const send = async (data: Record<string, unknown>) => {
        channel.port1.postMessage({ token, ...data })
        await act(tick)
      }
      return { received, send, port: channel.port1 }
    }
    return { view, frame, tokenOf, viaWindow, connect }
  }

  /** Atalho do caso comum: mural montado e conectado. */
  const mountReady = async () => {
    const mounted = mount()
    const doc = await mounted.connect()
    return { ...mounted, viaPort: doc.received, fromFrame: doc.send, port: doc.port, token: mounted.tokenOf() }
  }

  it('o ready traz a porta do próprio documento; os dados vão só por ela; outra janela ou token errado não conectam', async () => {
    const { viaWindow, connect, tokenOf } = mount()
    const stranger = await connect(tokenOf(), window)
    const wrongToken = await connect('outro')
    expect(stranger.received).toEqual([])
    expect(wrongToken.received).toEqual([])
    const doc = await connect()
    expect(doc.received[0]).toMatchObject({ type: 'data', token: tokenOf(), revision: 2, source: 'init', data: initial.data })
    expect(viaWindow).toEqual([])
  })

  it('o iframe troca de documento antes de a página processar o ready: o documento novo não recebe nada', async () => {
    const { viaWindow, connect } = mount()
    // O `ready` do documento original chega com a porta DELE; o substituto não tem a outra ponta nem nada pela janela.
    const original = await connect()
    expect(viaWindow).toEqual([])
    original.port.close()
    expect(original.received[0]).toMatchObject({ source: 'init' })
  })

  it('interativo: aplica na hora (otimista) e, se a gravação falhar, reverte com os dados relidos e toast', async () => {
    const { viaPort, fromFrame } = await mountReady()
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
    const { viaPort, fromFrame } = await mountReady()
    mocks.postOps.mockRejectedValueOnce(new Error('rede'))
    mocks.fetchData.mockRejectedValueOnce(new Error('rede'))
    await fromFrame({ type: 'update', requestId: '1', ops: [{ op: 'replace', path: '/colunas', value: [] }] })
    await waitFor(() => expect(viaPort.some((message) => message.source === 'rollback')).toBe(true))
    expect(viaPort.find((message) => message.source === 'rollback')).toMatchObject({ data: initial.data, revision: 2 })
    expect(client.getQueryData(routineKeys.muralData(AGENT, M1))).toEqual(initial)
  })

  it('gravações do dono saem uma de cada vez, na ordem; o iframe termina com os dados e a revisão do servidor', async () => {
    const { viaPort, fromFrame } = await mountReady()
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
    const { viaPort, fromFrame } = await mountReady()
    await fromFrame({ type: 'update', requestId: '9', ops: [] })
    await waitFor(() => expect(viaPort.find((message) => message.type === 'result')).toMatchObject({ requestId: '9', result: { ok: false, error: expect.stringContaining('Operações inválidas') } }))
    await fromFrame({ type: 'update', requestId: '10', ops: [{ op: 'remove', path: '/naoexiste' }] })
    await waitFor(() => expect(viaPort.find((message) => message.requestId === '10')).toMatchObject({ result: { ok: false } }))
    expect(mocks.postOps).not.toHaveBeenCalled()
  })

  it('rajada de atualizações com o primeiro POST pendente: a fila tem teto e as excedentes são recusadas na hora', async () => {
    const { viaPort, port, token } = await mountReady()
    mocks.postOps.mockImplementation(() => new Promise(() => undefined))
    const total = MURAL_MAX_PENDING_UPDATES + 30
    for (let index = 0; index < total; index++) port.postMessage({ token, type: 'update', requestId: `r${index}`, ops: [{ op: 'add', path: `/k${index}`, value: index }] })
    await act(tick)
    const refused = viaPort.filter((message) => message.type === 'result')
    expect(refused).toHaveLength(total - MURAL_MAX_PENDING_UPDATES)
    expect(refused.every((message) => (message.result as { ok: boolean; error: string }).ok === false && (message.result as { error: string }).error.includes('Muitas alterações'))).toBe(true)
    expect(refused[0]).toMatchObject({ requestId: `r${MURAL_MAX_PENDING_UPDATES}` })
    // Só o primeiro POST saiu (os outros esperam na fila, na ordem).
    expect(mocks.postOps).toHaveBeenCalledTimes(1)
    mocks.postOps.mockReset()
  })

  it('o iframe navega com uma gravação pendente: a resposta não é entregue ao documento que tomou o lugar do mural', async () => {
    const { viaPort, viaWindow, fromFrame, frame } = await mountReady()
    let finish!: (value: unknown) => void
    mocks.postOps.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    await fromFrame({ type: 'update', requestId: 'p', ops: [{ op: 'replace', path: '/colunas', value: [] }] })
    const before = viaPort.length
    // Primeiro load (o srcdoc) e um segundo: o mural saiu da própria página.
    fireEvent.load(frame)
    fireEvent.load(frame)
    await act(async () => {
      finish({ data: { colunas: [] }, revision: 3 })
      await tick()
    })
    expect(viaPort.length).toBe(before)
    expect(viaWindow).toEqual([])
  })

  it('layout trocado com a gravação do dono pendente: o iframe novo recebe os dados e a revisão confirmados quando ela termina', async () => {
    const props = { agentId: AGENT, data: initial }
    const mounted = mount(<MuralFrame {...props} detail={detail()} />)
    const first = await mounted.connect()
    let finish!: (value: unknown) => void
    mocks.postOps.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    await first.send({ type: 'update', requestId: 'p', ops: [{ op: 'move', from: '/colunas/[id=enviada]/cards/[id=c1]', path: '/colunas/[id=entrevista]/cards/-' }] })
    // O agente publica um layout novo: documento novo, token novo, conexão nova.
    mounted.view.rerender(wrap(<MuralFrame {...props} detail={detail({ layoutRevision: 2, layout: { html: '<main></main>', css: '', js: '' } })} />))
    const second = await mounted.connect()
    expect(second.received[0]).toMatchObject({ source: 'init', revision: 2, data: { colunas: [{ id: 'enviada', cards: [] }, { id: 'entrevista', cards: [{ id: 'c1' }] }] } })
    // O servidor reaplicou a operação sobre dados mais novos (outro card do agente) e respondeu com a revisão 4.
    const saved = { data: { colunas: [{ id: 'enviada', cards: [{ id: 'c9' }] }, { id: 'entrevista', cards: [{ id: 'c1' }] }] }, revision: 4 }
    await act(async () => {
      finish(saved)
      await tick()
    })
    expect(second.received.filter((message) => message.type === 'data').at(-1)).toMatchObject({ data: saved.data, revision: 4, token: mounted.tokenOf() })
    // A resposta do pedido vai só ao documento que pediu (que já saiu): o novo não recebe `result` alheio.
    expect(second.received.some((message) => message.type === 'result')).toBe(false)
    expect(client.getQueryData(routineKeys.muralData(AGENT, M1))).toEqual(saved)
  })

  it('erro do layout: aviso na aba e relato só com a tela e a aba deste mural', async () => {
    window.history.replaceState(null, '', `/agentes-rotineiros/${AGENT}?aba=mural-${M1}`)
    const { fromFrame, view } = await mountReady()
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
    const { fromFrame } = await mountReady()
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
