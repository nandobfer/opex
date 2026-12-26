import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Forks da conversa (servidor): abrir (cópia da sessão principal ou sessão nova com o contexto da
 * mesa), somente leitura, pausar/retomar a conversa, integrar (resumo, ajuste, destino), descartar e o
 * tratamento dos forks em aberto na conclusão e na exclusão da mesa. OpenCode sempre mockado.
 */

const mocks = vi.hoisted(() => ({
  client: {
    session: {
      fork: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      interrupt: vi.fn(),
      instructions: { entry: { put: vi.fn() } },
      form: { reply: vi.fn(), cancel: vi.fn() },
    },
    permission: { reply: vi.fn() },
  },
  runTurn: vi.fn(),
  publish: vi.fn(),
  publishAgentic: vi.fn(async () => undefined),
  loadCentral: vi.fn(),
  dropEvents: vi.fn(async () => undefined),
  deleteSession: vi.fn(async () => true),
  recordAudit: vi.fn(async () => undefined),
  active: new Set<string>(),
  getWorkbench: vi.fn(),
  revisePlan: vi.fn(async () => undefined),
  requestCorrection: vi.fn(async () => undefined),
  submitPrFeedback: vi.fn(async () => undefined),
  reopen: vi.fn(async () => undefined),
  rebuildPreview: vi.fn(async () => undefined),
  forkAgent: { value: 'plan' },
  forkFallbacks: { value: [] as { model: string; variant: string | null }[] },
  steer: vi.fn(async () => true),
  liveChat: { value: false },
  probe: vi.fn(),
}))

const memories = vi.hoisted(() => ({ sync: vi.fn<(...args: unknown[]) => Promise<{ applied: boolean; section: string }>>(async () => ({ applied: true, section: '' })) }))
// OPE-178: o contexto da mesa (cabeçalho/MCP `opex_mesa`) é coberto em workflow-workbench-context.test.ts; aqui o prompt fica como o da etapa.
const syncContext = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<{ header: string; fallback: string | null; mcp: boolean }>>(async () => ({ header: '', fallback: null, mcp: false })))
vi.mock('@/features/agentic/server/workbench-context', () => ({ syncWorkbenchContext: syncContext }))
vi.mock('@/features/agentic/server/developer-memories', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/features/agentic/server/developer-memories')>()), syncDeveloperMemories: memories.sync }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.recordAudit, AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR', CRIAR: 'CRIAR' } }))
vi.mock('@opencode/client', () => ({ isSessionNotFoundError: (value: unknown) => (value as { notFound?: boolean } | null)?.notFound === true }))
vi.mock('@/lib/logger', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  return { logger: log, loggerFor: () => log }
})
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client', () => ({ getOpencodeClient: vi.fn(async () => mocks.client) }))
vi.mock('@/features/agentic/server/reconnect', () => ({ probeReconnect: mocks.probe }))
vi.mock('@/lib/ai/opencode-run', () => ({ runAgentTurn: mocks.runTurn, steerAgentTurn: mocks.steer }))
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { AgenticWorkbench: memoryModel(), AgenticFork: memoryModel(), AgenticCentral: memoryModel(), AgenticEvent: memoryModel() }
})
vi.mock('@/features/agentic/server/centrals', () => ({ loadCentral: mocks.loadCentral, publishAgentic: mocks.publishAgentic, repoForProject: vi.fn(async () => ({ repo: 'org/app', repoUrl: 'https://github.com/org/app' })) }))
vi.mock('@/features/agentic/server/hub', () => ({
  prepareHub: vi.fn(async () => undefined),
  publishWorkbenchEvent: mocks.publish,
  isWorkbenchActive: (id: string) => mocks.active.has(id),
  tryMarkWorkbenchActive: (id: string) => !mocks.active.has(id) && Boolean(mocks.active.add(id)),
  clearWorkbenchActive: (id: string) => mocks.active.delete(id),
  abortWorkbenchRun: vi.fn((id: string) => mocks.active.delete(id)),
  dropWorkbenchEvents: mocks.dropEvents,
  flushWorkbenchEvents: vi.fn(async () => undefined),
}))
vi.mock('@/features/agentic/server/session-cleanup', () => ({ deleteWorkbenchSession: mocks.deleteSession }))
vi.mock('@/features/agentic/server/settings', () => ({ loadAgenticSettings: vi.fn(async () => ({ settings: { enabled: true, liveChat: mocks.liveChat.value, agents: { fork: { agent: mocks.forkAgent.value, model: null, variant: null, fallbacks: mocks.forkFallbacks.value } } } })), agenticAvailability: vi.fn(async () => ({ available: true, reason: null })) }))
vi.mock('@/features/agentic/server/workflow', () => ({ getWorkbench: mocks.getWorkbench, revisePlan: mocks.revisePlan, requestCorrection: mocks.requestCorrection, submitPrFeedback: mocks.submitPrFeedback, reopen: mocks.reopen, rebuildPreview: mocks.rebuildPreview }))

import { AgenticFork, AgenticWorkbench } from '@/lib/db/models/Agentic'
import { defaultCentralConfig } from '@/features/agentic/schemas'
import { FORK_CHILD_NOTES_INSTRUCTIONS_KEY, FORK_INSTRUCTIONS_KEY, FORK_NOTES_INSTRUCTIONS_KEY } from '@/features/agentic/constants'
import {
  applyForkIntegration,
  closeFork,
  deleteWorkbenchForks,
  deleteCentralForks,
  discardFork,
  getFork,
  exhaustForkRestart,
  handleWorkbenchDone,
  integrateFork,
  interruptFork,
  lockFork,
  markLostFork,
  openFork,
  recoverFork,
  resolveForksDonePrompt,
  resumeFork,
  reviseForkSummary,
  sendForkMessage,
  setForkMode,
} from '@/features/agentic/server/forks'

type Docs = { docs: Record<string, unknown>[]; create: (doc: Record<string, unknown>) => Promise<{ _id: string }> }
const workbenches = AgenticWorkbench as unknown as Docs
const forks = AgenticFork as unknown as Docs
const fork = (id: string) => forks.docs.find((doc) => String(doc._id) === id) as Record<string, unknown> | undefined
const bench = (id: string) => workbenches.docs.find((doc) => String(doc._id) === id) as Record<string, unknown>

describe('limpeza de forks ao excluir a central', () => {
  it('remove as sessões antes dos registros dos forks', async () => {
    const parent = await workbenches.create({ centralId: 'c1', pendingSessionDeletions: [] })
    await forks.create({ centralId: 'c1', workbenchId: String(parent._id), sessionId: 'fork-session', runState: 'idle', status: 'closed' })
    await deleteCentralForks('c1')
    expect(mocks.deleteSession).toHaveBeenCalledWith(String(parent._id), 'fork-session')
    expect(forks.docs).toHaveLength(0)
  })

  it('OpenCode indisponível preserva fork e referência da sessão para tentar novamente', async () => {
    const parent = await workbenches.create({ centralId: 'c1', pendingSessionDeletions: [] })
    await forks.create({ centralId: 'c1', workbenchId: String(parent._id), sessionId: 'fork-session', runState: 'idle', status: 'closed' })
    mocks.deleteSession.mockResolvedValueOnce(false)
    await expect(deleteCentralForks('c1')).rejects.toMatchObject({ code: 'FORK_SESSION_CLEANUP_PENDING' })
    expect(forks.docs).toHaveLength(1)
    expect(bench(String(parent._id)).pendingSessionDeletions).toContain('fork-session')
  })
})

const workbench = async (patch: Record<string, unknown> = {}) =>
  String(
    (
      await workbenches.create({
        centralId: 'c1',
        taskId: 't1',
        taskCode: 'OPE-1',
        taskTitle: 'Tarefa',
        stage: 'plan_review',
        runState: 'idle',
        sessionId: 'main-1',
        sessionDirectory: '/home/u/app/worktrees/ope-1',
        forkSeq: 0,
        forkNotes: [],
        forkNotesSynced: true,
        forksDonePrompt: null,
        pendingSessionDeletions: [],
        plans: [{ version: 1, text: 'Plano v1', feedback: null, createdAt: new Date() }],
        pr: null,
        ...patch,
      })
    )._id,
  )

/** Espera o turno em segundo plano terminar (a rota responde antes). */
const settle = async (forkId: string) => vi.waitFor(() => expect(mocks.active.has(forkId)).toBe(false))

const asDto = (id: string, patch: Record<string, unknown> = {}) => ({ id, stage: bench(id).stage, runState: bench(id).runState, sessionId: bench(id).sessionId, slotQueue: null, ...patch })

/** Abre um fork e o deixa pausado e com o resumo proposto (pronto para aplicar). */
async function integratingFork(id: string, summary = 'Usar o serviço X') {
  const opened = await openFork(id, 'Por que X?')
  await settle(opened.id)
  await closeFork(id, opened.id)
  mocks.runTurn.mockResolvedValueOnce({ outcome: 'succeeded', text: `## Resumo para integração\n${summary}`, message: null, costUsd: 0, durationMs: 1 })
  await integrateFork(id, opened.id)
  await settle(opened.id)
  return opened.id
}

beforeEach(() => {
  vi.clearAllMocks()
  workbenches.docs.length = 0
  forks.docs.length = 0
  mocks.active.clear()
  mocks.forkAgent.value = 'plan'
  mocks.forkFallbacks.value = []
  mocks.liveChat.value = false
  mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: defaultCentralConfig('/home/u/app') })
  mocks.client.session.fork.mockResolvedValue({ id: 'fork-sess-1', location: { directory: '/home/u/app/worktrees/ope-1' } })
  mocks.client.session.create.mockResolvedValue({ id: 'fresh-sess-1', location: { directory: '/home/u/app' } })
  mocks.client.session.update.mockResolvedValue(undefined)
  mocks.client.session.instructions.entry.put.mockResolvedValue(undefined)
  mocks.runTurn.mockResolvedValue({ outcome: 'succeeded', text: 'Resposta', message: null, costUsd: 0, durationMs: 1 })
  mocks.getWorkbench.mockImplementation(async (id: string) => asDto(id))
})

describe('chat durante a execução no fork', () => {
  /** Abre um fork cujo turno fica rodando até `finish()`. */
  async function runningFork() {
    let finish: () => void = () => {}
    mocks.runTurn.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve({ outcome: 'succeeded', text: 'ok', message: null, costUsd: 0, durationMs: 1 }))))
    const id = await workbench()
    const dto = await openFork(id, 'Investigue X')
    await vi.waitFor(() => expect(mocks.runTurn).toHaveBeenCalledTimes(1))
    return { id, forkId: dto.id, finish: () => finish() }
  }

  it('ligado: com o agente respondendo, a mensagem entra no turno atual (sem turno novo), aparece na saída e é auditada', async () => {
    mocks.liveChat.value = true
    const { id, forkId, finish } = await runningFork()
    const dto = await sendForkMessage(id, forkId, 'olhe também o módulo Y')
    expect(mocks.steer).toHaveBeenCalledWith(forkId, 'olhe também o módulo Y', [])
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect(mocks.publish).toHaveBeenCalledWith(forkId, { type: 'user', text: 'olhe também o módulo Y' })
    expect(mocks.recordAudit).toHaveBeenLastCalledWith(expect.objectContaining({ entidade: 'ForkDaMesa', depois: expect.objectContaining({ fork: 1, mensagemDuranteExecucao: 'olhe também o módulo Y' }) }))
    expect(dto.liveChat).toBe(true)
    finish()
    await settle(forkId)
  })

  it('desligado (padrão): recusa com o agente respondendo; a central pode ligar só nela', async () => {
    const { id, forkId, finish } = await runningFork()
    await expect(sendForkMessage(id, forkId, 'x')).rejects.toMatchObject({ status: 409, code: 'LIVE_CHAT_DISABLED' })
    expect(mocks.steer).not.toHaveBeenCalled()
    mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: { ...defaultCentralConfig('/home/u/app'), liveChat: 'on' } })
    await sendForkMessage(id, forkId, 'agora vai')
    expect(mocks.steer).toHaveBeenCalledWith(forkId, 'agora vai', [])
    finish()
    await settle(forkId)
  })

  it('turno terminando no instante do envio: 409 sem publicar a mensagem', async () => {
    mocks.liveChat.value = true
    mocks.steer.mockResolvedValueOnce(false)
    const { id, forkId, finish } = await runningFork()
    await expect(sendForkMessage(id, forkId, 'x')).rejects.toMatchObject({ status: 409, code: 'TURN_NOT_RUNNING' })
    expect(mocks.publish).not.toHaveBeenCalledWith(forkId, { type: 'user', text: 'x' })
    finish()
    await settle(forkId)
  })

  it('consolidando o resumo da integração: recusa mesmo com a opção ligada', async () => {
    mocks.liveChat.value = true
    const id = await workbench()
    const opened = await openFork(id, 'a')
    await settle(opened.id)
    await closeFork(id, opened.id)
    let finish: () => void = () => {}
    mocks.runTurn.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve({ outcome: 'succeeded', text: '## Resumo para integração\nX', message: null, costUsd: 0, durationMs: 1 }))))
    await integrateFork(id, opened.id)
    await expect(sendForkMessage(id, opened.id, 'x')).rejects.toMatchObject({ status: 409, code: 'FORK_INVALID_STATE' })
    expect(mocks.steer).not.toHaveBeenCalled()
    finish()
    await settle(opened.id)
  })
})

describe('modelos de fallback no fork', () => {
  it('modelo falhou: a mensagem segue com o fallback do papel Fork da conversa (agente do Mode) e avisa', async () => {
    mocks.forkFallbacks.value = [{ model: 'openai/gpt-5', variant: null }]
    mocks.runTurn
      .mockResolvedValueOnce({ outcome: 'failed', text: '', message: 'cota excedida', costUsd: 0, durationMs: 1, failure: 'model' })
      .mockResolvedValueOnce({ outcome: 'succeeded', text: 'Resposta', message: null, costUsd: 0, durationMs: 1 })
    const id = await workbench()
    const dto = await openFork(id, 'Por que X?')
    await settle(dto.id)

    expect(mocks.runTurn).toHaveBeenCalledTimes(2)
    const second = mocks.runTurn.mock.calls[1]![1] as { text: string; agent: unknown }
    expect(second.agent).toEqual({ agent: 'plan', model: 'openai/gpt-5', variant: null })
    // OPE-127: o turno do fork desiste da cota/limite do provedor para seguir com o fallback.
    expect((mocks.runTurn.mock.calls[0]![1] as { providerLimit?: unknown }).providerLimit).toEqual({ maxWaitMs: 60_000, maxAttempts: 3 })
    expect(second.text).toContain('A resposta anterior não terminou (cota excedida). Retome de onde parou')
    expect(mocks.publish).toHaveBeenCalledWith(dto.id, expect.objectContaining({ type: 'notice', level: 'warn', message: 'modelo padrão do agente falhou (cota excedida): continuando com openai/gpt-5 — fallback 1 de 1.' }))
    expect(forks.docs[0]!.runState).toBe('idle')
  })
})

describe('abrir fork', () => {
  it('copia a sessão principal, restringe a somente leitura e envia a primeira mensagem', async () => {
    const id = await workbench()
    const dto = await openFork(id, 'Por que o plano usa X?')
    expect(mocks.client.session.fork).toHaveBeenCalledWith({ sessionID: 'main-1' })
    expect(mocks.client.session.update).toHaveBeenCalledWith(expect.objectContaining({ sessionID: 'fork-sess-1', permissions: expect.arrayContaining([{ action: 'edit', resource: '*', effect: 'deny' }]) }))
    expect(dto).toMatchObject({ number: 1, status: 'active', origin: 'fork', forkedFromStage: 'plan_review' })
    expect(mocks.runTurn).toHaveBeenCalledWith(mocks.client, expect.objectContaining({ sessionId: 'fork-sess-1', text: 'Por que o plano usa X?', agent: expect.objectContaining({ agent: 'plan' }) }), expect.anything())
    await settle(dto.id)
    expect(fork(dto.id)).toMatchObject({ runState: 'idle', status: 'active' })
  })

  it('OPE-97: o turno do fork sincroniza as memórias da central na sessão do fork', async () => {
    const id = await workbench()
    const dto = await openFork(id, 'Por que o plano usa X?')
    await settle(dto.id)
    expect(memories.sync).toHaveBeenCalledWith(mocks.client, 'fork-sess-1', 'c1', expect.objectContaining({ directories: expect.any(Array), notify: expect.any(Function) }))
    expect(mocks.runTurn).toHaveBeenCalledWith(mocks.client, expect.objectContaining({ text: 'Por que o plano usa X?' }), expect.anything())
  })

  it('OPE-97: sessão do fork sem a instrução das memórias recebe-as à frente da mensagem', async () => {
    memories.sync.mockResolvedValueOnce({ applied: false, section: '## Memórias e instruções permanentes\n- Rode o lint.' })
    const id = await workbench()
    const dto = await openFork(id, 'Explique.')
    await settle(dto.id)
    expect(mocks.runTurn).toHaveBeenCalledWith(mocks.client, expect.objectContaining({ text: '## Memórias e instruções permanentes\n- Rode o lint.\n\n---\nExplique.' }), expect.anything())
  })

  it('numera os forks da mesa sem repetir', async () => {
    const id = await workbench()
    const first = await openFork(id, 'a')
    await settle(first.id)
    const second = await openFork(id, 'b')
    expect([first.number, second.number]).toEqual([1, 2])
  })

  it('funciona com o agente principal trabalhando (não depende da etapa)', async () => {
    const id = await workbench({ stage: 'implementing', runState: 'running' })
    const dto = await openFork(id, 'O que está sendo feito?')
    expect(dto.forkedFromStage).toBe('implementing')
    expect(mocks.client.session.fork).toHaveBeenCalled()
  })

  it('mesa concluída (sem sessão): sessão nova somente leitura com o contexto da mesa', async () => {
    const id = await workbench({ stage: 'done', sessionId: null, pr: { number: 7, url: 'https://github.com/org/app/pull/7', state: 'merged' } })
    const dto = await openFork(id, 'O que foi feito?')
    expect(mocks.client.session.fork).not.toHaveBeenCalled()
    expect(mocks.client.session.create).toHaveBeenCalledWith(expect.objectContaining({ permissions: expect.arrayContaining([{ action: 'bash', resource: '*', effect: 'deny' }]) }))
    expect(dto.origin).toBe('fresh')
    const text = mocks.runTurn.mock.calls[0]![1].text as string
    expect(text).toContain('Plano v1')
    expect(text).toContain('pull/7')
    expect(text).toContain('O que foi feito?')
  })

  it('OPE-178: fork sem a conversa principal recebe o plano APROVADO (não o último escrito)', async () => {
    const plans = [
      { version: 1, text: 'Plano v1', feedback: null, createdAt: new Date() },
      { version: 2, text: 'Plano v2 aprovado', feedback: 'ajuste', createdAt: new Date() },
      { version: 3, text: 'Rascunho v3', feedback: 'outro ajuste', createdAt: new Date() },
    ]
    const id = await workbench({ stage: 'implementing', sessionId: null, plans, approvedPlanVersion: 2 })
    await openFork(id, 'Leia o plano')
    await vi.waitFor(() => expect(mocks.runTurn).toHaveBeenCalled())
    const text = mocks.runTurn.mock.calls[0]![1].text as string
    expect(text).toContain('Plano da mesa: versão 2 (aprovada)')
    expect(text).toContain('Plano v2 aprovado')
    expect(text).not.toContain('Rascunho v3')
  })

  it('OPE-178: fork copiado (inclusive de sessão sem o plano no histórico) recebe o contexto da mesa no diretório do fork', async () => {
    syncContext.mockResolvedValueOnce({ header: '## Mesa do Opex\n- Plano que rege esta etapa: versão 1', fallback: null, mcp: true })
    const id = await workbench()
    const dto = await openFork(id, 'Consegue ler o plano?')
    await vi.waitFor(() => expect(mocks.runTurn).toHaveBeenCalled())
    expect(syncContext).toHaveBeenCalledWith(mocks.client, expect.objectContaining({ directories: ['/home/u/app/worktrees/ope-1'], fork: { number: 1 }, workbench: expect.objectContaining({ taskCode: 'OPE-1' }) }))
    const text = mocks.runTurn.mock.calls[0]![1].text as string
    expect(text.startsWith('Consegue ler o plano?')).toBe(true)
    expect(text).toContain('## Mesa do Opex')
    await settle(dto.id)
  })

  it('OPE-178: fork de fork também recebe o contexto da mesa', async () => {
    const id = await workbench()
    const parent = await openFork(id, 'primeiro')
    await settle(parent.id)
    syncContext.mockClear()
    const child = await openFork(id, 'filho', { parentForkId: parent.id })
    await settle(child.id)
    expect(syncContext).toHaveBeenCalledWith(mocks.client, expect.objectContaining({ fork: { number: 2 } }))
  })
})

describe('modo Plan/Build e trava de somente leitura', () => {
  const permissionsOf = (sessionID: string) => mocks.client.session.update.mock.calls.map((call) => call[0]).filter((arg) => arg.sessionID === sessionID && 'permissions' in arg).at(-1)?.permissions

  it('agente build no papel Fork: pode alterar arquivos e segue a validação da mesa', async () => {
    mocks.forkAgent.value = 'build'
    const id = await workbench()
    const dto = await openFork(id, 'Corrija o teste')
    expect(dto).toMatchObject({ mode: 'build', readOnly: false })
    expect(permissionsOf('fork-sess-1')).toContainEqual({action:'bash',resource:'*vitest*',effect:'deny'})
    expect(mocks.client.session.instructions.entry.put).toHaveBeenCalledWith(expect.objectContaining({ key: FORK_INSTRUCTIONS_KEY, value: expect.stringContaining('PODE alterar arquivos') }))
    expect(mocks.runTurn).toHaveBeenCalledWith(mocks.client, expect.objectContaining({ agent: expect.objectContaining({ agent: 'build' }) }), expect.anything())
    expect(mocks.publish).toHaveBeenCalledWith(dto.id, expect.objectContaining({ type: 'notice', message: expect.stringContaining('Build, pode alterar arquivos') }))
  })

  it('fork Build que termina com o marcador pede a nova prévia à mesa (em vez de rodar docker compose)', async () => {
    mocks.forkAgent.value = 'build'
    const id = await workbench({ stage: 'preview' })
    mocks.runTurn.mockResolvedValueOnce({ outcome: 'succeeded', text: 'Ajustei o botão.\n\n[opex:gerar-previa]', message: null, costUsd: 0, durationMs: 1 })
    const dto = await openFork(id, 'Ajuste o botão e gere uma nova prévia')
    await settle(dto.id)
    await vi.waitFor(() => expect(mocks.rebuildPreview).toHaveBeenCalledWith(id, 'Fork 1'))
    expect(mocks.publish).toHaveBeenCalledWith(dto.id, expect.objectContaining({ type: 'notice', level: 'success', message: expect.stringContaining('Nova prévia pedida à mesa') }))
    const protocol = mocks.client.session.instructions.entry.put.mock.calls.find((call) => call[0].key === FORK_INSTRUCTIONS_KEY)![0].value as string
    expect(protocol).toContain('[opex:gerar-previa]')
  })

  it('mesa fora da prévia pronta recusa o pedido do fork: o fork avisa o motivo', async () => {
    mocks.forkAgent.value = 'build'
    mocks.rebuildPreview.mockRejectedValueOnce(new Error('Ação indisponível na etapa "Implementando"'))
    const id = await workbench({ stage: 'implementing' })
    mocks.runTurn.mockResolvedValueOnce({ outcome: 'succeeded', text: '[opex:gerar-previa]', message: null, costUsd: 0, durationMs: 1 })
    const dto = await openFork(id, 'Gere a prévia')
    await settle(dto.id)
    await vi.waitFor(() => expect(mocks.publish).toHaveBeenCalledWith(dto.id, expect.objectContaining({ level: 'warn', message: expect.stringContaining('A mesa não pôde gerar a nova prévia: Ação indisponível') })))
  })

  it('fork somente leitura (Plan) ignora o marcador', async () => {
    const id = await workbench({ stage: 'preview' })
    mocks.runTurn.mockResolvedValueOnce({ outcome: 'succeeded', text: '[opex:gerar-previa]', message: null, costUsd: 0, durationMs: 1 })
    const dto = await openFork(id, 'Gere a prévia')
    await settle(dto.id)
    expect(mocks.rebuildPreview).not.toHaveBeenCalled()
  })

  it('agente build e mesa sem sessão: sessão nova nasce sem as permissões de leitura', async () => {
    mocks.forkAgent.value = 'build'
    const id = await workbench({ stage: 'done', sessionId: null })
    await openFork(id, 'a')
    expect(mocks.client.session.create.mock.calls[0]![0]).not.toHaveProperty('permissions')
  })

  it('"Somente leitura" na abertura trava em Plan mesmo com o agente build e audita', async () => {
    mocks.forkAgent.value = 'build'
    const id = await workbench()
    const dto = await openFork(id, 'Só investigue', { readOnly: true })
    expect(dto).toMatchObject({ mode: 'plan', readOnly: true })
    expect(permissionsOf('fork-sess-1')).toEqual(expect.arrayContaining([{ action: 'edit', resource: '*', effect: 'deny' }]))
    expect(mocks.runTurn).toHaveBeenCalledWith(mocks.client, expect.objectContaining({ agent: expect.objectContaining({ agent: 'plan' }) }), expect.anything())
    expect(mocks.recordAudit).toHaveBeenCalledWith(expect.objectContaining({ entidade: 'ForkDaMesa', acao: 'CRIAR', depois: expect.objectContaining({ modo: 'plan', somenteLeitura: true }) }))
  })

  it('trocar para Build refaz permissões e protocolo e avisa o agente na próxima mensagem (uma vez)', async () => {
    const id = await workbench()
    const opened = await openFork(id, 'a')
    await settle(opened.id)
    const dto = await setForkMode(id, opened.id, 'build')
    expect(dto).toMatchObject({ mode: 'build', readOnly: false })
    expect(permissionsOf('fork-sess-1')).toEqual([])
    expect(mocks.client.session.instructions.entry.put).toHaveBeenLastCalledWith(expect.objectContaining({ key: FORK_INSTRUCTIONS_KEY, value: expect.stringContaining('PODE alterar arquivos') }))
    expect(mocks.recordAudit).toHaveBeenLastCalledWith(expect.objectContaining({ acao: 'ATUALIZAR', antes: expect.objectContaining({ modo: 'plan' }), depois: expect.objectContaining({ modo: 'build', somenteLeitura: false }) }))
    expect(mocks.publishAgentic).toHaveBeenCalledWith(expect.objectContaining({ forkId: opened.id }))

    await sendForkMessage(id, opened.id, 'altere o X')
    const turn = mocks.runTurn.mock.lastCall![1]
    expect(turn.text).toMatch(/^\[Modo alterado para Build/)
    expect(turn.text).toContain('altere o X')
    expect(turn.agent.agent).toBe('build')
    await settle(opened.id)
    await sendForkMessage(id, opened.id, 'e o Y?')
    expect(mocks.runTurn.mock.lastCall![1].text).toMatch(/^e o Y\?\n## Validação da mesa/)
  })

  it('não troca o modo com o agente respondendo', async () => {
    const id = await workbench()
    const created = await forks.create({ workbenchId: id, centralId: 'c1', taskId: 't1', taskCode: 'OPE-1', number: 1, status: 'active', runState: 'running', forkedFromStage: 'plan_review', sessionId: 's', mode: 'plan' })
    mocks.active.add(String(created._id))
    await expect(setForkMode(id, String(created._id), 'build')).rejects.toMatchObject({ status: 409 })
  })

  it('travar é sem volta: Plan fixo, troca e nova trava recusadas', async () => {
    mocks.forkAgent.value = 'build'
    const id = await workbench()
    const opened = await openFork(id, 'a')
    await settle(opened.id)
    const dto = await lockFork(id, opened.id)
    expect(dto).toMatchObject({ mode: 'plan', readOnly: true })
    expect(permissionsOf('fork-sess-1')).toEqual(expect.arrayContaining([{ action: 'bash', resource: '*', effect: 'deny' }]))
    expect(mocks.publish).toHaveBeenCalledWith(opened.id, expect.objectContaining({ message: expect.stringContaining('travado como somente leitura') }))
    await expect(setForkMode(id, opened.id, 'build')).rejects.toMatchObject({ status: 409 })
    await expect(lockFork(id, opened.id)).rejects.toMatchObject({ status: 409 })
  })

  it('fork de fork não herda a trava do pai', async () => {
    mocks.forkAgent.value = 'build'
    const id = await workbench()
    const parent = await openFork(id, 'a', { readOnly: true })
    await settle(parent.id)
    mocks.client.session.fork.mockResolvedValueOnce({ id: 'child-sess', location: { directory: '/x' } })
    const child = await openFork(id, 'b', { parentForkId: parent.id })
    expect(child).toMatchObject({ mode: 'build', readOnly: false, parentForkId: parent.id })
    expect(permissionsOf('child-sess')).toContainEqual({action:'bash',resource:'*vitest*',effect:'deny'})
  })

  it('fork antigo sem modo nem trava é exibido em Plan, sem trava', async () => {
    const id = await workbench()
    const created = await forks.create({ workbenchId: id, centralId: 'c1', taskId: 't1', taskCode: 'OPE-1', number: 1, status: 'closed', runState: 'idle', forkedFromStage: 'plan_review', sessionId: 's' })
    expect(await getFork(id, String(created._id))).toMatchObject({ mode: 'plan', readOnly: false })
  })
})

describe('ciclo de vida', () => {
  it('pausado não aceita mensagem; retomar volta a conversar (avisos na saída do fork)', async () => {
    const id = await workbench()
    const opened = await openFork(id, 'a')
    await settle(opened.id)
    mocks.publish.mockClear()
    await closeFork(id, opened.id)
    expect(mocks.publish).toHaveBeenCalledWith(opened.id, { type: 'notice', level: 'info', message: 'Conversa pausada: retome, integre ou descarte o fork.' })
    await expect(sendForkMessage(id, opened.id, 'b')).rejects.toMatchObject({ status: 409 })
    await resumeFork(id, opened.id)
    expect(mocks.publish).toHaveBeenCalledWith(opened.id, { type: 'notice', level: 'info', message: 'Conversa retomada.' })
    await sendForkMessage(id, opened.id, 'b')
    expect(mocks.runTurn).toHaveBeenLastCalledWith(mocks.client, expect.objectContaining({ text: 'b' }), expect.anything())
  })

  it('app reiniciado no meio do turno: o fork vira interrompido', async () => {
    const id = await workbench()
    const created = await forks.create({ workbenchId: id, centralId: 'c1', taskId: 't1', taskCode: 'OPE-1', number: 1, status: 'active', runState: 'running', forkedFromStage: 'plan_review', sessionId: 's' })
    const dto = await getFork(id, String(created._id))
    expect(dto.runState).toBe('interrupted')
  })

  it('descartar remove o fork, a saída e a sessão', async () => {
    const id = await workbench()
    const opened = await openFork(id, 'a')
    await settle(opened.id)
    await closeFork(id, opened.id)
    await discardFork(id, opened.id)
    expect(fork(opened.id)).toBeUndefined()
    expect(mocks.dropEvents).toHaveBeenCalledWith(opened.id)
    expect(mocks.deleteSession).toHaveBeenCalledWith(id, 'fork-sess-1')
    expect(bench(id).pendingSessionDeletions).toContain('fork-sess-1')
  })
})

describe('integrar fork', () => {
  it('consolida o resumo e permite modificar até aplicar', async () => {
    const id = await workbench()
    const forkId = await integratingFork(id)
    expect(fork(forkId)).toMatchObject({ status: 'integrating', summary: 'Usar o serviço X' })

    mocks.runTurn.mockResolvedValueOnce({ outcome: 'succeeded', text: '## Resumo para integração\nUsar o serviço X e Y', message: null, costUsd: 0, durationMs: 1 })
    await reviseForkSummary(id, forkId, 'Inclua o Y')
    expect(mocks.runTurn.mock.lastCall![1].text).toContain('Inclua o Y')
    await settle(forkId)
    expect(fork(forkId)!.summary).toBe('Usar o serviço X e Y')
  })

  it('contexto da conversa principal: grava na mesa e como instrução durável da sessão', async () => {
    const id = await workbench()
    const forkId = await integratingFork(id)
    const dto = await applyForkIntegration(id, forkId, 'context')
    expect(bench(id).forkNotes).toEqual([expect.objectContaining({ forkId, number: 1, summary: 'Usar o serviço X' })])
    expect(mocks.client.session.instructions.entry.put).toHaveBeenCalledWith(expect.objectContaining({ sessionID: 'main-1', key: FORK_NOTES_INSTRUCTIONS_KEY, value: expect.stringContaining('Usar o serviço X') }))
    expect(dto).toMatchObject({ status: 'integrated', integration: expect.objectContaining({ target: 'context' }) })
    expect(mocks.deleteSession).toHaveBeenCalledWith(id, 'fork-sess-1')
  })

  it('planejador em Plano pronto: vira correção do plano com o resumo', async () => {
    const id = await workbench()
    const forkId = await integratingFork(id)
    await applyForkIntegration(id, forkId, 'planner')
    expect(mocks.revisePlan).toHaveBeenCalledWith(id, expect.stringContaining('Usar o serviço X'))
  })

  it('planejador indisponível com o agente executando: recusa e mantém a integração', async () => {
    const id = await workbench()
    const forkId = await integratingFork(id)
    mocks.getWorkbench.mockImplementation(async (wid: string) => asDto(wid, { stage: 'implementing', runState: 'running' }))
    await expect(applyForkIntegration(id, forkId, 'planner')).rejects.toMatchObject({ status: 409 })
    expect(fork(forkId)!.status).toBe('integrating')
    expect(mocks.revisePlan).not.toHaveBeenCalled()
  })

  it('mesa concluída: reabrir com o resumo', async () => {
    const id = await workbench()
    const forkId = await integratingFork(id)
    mocks.getWorkbench.mockImplementation(async (wid: string) => asDto(wid, { stage: 'done', sessionId: null }))
    await applyForkIntegration(id, forkId, 'reopen')
    expect(mocks.reopen).toHaveBeenCalledWith(id, expect.stringContaining('Usar o serviço X'))
  })
})

describe('fork de fork', () => {
  /** Fork 1 aberto (sessão `fork-sess-1`) e um filho dele. */
  async function withChild() {
    const id = await workbench()
    const parent = await openFork(id, 'Por que X?')
    await settle(parent.id)
    mocks.client.session.fork.mockResolvedValueOnce({ id: 'child-sess-1', location: { directory: '/home/u/app/worktrees/ope-1' } })
    const child = await openFork(id, 'E o detalhe Y?', { parentForkId: parent.id })
    await settle(child.id)
    return { id, parent, child }
  }

  it('copia a conversa do fork pai, segue a numeração da mesa e é somente leitura', async () => {
    const { parent, child } = await withChild()
    expect(mocks.client.session.fork).toHaveBeenLastCalledWith({ sessionID: 'fork-sess-1' })
    expect(child).toMatchObject({ number: 2, parentForkId: parent.id, parentNumber: 1, origin: 'fork' })
    expect(mocks.client.session.update).toHaveBeenCalledWith(expect.objectContaining({ sessionID: 'child-sess-1', permissions: expect.arrayContaining([{ action: 'edit', resource: '*', effect: 'deny' }]) }))
    expect(mocks.runTurn).toHaveBeenLastCalledWith(mocks.client, expect.objectContaining({ sessionId: 'child-sess-1', text: 'E o detalhe Y?' }), expect.anything())
  })

  it('abre com o pai pausado ou respondendo; recusa pai integrado', async () => {
    const id = await workbench()
    mocks.runTurn.mockReturnValueOnce(new Promise(() => undefined))
    const parent = await openFork(id, 'a')
    expect((await openFork(id, 'filho com o pai respondendo', { parentForkId: parent.id })).parentForkId).toBe(parent.id)
    forks.docs.find((doc) => String(doc._id) === parent.id)!.status = 'integrated'
    await expect(openFork(id, 'b', { parentForkId: parent.id })).rejects.toMatchObject({ status: 409 })
  })

  it('pai sem a conversa no OpenCode: 409 sem criar o fork', async () => {
    const id = await workbench()
    const parent = await openFork(id, 'a')
    await settle(parent.id)
    mocks.client.session.fork.mockRejectedValueOnce(Object.assign(new Error('Session not found'), { notFound: true }))
    await expect(openFork(id, 'b', { parentForkId: parent.id })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Fork 1') })
    expect(forks.docs).toHaveLength(1)
  })

  it('integrar no fork pai: grava nos resumos do pai e vira instrução da conversa dele', async () => {
    const { id, parent, child } = await withChild()
    await closeFork(id, child.id)
    mocks.runTurn.mockResolvedValueOnce({ outcome: 'succeeded', text: '## Resumo para integração\nDetalhe Y resolvido', message: null, costUsd: 0, durationMs: 1 })
    await integrateFork(id, child.id)
    await settle(child.id)
    const dto = await applyForkIntegration(id, child.id, 'parent')
    expect(fork(parent.id)!.childNotes).toEqual([expect.objectContaining({ forkId: child.id, number: 2, summary: 'Detalhe Y resolvido' })])
    expect(mocks.client.session.instructions.entry.put).toHaveBeenCalledWith(expect.objectContaining({ sessionID: 'fork-sess-1', key: FORK_CHILD_NOTES_INSTRUCTIONS_KEY, value: expect.stringContaining('Detalhe Y resolvido') }))
    expect(dto).toMatchObject({ status: 'integrated', integration: expect.objectContaining({ target: 'parent' }) })
    expect(mocks.revisePlan).not.toHaveBeenCalled()
  })

  it('instrução recusada: os resumos vão uma vez no próximo prompt do pai', async () => {
    const { id, parent, child } = await withChild()
    await closeFork(id, child.id)
    mocks.runTurn.mockResolvedValueOnce({ outcome: 'succeeded', text: '## Resumo para integração\nDetalhe Y', message: null, costUsd: 0, durationMs: 1 })
    await integrateFork(id, child.id)
    await settle(child.id)
    mocks.client.session.instructions.entry.put.mockRejectedValueOnce(new Error('não suportado'))
    await applyForkIntegration(id, child.id, 'parent')
    expect(fork(parent.id)!.childNotesSynced).toBe(false)

    await sendForkMessage(id, parent.id, 'continuando')
    await settle(parent.id)
    expect(mocks.runTurn.mock.lastCall![1].text).toContain('Detalhe Y')
    expect(mocks.runTurn.mock.lastCall![1].text).toContain('continuando')
    expect(fork(parent.id)!.childNotesSynced).toBe(true)
  })

  it('pai descartado: o filho continua e o destino "Fork pai" é recusado', async () => {
    const { id, parent, child } = await withChild()
    await closeFork(id, parent.id)
    await discardFork(id, parent.id)
    expect(fork(child.id)).toMatchObject({ status: 'active', parentNumber: 1 })

    await closeFork(id, child.id)
    mocks.runTurn.mockResolvedValueOnce({ outcome: 'succeeded', text: '## Resumo para integração\nY', message: null, costUsd: 0, durationMs: 1 })
    await integrateFork(id, child.id)
    await settle(child.id)
    await expect(applyForkIntegration(id, child.id, 'parent')).rejects.toMatchObject({ status: 409 })
    expect((await applyForkIntegration(id, child.id, 'context')).status).toBe('integrated')
  })
})

describe('conclusão e exclusão da mesa', () => {
  async function withOpenFork() {
    const id = await workbench({ stage: 'done' })
    const opened = await openFork(id, 'a')
    await settle(opened.id)
    return { id, forkId: opened.id }
  }

  it('Concluir forks: viram histórico e a sessão é excluída', async () => {
    const { id, forkId } = await withOpenFork()
    await handleWorkbenchDone(bench(id) as never, 'conclude')
    expect(fork(forkId)).toMatchObject({ status: 'concluded', sessionId: null })
    expect(mocks.deleteSession).toHaveBeenCalledWith(id, 'fork-sess-1')
  })

  it('Concluir forks com um fork respondendo: interrompe o turno', async () => {
    const id = await workbench({ stage: 'done' })
    mocks.runTurn.mockReturnValueOnce(new Promise(() => undefined))
    const opened = await openFork(id, 'a')
    await handleWorkbenchDone(bench(id) as never, 'conclude')
    expect(mocks.client.session.interrupt).toHaveBeenCalledWith({ sessionID: 'fork-sess-1' })
    expect(fork(opened.id)!.status).toBe('concluded')
  })

  it('Não concluir: os forks seguem abertos', async () => {
    const { id, forkId } = await withOpenFork()
    await handleWorkbenchDone(bench(id) as never, 'keep')
    expect(fork(forkId)!.status).toBe('active')
    expect(bench(id).forksDonePrompt).toBeNull()
  })

  it('Sempre perguntar: deixa a pergunta pendente e a resposta conclui ou mantém', async () => {
    const { id, forkId } = await withOpenFork()
    mocks.getWorkbench.mockImplementation(async (wid: string) => asDto(wid))
    await handleWorkbenchDone(bench(id) as never, 'ask')
    expect(bench(id).forksDonePrompt).toMatchObject({ count: 1 })
    expect(fork(forkId)!.status).toBe('active')

    await resolveForksDonePrompt(id, 'conclude')
    expect(fork(forkId)!.status).toBe('concluded')
    expect(bench(id).forksDonePrompt).toBeNull()
    await expect(resolveForksDonePrompt(id, 'keep')).rejects.toMatchObject({ status: 409 })
  })

  it('sem forks em aberto não pergunta nada', async () => {
    const id = await workbench({ stage: 'done' })
    await handleWorkbenchDone(bench(id) as never, 'ask')
    expect(bench(id).forksDonePrompt).toBeNull()
  })

  it('excluir a mesa apaga os forks e leva as sessões para as exclusões pendentes', async () => {
    const { id, forkId } = await withOpenFork()
    await deleteWorkbenchForks(id)
    expect(fork(forkId)).toBeUndefined()
    expect(mocks.dropEvents).toHaveBeenCalledWith(forkId)
    expect(bench(id).pendingSessionDeletions).toContain('fork-sess-1')
  })
})

describe('OPE-281: fork que caiu com o reinício do Opex', () => {
  const TURN_AT = new Date('2026-12-24T11:00:00Z')
  const lostFork = async (patch: Record<string, unknown> = {}) => {
    const workbenchId = await workbench()
    const { _id } = await forks.create({ centralId: 'c1', workbenchId, taskId: 't1', taskCode: 'OPE-1', number: 1, title: 'Fork 1', status: 'active', mode: 'plan', runState: 'running', runOwner: { id: 'processo-antigo', preview: false }, heartbeatAt: new Date(), turnStartedAt: TURN_AT, sessionId: 'fork-sess-1', lastPrompt: { text: 'Por que X?' }, pendingForms: [], pendingPermissions: [], usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0 }, ...patch })
    return { workbenchId, id: String(_id) }
  }

  beforeEach(() => {
    // Só a tentativa é testada aqui: em desenvolvimento, a leitura não agenda a retomada em segundo plano.
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('OPEX_PREVIEW', '')
    mocks.probe.mockResolvedValue({ outcome: 'attached', follow: true, message: null })
  })
  afterEach(() => vi.unstubAllEnvs())

  it('acompanha a sessão existente sem reenviar a mensagem', async () => {
    const { id } = await lostFork()
    await markLostFork(id)
    expect(fork(id)).toMatchObject({ runState: 'interrupted', restart: { status: 'pending' } })
    expect(await recoverFork(id)).toBe('resumed')
    await settle(id)
    expect(mocks.probe).toHaveBeenCalledWith('fork-sess-1', TURN_AT.getTime())
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect(mocks.runTurn.mock.calls[0]![1]).toMatchObject({ sessionId: 'fork-sess-1', text: '', attach: true, startedAt: TURN_AT.getTime() })
    // Nada do que só acompanha um envio: memórias, contexto da mesa.
    expect(memories.sync).not.toHaveBeenCalled()
    expect(syncContext).not.toHaveBeenCalled()
    expect(fork(id)).toMatchObject({ runState: 'idle', restart: null, turnStartedAt: TURN_AT, lastPrompt: { text: 'Por que X?' } })
  })

  it('parado pelo usuário não é retomado, nem se o Parar vier durante a espera', async () => {
    const before = await lostFork({ stopRequestedAt: new Date() })
    await markLostFork(before.id)
    expect(fork(before.id)).toMatchObject({ runState: 'interrupted', restart: null })
    const during = await lostFork()
    await markLostFork(during.id)
    await interruptFork(during.workbenchId, during.id)
    expect(await recoverFork(before.id)).toBe('superseded')
    expect(await recoverFork(during.id)).toBe('superseded')
    expect(mocks.runTurn).not.toHaveBeenCalled()
  })

  it('OpenCode fora do ar: tenta de novo; tentativas esgotadas: para com o motivo', async () => {
    const { id } = await lostFork()
    mocks.probe.mockResolvedValue({ outcome: 'transient', follow: false, message: null })
    expect(await recoverFork(id)).toBe('transient')
    expect(fork(id)!.restart).toMatchObject({ status: 'pending' })
    await exhaustForkRestart(id)
    expect(fork(id)).toMatchObject({ runState: 'interrupted', restart: { status: 'exhausted' } })
    expect(fork(id)!.error).toContain('Tentar novamente')
    expect(await recoverFork(id)).toBe('superseded')
  })

  it('sonda boa e OpenCode fora no acompanhamento: volta à espera e é retomado na tentativa seguinte', async () => {
    const { id } = await lostFork()
    mocks.runTurn.mockResolvedValueOnce({ outcome: 'failed', text: '', message: 'Não foi possível falar com o OpenCode', costUsd: 0, durationMs: 1, unattached: true })
    expect(await recoverFork(id)).toBe('transient')
    expect(fork(id)).toMatchObject({ runState: 'interrupted', restart: { status: 'pending' } })
    expect(await recoverFork(id)).toBe('resumed')
    await settle(id)
    expect(fork(id)).toMatchObject({ runState: 'idle', restart: null })
  })

  it('sem execução na sessão: fica parado com o motivo', async () => {
    const { id } = await lostFork()
    mocks.probe.mockResolvedValue({ outcome: 'nothing', follow: false, message: 'Não há execução em andamento' })
    expect(await recoverFork(id)).toBe('nothing')
    expect(fork(id)).toMatchObject({ runState: 'interrupted', restart: null })
    expect(fork(id)!.error).toContain('Não há execução em andamento')
  })
})
