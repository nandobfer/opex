import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Retomada automática das mesas depois de um reinício do Opex (OPE-281): varredura do início do servidor, corrida com a
 * leitura da mesa e com a reconexão do navegador, tentativas, limite de execuções simultâneas, build da prévia, rodadas do
 * Sentinela e do Adversário e a prévia do Opex. Fluxo real da mesa; OpenCode sempre simulado.
 */

const mocks = vi.hoisted(() => ({
  active: new Map<string, AbortController>(),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  publish: vi.fn(),
  publishAgentic: vi.fn(async () => undefined),
  syncTimer: vi.fn(async (_id: string) => undefined),
  pumpBuild: vi.fn(),
  probe: vi.fn(),
  runBuild: vi.fn(),
  releaseBuild: vi.fn(async (_job: string) => true),
  savedReview: vi.fn(async () => false),
  savedTriage: vi.fn(async () => false),
  savedDeviations: vi.fn(async () => false),
  waitPreview: vi.fn(async () => true),
  availability: vi.fn(async () => ({ available: true, reason: null as string | null })),
  interrupt: vi.fn(async () => undefined),
  failReviews: vi.fn(async () => undefined),
  loadCentral: vi.fn(),
  runTurn: vi.fn(),
  getTask: vi.fn(),
  settings: vi.fn(),
  shell: vi.fn(async () => ({ exitCode: 0, stdout: '', stderr: '' })),
  applies: vi.fn(async () => true),
  executionFor: vi.fn(),
  executions: vi.fn(async () => ({ triage: true, review: true })),
  triage: vi.fn(),
  review: vi.fn(),
  approve: vi.fn(),
  implementBlock: vi.fn(async () => null),
  prepareApply: vi.fn(),
  prepareReplan: vi.fn(),
  restoreTriage: vi.fn(async () => undefined),
  restoreReview: vi.fn(async () => undefined),
  restoreForCancelledWait: vi.fn(async () => undefined),
  clearPending: vi.fn(async () => undefined),
  failOrphans: vi.fn(async () => undefined),
  humanReview: vi.fn(async () => []),
  humanReviewSection: vi.fn(() => ''),
  adversaryApplies: vi.fn(async () => true),
  round: vi.fn(),
  audit: vi.fn(async () => undefined),
  summary: vi.fn(async () => null),
}))

vi.mock('@/features/agentic/server/workbench-context', () => ({ syncWorkbenchContext: vi.fn(async () => ({ header: '', fallback: null, mcp: false })) }))
vi.mock('@/features/agent-metrics/server/record', () => ({ recordWorkbenchEvent: vi.fn(async () => undefined), recordPrReviewReplanned: vi.fn(async () => undefined), recordAgentEvent: vi.fn(), recordAgentRun: vi.fn() }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.audit, AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR', CRIAR: 'CRIAR', APROVAR: 'APROVAR' } }))
vi.mock('@/features/local-docker/server/active', () => ({ isBuilderMachineActive: async () => false }))
vi.mock('@/lib/logger', () => ({ logger: mocks.log, loggerFor: () => mocks.log }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client', () => ({
  runOpencodeShell: mocks.shell,
  getOpencodeClient: vi.fn(async () => ({
    session: {
      interrupt: mocks.interrupt,
      get: async () => ({ id: 'sess-1', location: { directory: '/home/u/app/worktrees/opx-1' } }),
      create: async () => ({ id: 'sess-1', location: { directory: '/home/u/app' } }),
    },
  })),
}))
vi.unmock('@/features/agentic/server/build-job-cleanup')
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  const workbench = memoryModel()
  const baseCreate = workbench.create
  workbench.create = (doc: Record<string, unknown>) => baseCreate({ startedAt: new Date(), ...doc })
  return { AgenticWorkbench: workbench, AgenticCentral: memoryModel(), AgenticBuildJob: memoryModel(), AgenticEvent: memoryModel(), AgenticBuild: memoryModel(), AgenticFork: memoryModel() }
})
vi.mock('@/features/agentic/server/centrals', () => ({ loadCentral: mocks.loadCentral, repoForProject: vi.fn(async () => null), publishAgentic: mocks.publishAgentic, entryColumnForProject: vi.fn(async () => null) }))
vi.mock('@/features/agentic/server/hub', () => ({
  prepareHub: vi.fn(),
  publishWorkbenchEvent: mocks.publish,
  isWorkbenchActive: (id: string) => mocks.active.has(id),
  tryMarkWorkbenchActive: (id: string, controller: AbortController) => !mocks.active.has(id) && Boolean(mocks.active.set(id, controller)),
  clearWorkbenchActive: (id: string, controller: AbortController) => mocks.active.get(id) === controller && mocks.active.delete(id),
  abortWorkbenchRun: (id: string, reason: string) => mocks.active.get(id)?.abort(reason),
  dropWorkbenchEvents: vi.fn(),
  flushWorkbenchEvents: vi.fn(async () => undefined),
  subscribeWorkbench: vi.fn(),
  listWorkbenchEvents: vi.fn(),
}))
// Simula o modelo, e não `watch-events`: em imports sob demanda simultâneos (duas mesas), o Vitest entrega o módulo real à
// segunda, que esperaria o banco.
vi.mock('@/lib/db/models/Opex', () => ({ OpexWatch: { exists: vi.fn(async () => null) }, OpexWatchFact: { create: vi.fn() } }))
vi.mock('@/features/agentic/server/developer-memories', async (original) => ({ ...(await original<object>()), syncDeveloperMemories: vi.fn(async () => null) }))
vi.mock('@/features/agentic/server/reconnect', () => ({ probeReconnect: mocks.probe }))
vi.mock('@/features/agentic/server/build-logs', () => ({ startBuild: vi.fn(async () => 'b1'), resumeBuild: vi.fn(), settleBuild: vi.fn(), dropBuilds: vi.fn(), beginBuildSection: vi.fn(), appendBuildOutput: vi.fn(), restartBuildSection: vi.fn(), setBuildRun: vi.fn() }))
vi.mock('@/lib/db/models/Refinement', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { TaskRefinement: memoryModel() }
})
vi.mock('@/features/agentic/server/log', () => ({ centralLogger: () => ({ info: vi.fn(), step: vi.fn(), success: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))
vi.mock('@/features/agentic/server/ports', () => ({ releasePreviewPort: vi.fn(async () => undefined), allocatePreviewPort: vi.fn(async () => 4010), waitForPreview: mocks.waitPreview }))
vi.mock('@/features/agentic/server/timer-sync', () => ({ syncWorkbenchTimer: mocks.syncTimer, accumulateWorkPeriodUsage: vi.fn(), closeOrphanWorkPeriods: vi.fn(async () => 0) }))
vi.mock('@/features/agentic/server/session-cleanup', () => ({ deleteWorkbenchSession: vi.fn(async () => true), flushPendingSessionDeletions: vi.fn(async () => undefined) }))
vi.mock('@/features/agentic/server/queue', () => ({ pumpCentralQueue: vi.fn(async () => undefined) }))
vi.mock('@/features/agentic/server/build-queue', () => ({ buildQueuePosition: vi.fn(async () => null), buildQueuePositions: vi.fn(async () => new Map()), pumpBuildQueue: mocks.pumpBuild }))
vi.mock('@/features/agentic/server/settings', () => ({ loadAgenticSettings: mocks.settings, agenticAvailability: mocks.availability }))
vi.mock('@/features/agentic/server/runner', () => ({ runAgentTurn: mocks.runTurn }))
vi.mock('@/features/agentic/server/preview-build', () => ({ runPreviewBuild: mocks.runBuild, releasePreviewBuild: mocks.releaseBuild }))
vi.mock('@/features/tasks/server/service', () => ({ getTask: mocks.getTask, moveTask: vi.fn(async () => undefined) }))
vi.mock('@/features/ai/task-context-prompt', () => ({ buildTaskContextPrompt: vi.fn(() => 'tarefa') }))
vi.mock('@/features/adversarial-agent/server/workflow-hook', () => ({
  adversaryApplies: mocks.adversaryApplies,
  adversaryAgent: vi.fn(async () => null),
  runAdversaryRound: mocks.round,
  hasSavedReview: mocks.savedReview,
  prepareUserFix: vi.fn(),
  recordSkip: vi.fn(),
  recordRerun: vi.fn(),
  restoreAwaiting: vi.fn(),
  failOrphanReviews: mocks.failReviews,
  removeWorkbenchReviewSessions: vi.fn(async () => undefined),
  mentorOnDone: vi.fn(async () => null),
}))
vi.mock('@/features/sentinel-agent/server/workflow-hook', () => ({
  sentinelApplies: mocks.applies,
  sentinelExecutionFor: mocks.executionFor,
  sentinelExecutionsFor: mocks.executions,
  runPlanTriage: mocks.triage,
  hasSavedTriage: mocks.savedTriage,
  hasSavedDeviationReview: mocks.savedDeviations,
  runDeviationReview: mocks.review,
  approveDeviations: mocks.approve,
  failOrphanEvaluations: mocks.failOrphans,
  humanReviewFor: mocks.humanReview,
  humanReviewPrSection: mocks.humanReviewSection,
  implementBlockFor: mocks.implementBlock,
  prepareApply: mocks.prepareApply,
  prepareReplan: mocks.prepareReplan,
  restoreReview: mocks.restoreReview,
  restoreTriage: mocks.restoreTriage,
  restoreForCancelledWait: mocks.restoreForCancelledWait,
  clearPendingDecisions: mocks.clearPending,
  workbenchSentinelSummary: mocks.summary,
}))

import { getOpencodeClient } from '@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client'
import { AgenticWorkbench } from '@/lib/db/models/Agentic'
import type { PreviewBuildInput } from '@/features/agentic/server/preview-build'
import { runDetached } from '@/features/local-docker/server/detached'
import type { HostRunner } from '@/features/local-docker/server/shell'
import { DEFAULT_AGENTIC_SETTINGS, defaultCentralConfig } from '@/features/agentic/schemas'
import { DEFAULT_SENTINEL_SETTINGS } from '@/features/sentinel-agent/schemas'
import { executionRunSettings, runPolicy } from '@/features/sentinel-agent/policy'
import { RESTART_EXHAUSTED_MESSAGE, RESTART_MAX_ATTEMPTS, RESTART_PENDING_MESSAGE, RESTART_REDO_FAILED_MESSAGE } from '@/features/agentic/restart-recovery'
import { startRestartRecovery } from '@/features/agentic/server/restart-recovery'
import { restartStore } from '@/features/agentic/server/restart-state'
import { getWorkbench, interrupt, reconnect, retry } from '@/features/agentic/server/workflow'
import { processId } from '@/lib/process-id'

type Row = Record<string, unknown>
const model = AgenticWorkbench as unknown as { docs: Row[]; create: (doc: Row) => Promise<{ _id: string }> }
const row = (id: string) => model.docs.find((doc) => String(doc._id) === id)!

const PLAN = '# Plano\n\n1. Criar a rota\n2. Criar a tela\n3. Testes'
const TURN_AT = new Date('2026-12-24T11:00:00Z')
const STEP_AT = new Date('2026-12-24T11:30:00Z')
let seq = 0

/** Mesa que o processo anterior estava acompanhando. */
const workbench = async (patch: Row = {}) => {
  seq += 1
  const stage = (patch.stage as string | undefined) ?? 'implementing'
  const { _id } = await model.create({
    centralId: 'c1',
    taskId: `t${seq}`,
    taskCode: `OPX-${seq}`,
    taskTitle: 'Exportar CSV',
    stage,
    runState: 'running',
    runOwner: { id: 'processo-antigo', preview: false },
    heartbeatAt: new Date(),
    turnStartedAt: TURN_AT,
    stepStartedAt: STEP_AT,
    lastStage: stage,
    lastPrompt: { stage, text: 'mensagem original' },
    sessionId: `sess-${seq}`,
    sessionDirectory: '/home/u/app',
    branch: 'feat/opx',
    worktreePath: '/home/u/app/worktrees/opx',
    composeProject: 'app-opx',
    port: 4010,
    agenticFlow: 'preview',
    pr: null,
    plans: [{ version: 1, text: PLAN, feedback: null, createdAt: new Date('2026-12-24T10:00:00Z') }],
    pendingPermissions: [],
    pendingForms: [],
    pendingSessionDeletions: [],
    startedAt: TURN_AT,
    ...patch,
  })
  return String(_id)
}

const succeeded = (text: string) => ({ outcome: 'succeeded', text, message: null, costUsd: 0, durationMs: 1 })
const requests = () => mocks.runTurn.mock.calls.map(([, request]) => request as { id: string; sessionId: string; stage: string; text: string; attach?: boolean; startedAt: number })
const restartOf = (id: string) => (row(id).restart as { status: string } | null | undefined)?.status ?? null
/** Turno que não termina: o agente segue trabalhando. */
const working = () => new Promise(() => undefined)
/** Reconexão confirmada, com o agente ainda trabalhando. */
const following = (_client: unknown, _request: unknown, hooks?: { onAttached?: () => void }) => {
  hooks?.onAttached?.()
  return working()
}
/** Comando reencontrado no host, ainda rodando. */
const buildFollowing = (input: { onFollowing?: () => void }) => {
  input.onFollowing?.()
  return working()
}
/** O OpenCode sumiu entre a sonda e o acompanhamento. */
const unattached = { outcome: 'failed', text: '', message: 'Não foi possível falar com o OpenCode para reconectar', costUsd: 0, durationMs: 1, unattached: true }
/** Desfechos por mesa no log. */
const outcomes = () => [...mocks.log.info.mock.calls, ...mocks.log.warn.mock.calls].map(([data]) => data as Row).filter((data) => data && 'outcome' in data)
const recovered = () => vi.waitFor(() => {
  expect(restartStore().sweep).not.toBeNull()
  expect(restartStore().targets.size).toBe(0)
})
const boot = async () => {
  startRestartRecovery()
  await restartStore().sweep
}
const settled = async () => {
  await boot()
  await recovered()
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('OPEX_PREVIEW', '')
  const store = globalThis as unknown as Record<symbol, unknown>
  delete store[Symbol.for('opex.restart-recovery')]
  delete store[Symbol.for('opex.restart-recovery.queue')]
  model.docs.length = 0
  mocks.active.clear()
  const config = defaultCentralConfig('/home/u/app')
  mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: { ...config, enabled: true, environment: { ...config.environment, backupDatabase: false } } })
  mocks.settings.mockResolvedValue({ settings: DEFAULT_AGENTIC_SETTINGS })
  mocks.availability.mockResolvedValue({ available: true, reason: null })
  mocks.getTask.mockResolvedValue({ id: 't1', code: 'OPX-1', title: 'Exportar CSV' })
  mocks.executionFor.mockImplementation(async (_central: string, execution: 'triage' | 'review') => ({ status: 'ready', run: executionRunSettings(DEFAULT_SENTINEL_SETTINGS, execution), policy: runPolicy(DEFAULT_SENTINEL_SETTINGS.defaults, execution), settings: DEFAULT_SENTINEL_SETTINGS, central: DEFAULT_SENTINEL_SETTINGS.defaults }))
  mocks.failOrphans.mockResolvedValue(undefined)
  mocks.probe.mockResolvedValue({ outcome: 'attached', follow: true, message: null })
  mocks.runTurn.mockReset().mockImplementation(following)
  mocks.runBuild.mockReset().mockImplementation(buildFollowing)
  mocks.savedReview.mockResolvedValue(false)
  mocks.savedTriage.mockResolvedValue(false)
  mocks.savedDeviations.mockResolvedValue(false)
  mocks.waitPreview.mockResolvedValue(true)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('varredura do início do servidor', () => {
  it('volta a acompanhar todas as mesas sem ninguém abrir a tela e sem reenviar a mensagem', async () => {
    const ids = [await workbench(), await workbench({ stage: 'planning' }), await workbench({ stage: 'opening_pr' }), await workbench()]
    await settled()
    expect(ids.map((id) => [row(id).runState, restartOf(id)])).toEqual(ids.map(() => ['running', null]))
    expect(ids.map((id) => (row(id).runOwner as Row).id)).toEqual(ids.map(() => processId()))
    expect(requests()).toHaveLength(4)
    expect(requests().every((request) => request.attach === true && request.text === '')).toBe(true)
    // O turno é o mesmo: a mensagem original e o início dele continuam valendo para o "Tentar novamente".
    expect(row(ids[0]!)).toMatchObject({ lastPrompt: { stage: 'implementing', text: 'mensagem original' }, turnStartedAt: TURN_AT })
    expect(outcomes().map((data) => data.outcome)).toEqual(['resumed', 'resumed', 'resumed', 'resumed'])
    expect(mocks.publishAgentic).toHaveBeenCalled()
  })

  it('o apontamento de horas é conferido na queda e de novo quando a mesa volta', async () => {
    const id = await workbench()
    const seen: unknown[] = []
    mocks.syncTimer.mockImplementation(async (target: string) => void seen.push(row(target).runState))
    await settled()
    expect(seen).toEqual(['interrupted', 'running'])
    expect(row(id).runState).toBe('running')
    mocks.syncTimer.mockImplementation(async () => undefined)
  })

  it('sonda e acompanha a partir do início da etapa, não do turno (não aplica o resultado da etapa anterior)', async () => {
    await workbench()
    await workbench({ stepStartedAt: null })
    await settled()
    expect(mocks.probe.mock.calls.map(([, startedAt]) => startedAt)).toEqual([STEP_AT.getTime(), TURN_AT.getTime()])
    expect(requests().map((request) => request.startedAt)).toEqual([STEP_AT.getTime(), TURN_AT.getTime()])
  })

  it('mesa aberta antes desta versão (sem dono gravado) também é retomada', async () => {
    const id = await workbench({ runOwner: undefined, stepStartedAt: undefined })
    await settled()
    expect(row(id).runState).toBe('running')
  })

  it('marca deixada por um reinício anterior é retomada', async () => {
    const id = await workbench({ runState: 'interrupted', error: RESTART_PENDING_MESSAGE, restart: { status: 'pending', stage: 'implementing', at: new Date() } })
    await settled()
    expect(row(id)).toMatchObject({ runState: 'running', error: null })
  })

  it('agente que terminou durante a queda: recupera o resultado e avança uma única vez', async () => {
    mocks.probe.mockResolvedValue({ outcome: 'recovered', follow: true, message: null })
    mocks.executionFor.mockResolvedValue({ status: 'off' })
    mocks.applies.mockResolvedValue(false)
    mocks.runTurn.mockResolvedValue(succeeded(PLAN))
    const id = await workbench({ stage: 'planning', plans: [] })
    await settled()
    await vi.waitFor(() => expect(row(id)).toMatchObject({ stage: 'plan_review', runState: 'idle' }))
    expect(row(id).plans).toHaveLength(1)
    expect(requests()).toHaveLength(1)
  })

  it('plano já gravado antes da queda: a mesa avança sem criar outra versão', async () => {
    mocks.probe.mockResolvedValue({ outcome: 'recovered', follow: true, message: null })
    mocks.executionFor.mockResolvedValue({ status: 'off' })
    mocks.applies.mockResolvedValue(false)
    mocks.runTurn.mockResolvedValue(succeeded(PLAN))
    const id = await workbench({ stage: 'planning', plans: [{ version: 1, text: PLAN, feedback: null, createdAt: new Date(STEP_AT.getTime() + 60_000) }] })
    await settled()
    await vi.waitFor(() => expect(row(id)).toMatchObject({ stage: 'plan_review', runState: 'idle' }))
    expect(row(id).plans).toHaveLength(1)
  })
})

describe('o que não é retomado', () => {
  it.each([
    ['parada pelo usuário', { stopRequestedAt: new Date() }],
    ['em exclusão', { deletionRequestedAt: new Date() }],
    ['aguardando vaga', { pendingTurn: { stage: 'implementing', queuedAt: new Date() } }],
    ['com falha anterior', { runState: 'failed', error: 'Falhou antes' }],
    ['interrompida antes', { runState: 'interrupted', error: 'A execução foi perdida neste app' }],
  ])('mesa %s continua parada', async (_name, patch) => {
    const id = await workbench(patch)
    await settled()
    expect(row(id).runState).not.toBe('running')
    expect(restartOf(id)).toBeNull()
    expect(mocks.probe).not.toHaveBeenCalled()
    expect(mocks.runTurn).not.toHaveBeenCalled()
  })

  it('parada pelo usuário, reconectada à mão e depois perdida no reinício: é retomada', async () => {
    const id = await workbench({ stopRequestedAt: new Date(Date.now() - 60_000), reconnect: { outcome: 'attached', message: null, at: new Date(Date.now() - 30_000) } })
    await settled()
    expect(row(id).runState).toBe('running')
  })

  it('Parar durante a espera desiste da retomada', async () => {
    mocks.probe.mockResolvedValue({ outcome: 'transient', follow: false, message: null })
    const id = await workbench()
    await boot()
    await vi.waitFor(() => expect(mocks.probe).toHaveBeenCalled())
    await interrupt(id)
    expect(row(id)).toMatchObject({ runState: 'interrupted', restart: null })
    expect(row(id).error).not.toBe(RESTART_PENDING_MESSAGE)
  })

  it('sem execução na sessão: fica parada com o motivo e as ações manuais', async () => {
    mocks.probe.mockResolvedValue({ outcome: 'nothing', follow: false, message: 'Não há execução em andamento nesta sessão do OpenCode' })
    const id = await workbench()
    await settled()
    expect(row(id)).toMatchObject({ runState: 'interrupted', restart: null })
    expect(row(id).error).toContain('Não há execução em andamento')
    expect((await getWorkbench(id)).runState).toBe('interrupted')
    expect(mocks.runTurn).not.toHaveBeenCalled()
  })

  it('sem sessão do OpenCode ou com a central desativada: parada com motivo, sem sondar', async () => {
    const semSessao = await workbench({ sessionId: null })
    await settled()
    expect(row(semSessao)).toMatchObject({ runState: 'interrupted', restart: null })
    expect(mocks.probe).not.toHaveBeenCalled()
  })
})

describe('corridas', () => {
  it('a leitura da mesa grava "interrompida" antes da varredura e ela é retomada mesmo assim', async () => {
    const id = await workbench()
    // Sem varredura: a própria leitura entrega a mesa à retomada.
    const dto = await getWorkbench(id)
    expect(dto.error).toBe(RESTART_PENDING_MESSAGE)
    await settled()
    await vi.waitFor(() => expect(row(id).runState).toBe('running'))
    expect(requests()).toHaveLength(1)
  })

  it('leituras durante a varredura não duplicam nem derrubam o acompanhamento', async () => {
    const id = await workbench()
    startRestartRecovery()
    await Promise.all([getWorkbench(id), getWorkbench(id), restartStore().sweep])
    await recovered()
    await getWorkbench(id)
    expect(row(id).runState).toBe('running')
    expect(requests()).toHaveLength(1)
  })

  it('servidor, navegador e clique ao mesmo tempo: um único acompanhamento', async () => {
    const id = await workbench()
    startRestartRecovery()
    await Promise.all([reconnect(id), reconnect(id), restartStore().sweep])
    await recovered()
    expect(requests()).toHaveLength(1)
    // A mesma tentativa atende os três: o OpenCode é consultado uma vez só.
    expect(mocks.probe).toHaveBeenCalledTimes(1)
    expect(row(id).runState).toBe('running')
  })

  it('Tentar novamente no meio da sonda vence: um único turno', async () => {
    let answer: (value: unknown) => void = () => undefined
    mocks.probe.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const id = await workbench()
    await boot()
    await vi.waitFor(() => expect(mocks.probe).toHaveBeenCalled())
    await retry(id)
    answer({ outcome: 'attached', follow: true, message: null })
    await recovered()
    await vi.waitFor(() => expect(requests()).toHaveLength(1))
    expect(requests()[0]!.attach).not.toBe(true)
    expect(outcomes().map((data) => data.outcome)).toEqual(['superseded'])
  })

  it('Parar no meio da sonda vence: nada volta a rodar', async () => {
    let answer: (value: unknown) => void = () => undefined
    mocks.probe.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const id = await workbench()
    await boot()
    await vi.waitFor(() => expect(mocks.probe).toHaveBeenCalled())
    await interrupt(id)
    answer({ outcome: 'attached', follow: true, message: null })
    await recovered()
    expect(mocks.runTurn).not.toHaveBeenCalled()
    expect(row(id).runState).toBe('interrupted')
  })
})

describe('tentativas', () => {
  it('OpenCode de volta na terceira tentativa', async () => {
    vi.useFakeTimers()
    mocks.probe.mockResolvedValueOnce({ outcome: 'transient', follow: false, message: null }).mockResolvedValueOnce({ outcome: 'transient', follow: false, message: null })
    const id = await workbench()
    await boot()
    await vi.advanceTimersByTimeAsync(4_900)
    expect(mocks.probe).toHaveBeenCalledTimes(1)
    expect(row(id)).toMatchObject({ runState: 'interrupted', error: RESTART_PENDING_MESSAGE })
    await vi.advanceTimersByTimeAsync(200)
    expect(mocks.probe).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(mocks.probe).toHaveBeenCalledTimes(3)
    expect(row(id).runState).toBe('running')
    expect(outcomes().at(-1)).toMatchObject({ outcome: 'resumed', attempts: 3 })
  })

  it('OpenCode indisponível na checagem de disponibilidade também é tentado de novo', async () => {
    vi.useFakeTimers()
    mocks.availability.mockResolvedValueOnce({ available: false, reason: 'OpenCode não está conectado' })
    const id = await workbench()
    await boot()
    await vi.advanceTimersByTimeAsync(100)
    expect(row(id).runState).toBe('interrupted')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(row(id).runState).toBe('running')
  })

  it('esgotadas: para com o motivo, sem novas tentativas, e Reconectar continua valendo', async () => {
    vi.useFakeTimers()
    mocks.probe.mockResolvedValue({ outcome: 'transient', follow: false, message: null })
    const id = await workbench()
    await boot()
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    expect(mocks.probe).toHaveBeenCalledTimes(RESTART_MAX_ATTEMPTS)
    expect(row(id)).toMatchObject({ runState: 'interrupted', error: RESTART_EXHAUSTED_MESSAGE })
    expect(restartOf(id)).toBe('exhausted')
    mocks.probe.mockResolvedValue({ outcome: 'attached', follow: true, message: null })
    await reconnect(id)
    expect(row(id)).toMatchObject({ runState: 'running', restart: null })
  })

  it('a falha de uma mesa não impede as demais, e no máximo 3 rodam ao mesmo tempo', async () => {
    const ids = [await workbench(), await workbench(), await workbench(), await workbench(), await workbench()]
    let running = 0
    let peak = 0
    mocks.probe.mockImplementation(async (sessionId: string) => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running -= 1
      if (sessionId === row(ids[0]!).sessionId) throw new Error('quebrou')
      return { outcome: 'attached', follow: true, message: null }
    })
    await boot()
    await vi.waitFor(() => expect(ids.slice(1).map((id) => row(id).runState)).toEqual(['running', 'running', 'running', 'running']))
    expect(peak).toBe(3)
    expect(row(ids[0]!).runState).toBe('interrupted')
    expect(restartOf(ids[0]!)).toBe('pending')
  })
})

describe('a execução só conta como retomada depois de acompanhada', () => {
  it('sonda boa e OpenCode fora no acompanhamento: a mesa volta à espera e é retomada na tentativa seguinte', async () => {
    vi.useFakeTimers()
    mocks.runTurn.mockResolvedValueOnce(unattached)
    const id = await workbench()
    await boot()
    await vi.advanceTimersByTimeAsync(100)
    expect(row(id)).toMatchObject({ runState: 'interrupted', error: RESTART_PENDING_MESSAGE, restart: { status: 'pending' } })
    expect(mocks.active.has(id)).toBe(false)
    expect(outcomes()).toEqual([])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(row(id)).toMatchObject({ runState: 'running', error: null, restart: null })
    expect(outcomes()).toMatchObject([{ outcome: 'resumed', attempts: 2 }])
  })

  it('falhando sempre no acompanhamento: esgota as tentativas e para com o motivo', async () => {
    vi.useFakeTimers()
    mocks.runTurn.mockResolvedValue(unattached)
    const id = await workbench()
    await boot()
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    expect(mocks.runTurn).toHaveBeenCalledTimes(RESTART_MAX_ATTEMPTS)
    expect(row(id)).toMatchObject({ runState: 'interrupted', error: RESTART_EXHAUSTED_MESSAGE, restart: { status: 'exhausted' } })
  })

  it('Parar enquanto o acompanhamento não se confirma vence: nada é tentado de novo', async () => {
    vi.useFakeTimers()
    let fail: () => void = () => undefined
    mocks.runTurn.mockImplementationOnce(() => new Promise((resolve) => (fail = () => resolve(unattached))))
    const id = await workbench()
    await boot()
    await vi.advanceTimersByTimeAsync(100)
    await interrupt(id)
    fail()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(row(id)).toMatchObject({ runState: 'interrupted', error: 'Interrompido pelo usuário', restart: null })
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
  })

  it('falha do próprio agente, já lida, continua sendo falha', async () => {
    mocks.probe.mockResolvedValue({ outcome: 'recovered', follow: true, message: null })
    mocks.runTurn.mockResolvedValue({ outcome: 'failed', text: '', message: 'O agente terminou com erro', costUsd: 0, durationMs: 1 })
    const id = await workbench()
    await settled()
    await vi.waitFor(() => expect(row(id)).toMatchObject({ runState: 'failed', error: 'O agente terminou com erro' }))
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
  })

  it('reserva de turno deixada pelo processo anterior: espera vencer e retoma', async () => {
    vi.useFakeTimers()
    const id = await workbench({ turnClaim: { id: 'antiga', at: new Date() } })
    await boot()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(row(id)).toMatchObject({ runState: 'interrupted', restart: { status: 'pending' } })
    expect(mocks.runTurn).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(row(id)).toMatchObject({ runState: 'running', restart: null })
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect(outcomes()).toMatchObject([{ outcome: 'resumed' }])
  })
})

describe('sessão parada aguardando subagente', () => {
  it('OpenCode some ao ler o trabalho em segundo plano: a tentativa seguinte volta a acompanhar, sem reenviar o prompt', async () => {
    vi.useFakeTimers()
    const { probeReconnect } = await vi.importActual<typeof import('@/features/agentic/server/reconnect')>('@/features/agentic/server/reconnect')
    const { runAgentTurn } = await vi.importActual<typeof import('@/features/agentic/server/runner')>('@/features/agentic/server/runner')
    let reads = 0
    // 1ª leitura (consulta) vê o subagente; a 2ª (acompanhamento) cai; depois o OpenCode volta.
    const read = async <T,>(value: T): Promise<T> => (reads === 2 ? Promise.reject(new Error('fetch failed')) : value)
    const prompt = vi.fn()
    const client = {
      session: {
        prompt,
        interrupt: async () => ({}),
        get: async () => ({ id: 'sess', time: { idle: 0 }, location: { directory: '/home/u/app' } }),
        active: async () => ({}),
        list: () => read({ data: [] }),
        inbox: { list: () => read([]) },
        form: { list: async () => [] },
      },
      permission: { list: async () => [] },
      message: { list: async () => ({ data: [] }) },
      experimental: { job: { cancel: vi.fn(), list: () => ((reads += 1), read([{ id: 'j1', kind: 'subagent', status: 'running' }])) } },
      event: {
        subscribe: (opts: { signal: AbortSignal; onActivity?: () => void }) =>
          (async function* () {
            opts.onActivity?.()
            yield { type: 'server.connected', data: {} }
            await new Promise((resolve) => opts.signal.addEventListener('abort', resolve))
          })(),
      },
    }
    const original = vi.mocked(getOpencodeClient).getMockImplementation()
    vi.mocked(getOpencodeClient).mockResolvedValue(client as never)
    mocks.probe.mockImplementation(probeReconnect as never)
    mocks.runTurn.mockImplementation(runAgentTurn as never)
    const id = await workbench()
    await boot()
    await vi.advanceTimersByTimeAsync(100)
    expect(reads).toBe(2)
    expect(row(id)).toMatchObject({ runState: 'interrupted', restart: { status: 'pending' } })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(row(id)).toMatchObject({ runState: 'running', restart: null })
    expect(mocks.publish.mock.calls.map(([, event]) => event)).toContainEqual({ type: 'background', subagents: 1, shells: 0, other: 0 })
    expect(prompt).not.toHaveBeenCalled()
    mocks.active.get(id)?.abort(new Error('fim do teste'))
    await vi.advanceTimersByTimeAsync(1_000)
    vi.mocked(getOpencodeClient).mockImplementation(original!)
  })
})

describe('build da prévia', () => {
  it('comando ainda no host: retoma a leitura do mesmo job', async () => {
    await workbench({ stage: 'building', previewBuild: { method: 'local', port: 4010, docker: null, job: 'build-abc' } })
    await settled()
    await vi.waitFor(() => expect(mocks.runBuild).toHaveBeenCalledTimes(1))
    // Só acompanha: o comando nunca é iniciado de novo na retomada.
    expect(mocks.runBuild.mock.calls[0]![0]).toMatchObject({ jobId: 'build-abc', follow: true })
  })

  it('o resultado só sai do host depois de gravado na mesa', async () => {
    mocks.runBuild.mockResolvedValue({ exitCode: 0, tail: '' })
    const id = await workbench({ stage: 'building', previewBuild: { method: 'local', port: 4010, docker: null, job: 'build-abc' } })
    const saved: unknown[] = []
    mocks.releaseBuild.mockImplementationOnce(async () => saved.push({ ...(row(id).previewBuild as Row) }) > 0)
    await settled()
    await vi.waitFor(() => expect(row(id)).toMatchObject({ stage: 'preview' }))
    expect(mocks.releaseBuild).toHaveBeenCalledWith('build-abc')
    expect(saved).toEqual([expect.objectContaining({ passed: true })])
    expect(saved[0]).not.toHaveProperty('job')
    expect(mocks.runBuild).toHaveBeenCalledTimes(1)
  })

  it('comando que sumiu do host: para com o motivo, sem rodar outro build nem chamar o agente', async () => {
    mocks.runBuild.mockImplementation(async (input: PreviewBuildInput) => {
      input.onFollowing?.()
      return { exitCode: null, tail: 'O comando sumiu do host', outcomeUnknown: true }
    })
    const id = await workbench({ stage: 'building', previewBuild: { method: 'local', port: 4010, docker: null, job: 'build-abc' } })
    await settled()
    await vi.waitFor(() => expect(row(id).runState).toBe('failed'))
    expect(row(id).error).toContain('O comando sumiu do host')
    expect(mocks.runBuild).toHaveBeenCalledTimes(1)
    expect(mocks.runTurn).not.toHaveBeenCalled()
  })

  it('host fora do ar ao reencontrar o comando: tenta de novo com o mesmo job', async () => {
    vi.useFakeTimers()
    mocks.runBuild.mockRejectedValueOnce(new Error('fetch failed'))
    const id = await workbench({ stage: 'building', previewBuild: { method: 'local', port: 4010, docker: null, job: 'build-abc' } })
    await boot()
    await vi.advanceTimersByTimeAsync(100)
    expect(row(id)).toMatchObject({ runState: 'interrupted', restart: { status: 'pending' }, previewBuild: { job: 'build-abc' } })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(row(id).runState).toBe('running')
    expect(mocks.runBuild.mock.calls.map(([input]) => (input as Row).jobId)).toEqual(['build-abc', 'build-abc'])
  })

  describe('job reservado, sem confirmação do host', () => {
    const reserved = { method: 'local', port: 4010, docker: null, job: 'build-abc', jobConfirmed: false }
    /** Host com os jobs em pasta própria; `loseStarts`: o início chega, mas a resposta se perde (canal sem código de saída). */
    const fakeHost = (options: { loseStarts?: number; refuseAfter?: number; jobs?: Record<string, number | null> } = {}) => {
      const jobs = new Map<string, number | null>(Object.entries(options.jobs ?? {}))
      const host = { jobs, starts: [] as string[], runs: [] as string[], cancels: [] as string[], cleanups: [] as string[], lose: options.loseStarts ?? 0 }
      const short: HostRunner = async (command) => {
        const id = /opex\/jobs\/([\w-]+)"/.exec(command)![1]!
        if (command.startsWith('d=')) return { exitCode: 0, output: jobs.has(id) ? `exit=${jobs.get(id) ?? ''}\nsize=0\n---\n` : 'missing=1\n' }
        if (command.startsWith('rm -rf')) host.cleanups.push(id)
        else if (command.includes('kill -TERM')) {
          host.cancels.push(id)
          if (jobs.has(id) || command.startsWith('mkdir')) jobs.set(id, jobs.get(id) ?? 143)
        } else {
          host.starts.push(id)
          if (host.starts.length > (options.refuseAfter ?? Infinity)) return { exitCode: 1, output: 'lock: permissão negada' }
          if (!jobs.has(id)) {
            jobs.set(id, null)
            host.runs.push(id)
          }
          if (host.lose-- > 0) return { exitCode: null, output: '' }
          return { exitCode: 0, output: 'started' }
        }
        return { exitCode: 0, output: '' }
      }
      const runner: HostRunner = (command, timeoutMs = 1_000, { jobId, ...rest } = {}) => runDetached(short, command, { ...rest, id: jobId, timeoutMs })
      mocks.runBuild.mockImplementation((input: PreviewBuildInput) => realBuild.runPreviewBuild(input, runner))
      return host
    }
    const build = (id: string) => row(id).previewBuild as Row
    // Carregado antes: a importação não anda com o relógio simulado.
    let realBuild: typeof import('@/features/agentic/server/preview-build')
    beforeAll(async () => void (realBuild = await vi.importActual('@/features/agentic/server/preview-build')))

    beforeEach(() => void vi.useFakeTimers())
    // Encerra o acompanhamento que ficou rodando.
    afterEach(async () => {
      for (const controller of mocks.active.values()) controller.abort(new Error('fim do teste'))
      await vi.advanceTimersByTimeAsync(20_000)
    })

    it('o Opex caiu antes de o comando chegar ao host: inicia agora, com o mesmo job, e marca a confirmação', async () => {
      const host = fakeHost()
      const id = await workbench({ stage: 'building', previewBuild: reserved })
      await boot()
      await vi.advanceTimersByTimeAsync(100)
      expect(host.runs).toEqual(['build-abc'])
      expect(row(id)).toMatchObject({ runState: 'running', restart: null, previewBuild: { job: 'build-abc', jobConfirmed: true } })
      expect(mocks.runTurn).not.toHaveBeenCalled()
      host.jobs.set('build-abc', 0)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(row(id)).toMatchObject({ stage: 'preview', runState: 'idle' })
      expect(build(id)).not.toHaveProperty('job')
      expect(build(id)).not.toHaveProperty('jobConfirmed')
      expect(mocks.releaseBuild).toHaveBeenCalledWith('build-abc')
    })

    it.each([['ainda rodando', null], ['já terminado', 0]])('o comando chegou ao host antes da queda (%s): reencontra o mesmo, sem rodar outro', async (_name, exit) => {
      const host = fakeHost({ jobs: { 'build-abc': exit } })
      const id = await workbench({ stage: 'building', previewBuild: reserved })
      await boot()
      await vi.advanceTimersByTimeAsync(100)
      host.jobs.set('build-abc', 0)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(row(id)).toMatchObject({ stage: 'preview' })
      expect(host.runs).toEqual([])
    })

    it('job confirmado cuja pasta sumiu: não roda de novo e mantém a referência', async () => {
      const host = fakeHost()
      const id = await workbench({ stage: 'building', previewBuild: { ...reserved, jobConfirmed: true } })
      await boot()
      await vi.advanceTimersByTimeAsync(2_000)
      expect(host.starts).toEqual([])
      expect(host.cleanups).toEqual([])
      expect(row(id)).toMatchObject({ runState: 'failed', previewBuild: { job: 'build-abc' } })
    })

    it('resposta do início perdida: preserva o job, não chama o agente e a tentativa seguinte reencontra o mesmo build', async () => {
      const host = fakeHost({ loseStarts: 3 })
      const id = await workbench({ stage: 'building', previewBuild: reserved })
      await boot()
      await vi.advanceTimersByTimeAsync(4_500)
      expect(row(id)).toMatchObject({ runState: 'interrupted', restart: { status: 'pending' }, previewBuild: reserved })
      expect(host.cleanups).toEqual([])
      await vi.advanceTimersByTimeAsync(6_000)
      expect(row(id)).toMatchObject({ runState: 'running', restart: null, previewBuild: { job: 'build-abc', jobConfirmed: true } })
      expect(new Set(host.starts)).toEqual(new Set(['build-abc']))
      expect(host.runs).toEqual(['build-abc'])
      expect(mocks.runTurn).not.toHaveBeenCalled()
    })

    it.each([
      ['na mesma tentativa', { loseStarts: 1, refuseAfter: 1 }],
      ['do envio de antes da queda', { refuseAfter: 0 }],
    ])('recusa do reenvio com o início incerto %s: mantém o job e não chama o agente', async (_name, options) => {
      const host = fakeHost(options)
      const id = await workbench({ stage: 'building', previewBuild: reserved })
      await boot()
      await vi.advanceTimersByTimeAsync(4_500)
      expect(host.starts).toHaveLength(3)
      expect(row(id)).toMatchObject({ stage: 'building', runState: 'interrupted', restart: { status: 'pending' }, previewBuild: reserved })
      expect(host.cleanups).toEqual([])
      expect(mocks.runTurn).not.toHaveBeenCalled()
    })

    it('build novo sem confirmação do host: para com o motivo e o job reservado, sem pedir correção nem rodar outro', async () => {
      const host = fakeHost({ loseStarts: 10 })
      // O agente terminou a correção durante a queda: o app roda o build de novo, num job novo.
      mocks.probe.mockResolvedValue({ outcome: 'recovered', follow: true, message: null })
      mocks.runTurn.mockResolvedValue(succeeded('```json\n{"ok": true}\n```'))
      const id = await workbench({ stage: 'building', previewBuild: { method: 'local', port: 4010, docker: null } })
      await boot()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(row(id)).toMatchObject({ runState: 'failed', previewBuild: { job: host.runs[0], jobConfirmed: false } })
      expect(row(id).error).toContain('não confirmou')
      expect(host.runs).toHaveLength(1)
      expect(host.cleanups).toEqual([])
      expect(mocks.runTurn).toHaveBeenCalledTimes(1)
      // Reconectar confere o mesmo build.
      host.lose = 0
      await reconnect(id)
      expect(row(id).runState).toBe('running')
      expect(host.runs).toHaveLength(1)
    })

    it('OpenCode fora do ar antes do envio: a reserva continua intacta para a tentativa seguinte', async () => {
      const host = fakeHost()
      mocks.probe.mockResolvedValueOnce({ outcome: 'transient', follow: false, message: null })
      const id = await workbench({ stage: 'building', previewBuild: reserved })
      await boot()
      await vi.advanceTimersByTimeAsync(100)
      expect(host.starts).toEqual([])
      expect(row(id)).toMatchObject({ runState: 'interrupted', restart: { status: 'pending' }, previewBuild: reserved })
      await vi.advanceTimersByTimeAsync(5_000)
      expect(host.runs).toEqual(['build-abc'])
    })

    describe('Parar durante a sondagem', () => {
      const stopDuringProbe = async () => {
        let answer: (value: unknown) => void = () => undefined
        mocks.probe.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
        const id = await workbench({ stage: 'building', previewBuild: reserved })
        await boot()
        await vi.advanceTimersByTimeAsync(100)
        expect(mocks.probe).toHaveBeenCalledTimes(1)
        return { id, answer: () => answer({ outcome: 'attached', follow: true, message: null }) }
      }

      it('nenhum comando de início chega ao host', async () => {
        const host = fakeHost()
        const { id, answer } = await stopDuringProbe()
        await interrupt(id)
        answer()
        await vi.advanceTimersByTimeAsync(30_000)
        expect(host.starts).toEqual([])
        expect(row(id)).toMatchObject({ runState: 'interrupted', error: 'Interrompido pelo usuário', restart: null })
        expect(mocks.runTurn).not.toHaveBeenCalled()
      })

      it('vale desde a gravação da intenção, antes de o turno ser abortado', async () => {
        const host = fakeHost()
        const { id, answer } = await stopDuringProbe()
        // O OpenCode demora a interromper a sessão: o turno só é abortado depois disso.
        let interrupted: () => void = () => undefined
        mocks.interrupt.mockImplementationOnce(() => new Promise<undefined>((resolve) => (interrupted = () => resolve(undefined))))
        const stop = interrupt(id)
        await vi.advanceTimersByTimeAsync(10)
        expect(mocks.active.get(id)!.signal.aborted).toBe(false)
        answer()
        await vi.advanceTimersByTimeAsync(5_000)
        interrupted()
        await stop
        expect(host.starts).toEqual([])
        expect(row(id)).toMatchObject({ runState: 'interrupted', error: 'Interrompido pelo usuário' })
      })

      it('vale também para o Parar gravado logo depois de o turno começar', async () => {
        const host = fakeHost()
        const id = await workbench({ stage: 'building', previewBuild: reserved })
        let stopped = false
        mocks.publishAgentic.mockImplementation(async () => {
          if (stopped || !mocks.active.has(id) || row(id).runState !== 'running') return
          stopped = true
          await AgenticWorkbench.updateOne({ _id: id }, { $set: { stopRequestedAt: new Date() } })
        })
        await boot()
        await vi.advanceTimersByTimeAsync(5_000)
        mocks.publishAgentic.mockImplementation(async () => undefined)
        expect(stopped).toBe(true)
        expect(host.starts).toEqual([])
        expect(row(id).runState).toBe('interrupted')
      })

      it('o comando que já tinha chegado ao host antes da queda é encerrado', async () => {
        const host = fakeHost({ jobs: { 'build-abc': null } })
        const { id, answer } = await stopDuringProbe()
        await interrupt(id)
        answer()
        await vi.advanceTimersByTimeAsync(5_000)
        expect(host.starts).toEqual([])
        expect(host.cancels).toContain('build-abc')
        expect(host.jobs.get('build-abc')).toBe(143)
        expect(row(id).runState).toBe('interrupted')
      })
    })
  })

  it('o build passa na frente das outras mesas, mesmo com todas as posições disputadas', async () => {
    const release: (() => void)[] = []
    mocks.probe.mockImplementation(() => new Promise((resolve) => release.push(() => resolve({ outcome: 'nothing', follow: false, message: 'Nada em andamento' }))))
    for (let index = 0; index < 3; index++) await workbench()
    await workbench({ stage: 'building', previewBuild: { method: 'local', port: 4010, docker: null, job: 'build-abc' } })
    await boot()
    // As outras três ficam presas na consulta: sem a prioridade, o build não teria posição livre.
    await vi.waitFor(() => expect(mocks.runBuild).toHaveBeenCalledTimes(1))
    mocks.probe.mockResolvedValue({ outcome: 'nothing', follow: false, message: 'Nada em andamento' })
    await vi.waitFor(() => expect(release).toHaveLength(3))
    release.forEach((resolve) => resolve())
    await recovered()
  })

  it('build que passou antes do teste de saúde: segue direto para ele, sem rodar de novo', async () => {
    const id = await workbench({ stage: 'building', previewBuild: { method: 'local', port: 4010, docker: null, passed: true } })
    await settled()
    await vi.waitFor(() => expect(row(id)).toMatchObject({ stage: 'preview', runState: 'idle' }))
    expect(mocks.waitPreview).toHaveBeenCalledTimes(1)
    expect(mocks.runBuild).not.toHaveBeenCalled()
    expect(mocks.runTurn).not.toHaveBeenCalled()
    expect(row(id).previewBuild).not.toHaveProperty('passed')
  })

  it('build que não tem o que retomar libera a fila de builds', async () => {
    mocks.probe.mockResolvedValue({ outcome: 'nothing', follow: false, message: 'Nada em andamento' })
    await workbench({ stage: 'building', previewBuild: { method: 'local', port: 4010, docker: null } })
    await settled()
    expect(mocks.pumpBuild).toHaveBeenCalled()
  })
})

describe('rodadas do Sentinela e do Adversário', () => {
  it.each([
    ['plan_triage', 'triage', 'failOrphans'],
    ['adversarial_review', 'round', 'failReviews'],
  ] as const)('%s: encerra a rodada órfã e refaz uma única vez', async (stage, run, fail) => {
    mocks[run].mockImplementation(working)
    const id = await workbench({ stage })
    await settled()
    await vi.waitFor(() => expect(mocks[run]).toHaveBeenCalledTimes(1))
    expect(mocks[run].mock.calls[0]![0]).toMatchObject({ resumeSince: STEP_AT })
    expect(mocks[fail]).toHaveBeenCalledWith(id, expect.any(String), expect.any(Date))
    expect(row(id)).toMatchObject({ stage, runState: 'running', restartRedo: { stage } })
    expect(mocks.probe).not.toHaveBeenCalled()
  })

  it('a rodada refeita que cai de novo não é refeita outra vez', async () => {
    const id = await workbench({ stage: 'adversarial_review', restartRedo: { stage: 'adversarial_review' } })
    await settled()
    expect(mocks.round).not.toHaveBeenCalled()
    expect(row(id)).toMatchObject({ runState: 'interrupted', error: RESTART_REDO_FAILED_MESSAGE, restart: null })
  })

  it.each([
    ['adversarial_review', 'round', 'savedReview'],
    ['plan_triage', 'triage', 'savedTriage'],
    ['sentinel_review', 'review', 'savedDeviations'],
  ] as const)('%s refeita que terminou antes do segundo reinício: aplica o resultado gravado', async (stage, run, saved) => {
    mocks[saved].mockResolvedValue(true)
    mocks[run].mockImplementation(working)
    const id = await workbench({ stage, restartRedo: { stage } })
    await settled()
    await vi.waitFor(() => expect(mocks[run]).toHaveBeenCalledTimes(1))
    // O início da etapa é o mesmo: é por ele que a rodada encontra o resultado, mesmo num terceiro reinício.
    expect(mocks[run].mock.calls[0]![0]).toMatchObject({ resumeSince: STEP_AT })
    expect(row(id)).toMatchObject({ runState: 'running', stepStartedAt: STEP_AT, restartRedo: { stage } })
  })

  it('não abre outra rodada enquanto a órfã não for encerrada', async () => {
    mocks.failReviews.mockRejectedValueOnce(new Error('mongo fora')).mockRejectedValueOnce(new Error('mongo fora'))
    const id = await workbench({ stage: 'adversarial_review' })
    await boot()
    await vi.waitFor(() => expect(mocks.failReviews).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(mocks.log.info.mock.calls.some(([data]) => (data as Row).delayMs === 5_000)).toBe(true))
    expect(mocks.round).not.toHaveBeenCalled()
    expect(restartOf(id)).toBe('pending')
  })
})

describe('prévia do Opex e desenvolvimento', () => {
  it('a prévia não retoma e a leitura não altera a mesa da produção', async () => {
    vi.stubEnv('OPEX_PREVIEW', '1')
    const viva = await workbench()
    const parada = await workbench({ heartbeatAt: new Date(Date.now() - 600_000) })
    const before = structuredClone(model.docs)
    startRestartRecovery()
    expect(restartStore().sweep).toBeNull()
    expect((await getWorkbench(viva)).runState).toBe('running')
    expect((await getWorkbench(parada)).runState).toBe('interrupted')
    expect(model.docs).toEqual(before)
  })

  it('Parar pela prévia grava a interrupção e interrompe o agente', async () => {
    vi.stubEnv('OPEX_PREVIEW', '1')
    const id = await workbench()
    await interrupt(id)
    expect(row(id).runState).toBe('interrupted')
    expect(mocks.interrupt).toHaveBeenCalledWith({ sessionID: row(id).sessionId })
  })

  it('a produção não toca no turno vivo de uma prévia', async () => {
    const id = await workbench({ runOwner: { id: 'previa', preview: true } })
    await settled()
    expect(row(id)).toMatchObject({ runState: 'running', runOwner: { id: 'previa', preview: true } })
    expect(mocks.probe).not.toHaveBeenCalled()
  })

  it('em desenvolvimento a leitura interrompe como antes e nada é retomado', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const id = await workbench()
    startRestartRecovery()
    expect(restartStore().sweep).toBeNull()
    const dto = await getWorkbench(id)
    expect(dto.runState).toBe('interrupted')
    expect(dto.error).toContain('A execução foi perdida neste app')
    expect(mocks.probe).not.toHaveBeenCalled()
  })
})
