import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Agente Sentinela no fluxo da mesa (OPE-232): triagem do plano (D1), guarda do Implementar (D7), conferência
 * de desvios antes do Adversário/prévia, "Aprovar e seguir" e "Enviar decisões ao planejador" (D10), falha que
 * nunca trava a mesa e o fluxo idêntico ao anterior com o Sentinela desligado.
 */

const mocks = vi.hoisted(() => ({
  publish: vi.fn(),
  loadCentral: vi.fn(),
  runTurn: vi.fn(),
  getTask: vi.fn(),
  settings: vi.fn(),
  shell: vi.fn(async () => ({ exitCode: 0, stdout: '', stderr: '' })),
  /** OPE-248: a execução (`triage` | `review`) se aplica à central? Sem override, as duas. */
  applies: vi.fn<(execution?: string) => Promise<boolean>>(async () => true),
  executionFor: vi.fn(),
  executions: vi.fn(),
  triage: vi.fn(),
  review: vi.fn(),
  approve: vi.fn(),
  implementBlock: vi.fn(async () => null as { code: string; message: string } | null),
  prepareApply: vi.fn(),
  prepareReplan: vi.fn(),
  restoreTriage: vi.fn(async () => undefined),
  restoreReview: vi.fn(async () => undefined),
  restoreForCancelledWait: vi.fn(async () => undefined),
  clearPending: vi.fn(async () => undefined),
  failOrphans: vi.fn(async () => undefined),
  humanReview: vi.fn(async () => [] as unknown[]),
  humanReviewSection: vi.fn(() => ''),
  adversaryApplies: vi.fn(async () => false),
  round: vi.fn(),
  audit: vi.fn(async () => undefined),
  summary: vi.fn(async (_id: string, executions: { triage: boolean; review: boolean }) => ({ applies: executions.triage || executions.review, executions, triage: null as unknown, review: null })),
}))

vi.mock('@/features/agentic/server/workbench-context', () => ({ syncWorkbenchContext: vi.fn(async () => ({ header: '', fallback: null, mcp: false })) }))
vi.mock('@/features/agent-metrics/server/record', () => ({ recordWorkbenchEvent: vi.fn(async () => undefined), recordPrReviewReplanned: vi.fn(async () => undefined), recordAgentEvent: vi.fn(), recordAgentRun: vi.fn() }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.audit, AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR', CRIAR: 'CRIAR', APROVAR: 'APROVAR' } }))
vi.mock('@/features/local-docker/server/active', () => ({ isBuilderMachineActive: async () => false }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client', () => ({
  runOpencodeShell: mocks.shell,
  getOpencodeClient: vi.fn(async () => ({
    session: {
      get: async () => ({ id: 'sess-1', location: { directory: '/home/u/app/worktrees/opx-1' } }),
      create: async () => ({ id: 'sess-1', location: { directory: '/home/u/app' } }),
    },
  })),
}))
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  const workbench = memoryModel()
  const baseCreate = workbench.create
  workbench.create = (doc: Record<string, unknown>) => baseCreate({ startedAt: new Date(), ...doc })
  return { AgenticWorkbench: workbench, AgenticCentral: memoryModel(), AgenticEvent: memoryModel(), AgenticBuild: memoryModel() }
})
vi.mock('@/features/agentic/server/centrals', () => ({ loadCentral: mocks.loadCentral, repoForProject: vi.fn(async () => null), publishAgentic: vi.fn(async () => undefined), entryColumnForProject: vi.fn(async () => null) }))
vi.mock('@/features/agentic/server/hub', () => ({
  prepareHub: vi.fn(),
  publishWorkbenchEvent: mocks.publish,
  isWorkbenchActive: vi.fn(() => false),
  tryMarkWorkbenchActive: vi.fn(() => true),
  clearWorkbenchActive: vi.fn(),
  abortWorkbenchRun: vi.fn(),
  dropWorkbenchEvents: vi.fn(),
  flushWorkbenchEvents: vi.fn(async () => undefined),
  subscribeWorkbench: vi.fn(),
  listWorkbenchEvents: vi.fn(),
}))
vi.mock('@/features/agentic/server/log', () => ({ centralLogger: () => ({ info: vi.fn(), step: vi.fn(), success: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))
vi.mock('@/features/agentic/server/ports', () => ({ releasePreviewPort: vi.fn(async () => undefined), allocatePreviewPort: vi.fn(async () => 4010), waitForPreview: vi.fn(async () => true) }))
vi.mock('@/features/agentic/server/timer-sync', () => ({ syncWorkbenchTimer: vi.fn(async () => undefined), accumulateWorkPeriodUsage: vi.fn(), closeOrphanWorkPeriods: vi.fn(async () => 0) }))
vi.mock('@/features/agentic/server/session-cleanup', () => ({ deleteWorkbenchSession: vi.fn(async () => true), flushPendingSessionDeletions: vi.fn(async () => undefined) }))
vi.mock('@/features/agentic/server/queue', () => ({ pumpCentralQueue: vi.fn(async () => undefined) }))
vi.mock('@/features/agentic/server/build-queue', () => ({ buildQueuePosition: vi.fn(async () => null), buildQueuePositions: vi.fn(async () => new Map()), pumpBuildQueue: vi.fn() }))
vi.mock('@/features/agentic/server/settings', () => ({ loadAgenticSettings: mocks.settings, agenticAvailability: vi.fn(async () => ({ available: true, reason: null })) }))
vi.mock('@/features/agentic/server/runner', () => ({ runAgentTurn: mocks.runTurn }))
vi.mock('@/features/agentic/server/preview-build', () => ({ runPreviewBuild: vi.fn(async () => ({ exitCode: 0, tail: '' })), releasePreviewBuild: vi.fn(async () => undefined) }))
vi.mock('@/features/tasks/server/service', () => ({ getTask: mocks.getTask, moveTask: vi.fn(async () => undefined) }))
vi.mock('@/features/ai/task-context-prompt', () => ({ buildTaskContextPrompt: vi.fn(() => 'tarefa') }))
vi.mock('@/features/adversarial-agent/server/workflow-hook', () => ({
  adversaryApplies: mocks.adversaryApplies,
  adversaryAgent: vi.fn(async () => null),
  runAdversaryRound: mocks.round,
  prepareUserFix: vi.fn(),
  recordSkip: vi.fn(),
  recordRerun: vi.fn(),
  restoreAwaiting: vi.fn(),
  failOrphanReviews: vi.fn(async () => undefined),
  removeWorkbenchReviewSessions: vi.fn(async () => undefined),
  mentorOnDone: vi.fn(async () => null),
}))
vi.mock('@/features/sentinel-agent/server/workflow-hook', () => ({
  sentinelApplies: mocks.applies,
  sentinelExecutionFor: mocks.executionFor,
  sentinelExecutionsFor: mocks.executions,
  runPlanTriage: mocks.triage,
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

import { AgenticWorkbench } from '@/lib/db/models/Agentic'
import { DEFAULT_AGENTIC_SETTINGS, defaultCentralConfig } from '@/features/agentic/schemas'
import { DEFAULT_SENTINEL_POLICY, DEFAULT_SENTINEL_SETTINGS, type SentinelSettings } from '@/features/sentinel-agent/schemas'
import { executionRunSettings, runPolicy } from '@/features/sentinel-agent/policy'
import { syncWorkbenchTimer } from '@/features/agentic/server/timer-sync'
import { cancelWait, generatePlan, revisePlan, getWorkbench, implement, retry, sentinelApply, sentinelApprove, sentinelReplan, sentinelRetriage, sentinelSkip, setWorkbenchStage } from '@/features/agentic/server/workflow'
import { workbenchActions } from '@/features/agentic/logic'

const model = AgenticWorkbench as unknown as { docs: Record<string, unknown>[]; create: (doc: Record<string, unknown>) => Promise<{ _id: string }> }

const PLAN = '# Plano\n\n1. Criar a rota\n2. Criar a tela\n3. Testes'
const ready = (execution: 'triage' | 'review', settings: SentinelSettings = DEFAULT_SENTINEL_SETTINGS) => ({ status: 'ready', run: executionRunSettings(settings, execution), policy: runPolicy(settings.defaults, execution), settings, central: settings.defaults })
const counts = (total: number, pending = 0) => ({ total, decided: total - pending, pending, differs: 0 })
const devCounts = { hunks: 2, deviations: 1, flagged: 0, pending: 1, kept: 0, changed: 0 }

const workbench = (overrides: Record<string, unknown> = {}) =>
  model.create({
    centralId: 'c1',
    taskId: 't1',
    taskCode: 'OPX-1',
    taskTitle: 'Exportar CSV',
    stage: 'plan_review',
    runState: 'idle',
    sessionId: 'sess-1',
    sessionDirectory: '/home/u/app',
    branch: 'feat/opx-1',
    worktreePath: '/home/u/app/worktrees/opx-1',
    composeProject: 'app-opx-1',
    agenticFlow: 'preview',
    pr: null,
    plans: [{ version: 1, text: PLAN, feedback: null, createdAt: new Date() }],
    pendingSessionDeletions: [],
    startedAt: new Date(),
    ...overrides,
  })

const succeeded = (text: string) => ({ outcome: 'succeeded', text, message: null, costUsd: 0, durationMs: 1 })
const doc = () => model.docs[0]!
const waitFor = (expected: string, runState = 'idle') => vi.waitFor(() => expect([doc().stage, doc().runState]).toEqual([expected, runState]))
const stages = () => mocks.runTurn.mock.calls.map(([, request]) => request.stage)

beforeEach(() => {
  vi.clearAllMocks()
  model.docs.length = 0
  mocks.applies.mockResolvedValue(true)
  mocks.executionFor.mockImplementation(async (_central: string, execution: 'triage' | 'review') => ((await mocks.applies(execution)) ? ready(execution) : { status: 'off' }))
  mocks.executions.mockImplementation(async () => ({ triage: await mocks.applies('triage'), review: await mocks.applies('review') }))
  mocks.adversaryApplies.mockResolvedValue(false)
  mocks.implementBlock.mockResolvedValue(null)
  mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: defaultCentralConfig('/home/u/app') })
  mocks.settings.mockResolvedValue({ settings: DEFAULT_AGENTIC_SETTINGS })
  mocks.getTask.mockResolvedValue({ id: 't1', code: 'OPX-1', title: 'Exportar CSV' })
  mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string }) => succeeded(request.stage === 'planning' ? PLAN : 'Implementado.'))
  mocks.review.mockResolvedValue({ kind: 'proceed', reviewId: 'r1', counts: { ...devCounts, deviations: 0, pending: 0 }, headSha: 'abc', message: null })
  mocks.summary.mockImplementation(async (_id: string, executions: { triage: boolean; review: boolean }) => ({ applies: executions.triage || executions.review, executions, triage: null, review: null }))
})

/** Eventos publicados na Saída da IA, em ordem (`tipo` ou `tipo:mensagem`). */
const published = () => mocks.publish.mock.calls.map(([, event]) => event as { type: string; message?: string; stage?: string; outcome?: string; text?: string; costUsd?: number })
const failedTriage = (planVersion = 1) => ({ applies: true, executions: { triage: true, review: true }, triage: { id: 'tr1', planVersion, state: 'failed', outcome: 'failed', total: 0, pending: 0, differs: 0 }, review: null })

describe('OPE-235: saída ao vivo do Sentinela na Saída da IA', () => {
  it('triagem: turno → texto ao vivo → fim do turno (com stage e custo) → aviso → cards', async () => {
    mocks.triage.mockImplementation(async (input: { onText: (text: string) => void }) => {
      input.onText('{"items":[]}')
      return { kind: 'review', triageId: 'tr1', counts: counts(2, 1), message: '2 decisões', costUsd: 0.03 }
    })
    const withWriter = { ...DEFAULT_SENTINEL_SETTINGS, triage: { ...DEFAULT_SENTINEL_SETTINGS.triage, writer: { provider: 'anthropic' as const, model: 'claude-haiku', variant: null, fallbacks: [] } } }
    mocks.executionFor.mockImplementation(async (_central: string, execution: 'triage' | 'review') => ready(execution, withWriter))
    const wb = await workbench({ stage: 'spec_ready', plans: [] })
    await generatePlan(wb._id)
    await waitFor('plan_review')
    const events = published()
    const at = (test: (event: ReturnType<typeof published>[number]) => boolean) => events.findIndex(test)
    const turn = at((event) => event.type === 'turn' && event.stage === 'plan_triage')
    const text = at((event) => event.type === 'text' && event.text === '{"items":[]}')
    const end = at((event) => event.type === 'turn-end' && event.stage === 'plan_triage')
    const notice = at((event) => event.type === 'notice' && event.message === '2 decisões')
    const cards = at((event) => event.type === 'sentinel-triage')
    expect(turn).toBeGreaterThanOrEqual(0)
    expect([turn < text, text < end, end < notice, notice < cards]).toEqual([true, true, true, true])
    expect(events[turn]).toMatchObject({ title: 'Agente Sentinela · triagem do plano v1', agent: 'Agente Sentinela', model: 'anthropic/claude-haiku' })
    expect(events[end]).toMatchObject({ outcome: 'succeeded', costUsd: 0.03, message: null })
  })

  it('triagem que falha fecha o turno como "failed" (o motivo fica no aviso)', async () => {
    mocks.triage.mockResolvedValue({ kind: 'failed', triageId: 'tr1', message: 'O Agente Sentinela não conseguiu fazer a triagem' })
    const wb = await workbench({ stage: 'spec_ready', plans: [] })
    await generatePlan(wb._id)
    await waitFor('plan_review')
    expect(published().find((event) => event.type === 'turn-end' && event.stage === 'plan_triage')).toMatchObject({ outcome: 'failed', message: 'falhou' })
  })

  it('conferência: turno e fim do turno com stage, texto ao vivo e o card de desvios depois', async () => {
    mocks.review.mockImplementation(async (input: { onText: (text: string) => void; onStart?: (id: string) => void }) => {
      input.onStart?.('r1')
      input.onText('Diff lido')
      return { kind: 'blocked', reviewId: 'r1', counts: devCounts, headSha: 'abc', message: 'desvios', costUsd: 0.01 }
    })
    const wb = await workbench()
    await implement(wb._id)
    await waitFor('sentinel_blocked')
    const events = published()
    const turn = events.findIndex((event) => event.type === 'turn' && event.stage === 'sentinel_review')
    const end = events.findIndex((event) => event.type === 'turn-end' && event.stage === 'sentinel_review')
    const text = events.findIndex((event) => event.type === 'text' && event.text === 'Diff lido')
    const starts = events.flatMap((event, index) => (event.type === 'sentinel-deviations' && event.running ? [index] : []))
    const cards = events.findIndex((event) => event.type === 'sentinel-deviations' && !event.running)
    expect(events[turn]).toMatchObject({ title: 'Agente Sentinela · conferência de desvios' })
    expect(text).toBeGreaterThan(turn)
    expect([turn < end, end < cards]).toEqual([true, true])
    expect(events[end]).toMatchObject({ outcome: 'succeeded', costUsd: 0.01 })
    // OPE-249 (F1): o card curto entra no início da rodada (em carregamento, antes do texto) e fecha com a contagem.
    expect(starts).toHaveLength(1)
    expect(events[starts[0]!]).toMatchObject({ reviewId: 'r1', running: true })
    expect(starts[0]!).toBeLessThan(text)
    expect(events[cards]).toMatchObject({ reviewId: 'r1', deviations: devCounts.deviations })
  })

  it('OPE-249 (F1): conferência que falhou fecha o card aberto no início (não fica em carregamento)', async () => {
    mocks.review.mockImplementation(async (input: { onStart?: (id: string) => void }) => {
      input.onStart?.('r9')
      return { kind: 'failed', reviewId: 'r9', headSha: null, message: 'O Agente Sentinela não conseguiu conferir os desvios' }
    })
    const wb = await workbench()
    await implement(wb._id)
    await vi.waitFor(() => expect(published().filter((event) => event.type === 'sentinel-deviations' && !event.running)).toHaveLength(1))
    expect(published().find((event) => event.type === 'sentinel-deviations' && !event.running)).toMatchObject({ reviewId: 'r9', deviations: 0, failed: true })
  })
})

describe('OPE-235: "Tentar a triagem novamente" (sentinel-retriage)', () => {
  it('a ação existe em Plano pronto e não fora dele', () => {
    expect(workbenchActions('plan_review', 'idle', false)).toContain('sentinel-retriage')
    expect(workbenchActions('implementing', 'running', false)).not.toContain('sentinel-retriage')
  })

  it('triagem da versão vigente falhou: refaz a triagem dessa versão e audita', async () => {
    mocks.summary.mockResolvedValue(failedTriage())
    mocks.triage.mockResolvedValue({ kind: 'review', triageId: 'tr2', counts: counts(1, 1), message: '1 decisão' })
    const wb = await workbench()
    await sentinelRetriage(wb._id)
    await waitFor('plan_review')
    expect(mocks.triage).toHaveBeenCalledWith(expect.objectContaining({ planVersion: 1, planText: PLAN }))
    expect(published()).toContainEqual(expect.objectContaining({ type: 'user', text: 'Tentar a triagem do Agente Sentinela novamente' }))
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ acao: 'ATUALIZAR', depois: expect.objectContaining({ agenteSentinela: 'triagem refeita', plano: 'v1' }) }))
  })

  it('triagem concluída, de versão anterior ou Sentinela desligado: 409 sem lançar turno', async () => {
    const wb = await workbench()
    for (const summary of [{ ...failedTriage(), triage: { ...failedTriage().triage, state: 'done' } }, failedTriage(0), { ...failedTriage(), applies: false, executions: { triage: false, review: false } }, { ...failedTriage(), executions: { triage: false, review: true } }]) {
      mocks.summary.mockResolvedValueOnce(summary)
      await expect(sentinelRetriage(wb._id)).rejects.toMatchObject({ status: 409, code: 'SENTINEL_NOTHING_TO_RETRIAGE' })
    }
    expect(mocks.triage).not.toHaveBeenCalled()
    expect(doc().stage).toBe('plan_review')
  })

  it('fora de Plano pronto a guarda da ação recusa', async () => {
    mocks.summary.mockResolvedValue(failedTriage())
    const wb = await workbench({ stage: 'preview' })
    await expect(sentinelRetriage(wb._id)).rejects.toMatchObject({ status: 409, code: 'WORKBENCH_INVALID_STATE' })
    expect(mocks.triage).not.toHaveBeenCalled()
  })

  it('no limite da central aguarda vaga; cancelar a espera volta a Plano pronto com a ação disponível', async () => {
    mocks.summary.mockResolvedValue(failedTriage())
    const wb = await workbench()
    for (const code of ['OPX-8', 'OPX-9']) await workbench({ taskId: code, taskCode: code, stage: 'implementing', runState: 'running' })
    await sentinelRetriage(wb._id)
    expect(doc().pendingTurn).toMatchObject({ action: 'sentinel-retriage', stage: 'plan_triage', fromStage: 'plan_review' })
    await cancelWait(wb._id)
    expect(doc()).toMatchObject({ stage: 'plan_review', pendingTurn: null })
    expect(mocks.triage).not.toHaveBeenCalled()
    expect(mocks.restoreTriage).not.toHaveBeenCalled()
    const dto = await getWorkbench(wb._id)
    expect(dto.slotQueue).toBeNull()
    expect(workbenchActions(dto.stage, dto.runState, false, true, Boolean(dto.slotQueue))).toContain('sentinel-retriage')
  })
})

describe('D1: triagem do plano como etapa própria', () => {
  it('o plano pronto passa pela triagem e, com decisões, para em "Plano pronto"', async () => {
    mocks.triage.mockResolvedValue({ kind: 'review', triageId: 'tr1', counts: counts(2, 1), message: '2 decisões' })
    const wb = await workbench({ stage: 'refining', plans: [] })
    model.docs[0]!.stage = 'spec_ready'
    await generatePlan(wb._id)
    await waitFor('plan_review')
    expect(mocks.triage).toHaveBeenCalledWith(expect.objectContaining({ planVersion: 1, planText: PLAN, autoImplement: false }))
    expect(stages()).toEqual(['planning'])
    expect(mocks.publish).toHaveBeenCalledWith(wb._id, expect.objectContaining({ type: 'sentinel-triage', triageId: 'tr1', total: 2, pending: 1 }))
    // O aviso vem ANTES dos cards e aponta para eles (revisão da prévia).
    const types = mocks.publish.mock.calls.map(([, event]) => (event as { type: string; message?: string }).type + ':' + ((event as { message?: string }).message ?? ''))
    expect(types.indexOf('notice:2 decisões')).toBeLessThan(types.findIndex((entry) => entry.startsWith('sentinel-triage')))
  })

  it('D11: um segundo fechamento do mesmo turno (plano já gravado) não duplica a versão nem dispara outra triagem', async () => {
    mocks.triage.mockResolvedValue({ kind: 'review', triageId: 'tr1', counts: counts(1), message: 'ok' })
    const wb = await workbench({ stage: 'spec_ready', plans: [] })
    // Outra instância (mesmo banco) grava o plano deste turno antes deste fechamento.
    mocks.runTurn.mockImplementationOnce(async () => {
      // Troca o array (o documento carregado no início do turno fica com a lista antiga, como no Mongo).
      doc().plans = [...(doc().plans as unknown[]), { version: 1, text: PLAN, feedback: null, createdAt: new Date() }]
      return succeeded(PLAN)
    })
    await generatePlan(wb._id)
    await vi.waitFor(() => expect(mocks.runTurn).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(doc().plans).toHaveLength(1)
    expect(mocks.triage).not.toHaveBeenCalled()
  })

  it('sem decisões e com aprovação automática: implementa sozinho (aprovado pelo Agente Sentinela)', async () => {
    mocks.triage.mockResolvedValue({ kind: 'implement', triageId: 'tr1', counts: counts(0), message: 'nada' })
    const wb = await workbench({ stage: 'spec_ready', plans: [] })
    await generatePlan(wb._id)
    await waitFor('build_queued')
    expect(stages()).toEqual(['planning', 'implementing'])
    expect(doc().approvedPlanVersion).toBe(1)
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ acao: 'APROVAR', depois: expect.objectContaining({ aprovadoPor: 'Agente Sentinela' }) }))
  })

  it('falha do Sentinela nunca trava a mesa: segue para "Plano pronto" com aviso', async () => {
    mocks.triage.mockResolvedValue({ kind: 'failed', triageId: 'tr1', message: 'O Agente Sentinela não conseguiu fazer a triagem' })
    const wb = await workbench({ stage: 'spec_ready', plans: [] })
    await generatePlan(wb._id)
    await waitFor('plan_review')
    expect(mocks.publish).toHaveBeenCalledWith(wb._id, expect.objectContaining({ type: 'notice', level: 'warn' }))
  })

  it('Sentinela desligado: o fluxo de sempre (planejamento → Plano pronto → implementação → prévia), sem triagem nem conferência', async () => {
    mocks.applies.mockResolvedValue(false)
    const wb = await workbench({ stage: 'spec_ready', plans: [] })
    await generatePlan(wb._id)
    await waitFor('plan_review')
    await implement(wb._id)
    await waitFor('build_queued')
    expect(mocks.triage).not.toHaveBeenCalled()
    expect(mocks.review).not.toHaveBeenCalled()
    expect(stages()).toEqual(['planning', 'implementing'])
  })
})

describe('D7: Implementar bloqueado com decisões pendentes ou diferentes do plano', () => {
  it('com pendência devolve 409 SENTINEL_DECISIONS_PENDING e não implementa', async () => {
    mocks.implementBlock.mockResolvedValue({ code: 'SENTINEL_DECISIONS_PENDING', message: 'O Agente Sentinela pede 1 decisão(ões) no plano' })
    const wb = await workbench()
    await expect(implement(wb._id)).rejects.toMatchObject({ status: 409, code: 'SENTINEL_DECISIONS_PENDING' })
    expect(mocks.runTurn).not.toHaveBeenCalled()
  })

  it('plano gravado duas vezes como v1 (revisão da prévia): a trava confere a triagem da v1, não a "v2" da quantidade', async () => {
    mocks.implementBlock.mockResolvedValue({ code: 'SENTINEL_DECISIONS_PENDING', message: 'pendente' })
    const plan = { version: 1, text: PLAN, feedback: null, createdAt: new Date() }
    const wb = await workbench({ plans: [plan, { ...plan }] })
    await expect(implement(wb._id)).rejects.toMatchObject({ status: 409 })
    expect(mocks.implementBlock).toHaveBeenCalledWith(wb._id, 1)
  })

  it('plano duplicado (revisão adversária do plano v3, F4): a implementação aprova a v1, não a "v2" da quantidade', async () => {
    const plan = { version: 1, text: PLAN, feedback: null, createdAt: new Date() }
    const wb = await workbench({ plans: [plan, { ...plan }] })
    await implement(wb._id)
    await waitFor('build_queued')
    expect(doc().approvedPlanVersion).toBe(1)
  })

  it('com resposta diferente do plano devolve 409 SENTINEL_DECISIONS_CHANGED', async () => {
    mocks.implementBlock.mockResolvedValue({ code: 'SENTINEL_DECISIONS_CHANGED', message: 'mudam o plano' })
    const wb = await workbench()
    await expect(implement(wb._id)).rejects.toMatchObject({ status: 409, code: 'SENTINEL_DECISIONS_CHANGED' })
  })

  it('"Aplicar decisões e revisar o plano" envia as respostas ao planejador e a nova versão passa pela triagem', async () => {
    mocks.prepareApply.mockResolvedValue({ triageId: 'tr1', feedback: '## Decisões do dono (Agente Sentinela)\nResposta do dono: B' })
    mocks.triage.mockResolvedValue({ kind: 'review', triageId: 'tr2', counts: counts(1), message: 'ok' })
    const wb = await workbench()
    await sentinelApply(wb._id)
    await waitFor('plan_review')
    expect(mocks.runTurn.mock.calls[0]![1]).toMatchObject({ stage: 'planning' })
    expect(mocks.runTurn.mock.calls[0]![1].text).toContain('Resposta do dono: B')
    expect(mocks.triage).toHaveBeenCalledWith(expect.objectContaining({ planVersion: 2 }))
  })
})

describe('conferência de desvios ao fim da implementação', () => {
  it('sem desvio segue para a prévia; o diff é conferido no worktree contra a base', async () => {
    const wb = await workbench()
    await implement(wb._id)
    await waitFor('build_queued')
    expect(mocks.review).toHaveBeenCalledWith(expect.objectContaining({ worktree: '/home/u/app/worktrees/opx-1', baseRef: 'origin/main', sinceSha: null, planText: PLAN }))
    expect(doc().sentinel).toMatchObject({ lastHeadSha: 'abc', nextScope: null })
  })

  it('desvio no modo Pausar para em "Desvios para decidir" antes do Adversário', async () => {
    mocks.adversaryApplies.mockResolvedValue(true)
    mocks.review.mockResolvedValue({ kind: 'blocked', reviewId: 'r1', counts: devCounts, headSha: 'abc', message: 'desvios' })
    const wb = await workbench()
    await implement(wb._id)
    await waitFor('sentinel_blocked')
    expect(mocks.round).not.toHaveBeenCalled()
    expect(mocks.publish).toHaveBeenCalledWith(wb._id, expect.objectContaining({ type: 'sentinel-deviations', reviewId: 'r1', deviations: 1 }))
  })

  it('modo Só sinalizar (proceed com desvios) segue para o Adversário', async () => {
    mocks.adversaryApplies.mockResolvedValue(true)
    mocks.round.mockResolvedValue({ kind: 'proceed', level: 'success', message: 'Aprovado' })
    mocks.review.mockResolvedValue({ kind: 'proceed', reviewId: 'r1', counts: devCounts, headSha: 'abc', message: 'sinalizados' })
    const wb = await workbench()
    await implement(wb._id)
    await waitFor('build_queued')
    expect(mocks.round).toHaveBeenCalledTimes(1)
  })

  it('falha da conferência segue o fluxo normal com aviso (nunca trava)', async () => {
    mocks.review.mockResolvedValue({ kind: 'failed', reviewId: 'r1', headSha: null, message: 'falhou' })
    const wb = await workbench()
    await implement(wb._id)
    await waitFor('build_queued')
    expect(mocks.publish).toHaveBeenCalledWith(wb._id, expect.objectContaining({ type: 'notice', level: 'warn', message: 'falhou' }))
  })

  it('correção do Adversário: a conferência seguinte avalia só o diff da correção (desde o head avaliado)', async () => {
    mocks.adversaryApplies.mockResolvedValue(true)
    mocks.round.mockResolvedValueOnce({ kind: 'fix', text: 'CORRIJA F1', message: 'Bloqueou' }).mockResolvedValueOnce({ kind: 'proceed', level: 'success', message: 'Aprovado' })
    mocks.review.mockResolvedValueOnce({ kind: 'proceed', reviewId: 'r1', counts: devCounts, headSha: 'abc', message: null }).mockResolvedValueOnce({ kind: 'proceed', reviewId: 'r2', counts: devCounts, headSha: 'def', message: null })
    const wb = await workbench()
    await implement(wb._id)
    await waitFor('build_queued')
    expect(mocks.review).toHaveBeenCalledTimes(2)
    expect(mocks.review.mock.calls[0]![0]).toMatchObject({ sinceSha: null })
    expect(mocks.review.mock.calls[1]![0]).toMatchObject({ sinceSha: 'abc' })
  })
})

describe('D10: desvios — Aprovar e seguir ou Enviar decisões ao planejador', () => {
  it('"Aprovar e seguir" com todos "Manter" segue para a prévia', async () => {
    mocks.approve.mockResolvedValue({ reviewId: 'r1', proceed: true })
    const wb = await workbench({ stage: 'sentinel_blocked', approvedPlanVersion: 1 })
    await sentinelApprove(wb._id)
    await waitFor('build_queued')
    expect(mocks.approve).toHaveBeenCalledWith(wb._id, undefined)
  })

  it('"Aprovar e seguir" com o Adversário ativo dispara a revisão adversária', async () => {
    mocks.adversaryApplies.mockResolvedValue(true)
    mocks.round.mockResolvedValue({ kind: 'blocked', message: 'Bloqueou' })
    mocks.approve.mockResolvedValue({ reviewId: 'r1', proceed: true })
    const wb = await workbench({ stage: 'sentinel_blocked', approvedPlanVersion: 1, lastPrompt: { text: 'Implementado.' } })
    await sentinelApprove(wb._id)
    await waitFor('adversarial_blocked')
  })

  it('aprovar só um desvio, com outros pendentes, não tira a mesa da espera', async () => {
    mocks.approve.mockResolvedValue({ reviewId: 'r1', proceed: false })
    const wb = await workbench({ stage: 'sentinel_blocked' })
    await sentinelApprove(wb._id, ['H1'])
    expect(doc().stage).toBe('sentinel_blocked')
    expect(mocks.runTurn).not.toHaveBeenCalled()
  })

  it('"Enviar decisões ao planejador": replaneja, a triagem sem decisão nova implementa sozinha e a conferência roda de novo', async () => {
    mocks.prepareReplan.mockResolvedValue({ reviewId: 'r1', feedback: '## Desvios da implementação (Agente Sentinela)\nDecisão do dono: Reverter ao plano' })
    mocks.triage.mockResolvedValue({ kind: 'implement', triageId: 'tr2', counts: counts(0), message: 'nada a decidir' })
    const wb = await workbench({ stage: 'sentinel_blocked', approvedPlanVersion: 1, sentinel: { nextScope: null, autoImplementNext: false, lastHeadSha: 'abc' } })
    await sentinelReplan(wb._id)
    await waitFor('build_queued')
    expect(stages()).toEqual(['planning', 'implementing'])
    expect(mocks.runTurn.mock.calls[0]![1].text).toContain('Reverter ao plano')
    expect(mocks.triage).toHaveBeenCalledWith(expect.objectContaining({ planVersion: 2, autoImplement: true }))
    expect(mocks.review).toHaveBeenCalledTimes(1)
    expect(doc().sentinel).toMatchObject({ autoImplementNext: false })
  })

  it('"Enviar decisões ao planejador" com decisão nova: para em "Plano pronto"', async () => {
    mocks.prepareReplan.mockResolvedValue({ reviewId: 'r1', feedback: 'decisões' })
    mocks.triage.mockResolvedValue({ kind: 'review', triageId: 'tr2', counts: counts(1, 1), message: '1 decisão' })
    const wb = await workbench({ stage: 'sentinel_blocked', approvedPlanVersion: 1 })
    await sentinelReplan(wb._id)
    await waitFor('plan_review')
    expect(stages()).toEqual(['planning'])
    expect(doc().sentinel).toMatchObject({ autoImplementNext: false })
  })
})

describe('avaliação interrompida (o app reiniciou)', () => {
  it('a mesa vira interrompida, a avaliação falha e "Seguir sem o Sentinela" leva a "Plano pronto"', async () => {
    const wb = await workbench({ stage: 'plan_triage', runState: 'running', lastPrompt: { text: '' } })
    const dto = await getWorkbench(wb._id)
    expect(dto.runState).toBe('interrupted')
    expect(mocks.failOrphans).toHaveBeenCalledWith(wb._id, expect.stringContaining('Agente Sentinela'), expect.any(Date))
    await sentinelSkip(wb._id)
    await waitFor('plan_review')
  })

  it('Tentar novamente refaz a triagem', async () => {
    mocks.triage.mockResolvedValue({ kind: 'review', triageId: 'tr1', counts: counts(1), message: 'ok' })
    const wb = await workbench({ stage: 'plan_triage', runState: 'interrupted', lastPrompt: { text: '' } })
    await retry(wb._id)
    await waitFor('plan_review')
    expect(mocks.triage).toHaveBeenCalledTimes(1)
  })
})

describe('revisão adversária da OPE-232 (rodada 1)', () => {
  const occupyCentral = async () => {
    for (const code of ['OPX-8', 'OPX-9']) await workbench({ taskId: code, taskCode: code, stage: 'implementing', runState: 'running' })
  }

  it('F1: cancelar a espera por vaga de "Aplicar decisões" devolve a triagem para aguardar o dono', async () => {
    mocks.prepareApply.mockResolvedValue({ triageId: 'tr1', feedback: 'decisões' })
    const wb = await workbench()
    await occupyCentral()
    await sentinelApply(wb._id)
    expect(doc().pendingTurn).toMatchObject({ action: 'sentinel-apply', fromStage: 'plan_review' })
    expect(mocks.restoreTriage).not.toHaveBeenCalled()
    await cancelWait(wb._id)
    expect(doc().pendingTurn).toBeNull()
    expect(mocks.restoreForCancelledWait).toHaveBeenCalledWith(wb._id, { action: 'sentinel-apply', fromStage: 'plan_review' })
  })

  it('F1: cancelar a espera de "Enviar decisões ao planejador" devolve os desvios e desliga a implementação automática', async () => {
    mocks.prepareReplan.mockResolvedValue({ reviewId: 'r1', feedback: 'decisões' })
    const wb = await workbench({ stage: 'sentinel_blocked', approvedPlanVersion: 1 })
    await occupyCentral()
    await sentinelReplan(wb._id)
    expect(doc().sentinel).toMatchObject({ autoImplementNext: true })
    await cancelWait(wb._id)
    expect(mocks.restoreForCancelledWait).toHaveBeenCalledWith(wb._id, { action: 'sentinel-replan', fromStage: 'sentinel_blocked' })
    expect(doc().sentinel).toMatchObject({ autoImplementNext: false })
  })

  it('revisão adversária (plano v3, F3): "Definir etapa" que descarta a espera também restaura o Sentinela e desliga a implementação automática', async () => {
    mocks.prepareReplan.mockResolvedValue({ reviewId: 'r1', feedback: 'decisões' })
    const wb = await workbench({ stage: 'sentinel_blocked', approvedPlanVersion: 1 })
    await occupyCentral()
    await sentinelReplan(wb._id)
    expect(doc().sentinel).toMatchObject({ autoImplementNext: true })
    await setWorkbenchStage(wb._id, { stage: 'plan_review', reason: 'voltar ao plano' })
    expect(doc().pendingTurn).toBeNull()
    expect(mocks.restoreForCancelledWait).toHaveBeenCalledWith(wb._id, { action: 'sentinel-replan', fromStage: 'sentinel_blocked' })
    expect(doc().sentinel).toMatchObject({ autoImplementNext: false })
  })

  it('F2: "Aprovar e seguir" leva ao Adversário a resposta do implementador (com as contestações)', async () => {
    mocks.adversaryApplies.mockResolvedValue(true)
    mocks.round.mockResolvedValue({ kind: 'blocked', message: 'Bloqueou' })
    mocks.approve.mockResolvedValue({ reviewId: 'r1', proceed: true })
    const answer = 'Corrigido.\n```json\n{"disputes":[{"id":"F2","reason":"não procede"}]}\n```'
    const wb = await workbench({ stage: 'sentinel_blocked', approvedPlanVersion: 1, lastPrompt: { stage: 'sentinel_review', text: answer } })
    await sentinelApprove(wb._id)
    await waitFor('adversarial_blocked')
    expect(mocks.round.mock.calls[0]![0]).toMatchObject({ implementationText: answer })
  })

  it('F6: conferência que falhou não avança o head avaliado (a correção seguinte ainda confere desde o último avaliado)', async () => {
    mocks.review.mockResolvedValue({ kind: 'failed', reviewId: 'r1', headSha: 'novo', message: 'falhou' })
    const wb = await workbench({ sentinel: { nextScope: null, autoImplementNext: false, lastHeadSha: 'antigo' } })
    await implement(wb._id)
    await waitFor('build_queued')
    expect(doc().sentinel).toMatchObject({ lastHeadSha: 'antigo' })
  })

  it('F9: triagem que falha ou é pulada zera as decisões pendentes da mesa', async () => {
    mocks.triage.mockResolvedValue({ kind: 'failed', triageId: 'tr2', message: 'falhou' })
    const wb = await workbench({ stage: 'spec_ready', plans: [] })
    await generatePlan(wb._id)
    await waitFor('plan_review')
    expect(mocks.clearPending).toHaveBeenCalledWith(wb._id)
    mocks.clearPending.mockClear()
    model.docs.length = 0
    const other = await workbench({ stage: 'plan_triage', runState: 'interrupted', lastPrompt: { text: '' } })
    await sentinelSkip(other._id)
    expect(mocks.clearPending).toHaveBeenCalledWith(other._id)
  })
})

describe('OPE-248: ativação e disponibilidade por execução', () => {
  it('triagem desligada: o plano vai direto para "Plano pronto", sem triagem; a conferência continua rodando', async () => {
    mocks.applies.mockImplementation(async (execution?: string) => execution !== 'triage')
    const wb = await workbench({ stage: 'spec_ready', plans: [] })
    await generatePlan(wb._id)
    await waitFor('plan_review')
    expect(mocks.triage).not.toHaveBeenCalled()
    expect(published().some((event) => event.type === 'turn' && event.stage === 'plan_triage')).toBe(false)
    await implement(wb._id)
    await waitFor('build_queued')
    expect(mocks.review).toHaveBeenCalledTimes(1)
    expect(stages()).toEqual(['planning', 'implementing'])
  })

  it('confer\u00eancia desligada: a implementa\u00e7\u00e3o segue direto para a pr\u00e9via, sem conferir o diff', async () => {
    mocks.applies.mockImplementation(async (execution?: string) => execution !== 'review')
    mocks.triage.mockResolvedValue({ kind: 'review', triageId: 'tr1', counts: counts(1), message: 'ok' })
    const wb = await workbench({ stage: 'spec_ready', plans: [] })
    await generatePlan(wb._id)
    await waitFor('plan_review')
    expect(mocks.triage).toHaveBeenCalledTimes(1)
    await implement(wb._id)
    await waitFor('build_queued')
    expect(mocks.review).not.toHaveBeenCalled()
    expect(published().some((event) => event.type === 'turn' && event.stage === 'sentinel_review')).toBe(false)
  })

  it('cada execu\u00e7\u00e3o roda com a pr\u00f3pria configura\u00e7\u00e3o e o pr\u00f3prio limiar', async () => {
    const settings = {
      ...DEFAULT_SENTINEL_SETTINGS,
      triage: { ...DEFAULT_SENTINEL_SETTINGS.triage, writer: { provider: 'anthropic' as const, model: 'claude-haiku', variant: null, fallbacks: [] } },
      review: { ...DEFAULT_SENTINEL_SETTINGS.review, scorer: { provider: 'openai' as const, model: 'gpt-5', variant: null, fallbacks: [] } },
      defaults: { ...DEFAULT_SENTINEL_POLICY, triage: { enabled: true, threshold: 70 }, review: { enabled: true, threshold: 90 } },
    }
    mocks.executionFor.mockImplementation(async (_central: string, execution: 'triage' | 'review') => ready(execution, settings))
    mocks.triage.mockResolvedValue({ kind: 'review', triageId: 'tr1', counts: counts(1), message: 'ok' })
    const wb = await workbench({ stage: 'spec_ready', plans: [] })
    await generatePlan(wb._id)
    await waitFor('plan_review')
    await implement(wb._id)
    await waitFor('build_queued')
    expect(mocks.triage).toHaveBeenCalledWith(expect.objectContaining({ settings: expect.objectContaining({ writer: expect.objectContaining({ model: 'claude-haiku' }) }), policy: expect.objectContaining({ threshold: 70 }) }))
    expect(mocks.review).toHaveBeenCalledWith(expect.objectContaining({ settings: expect.objectContaining({ scorer: expect.objectContaining({ model: 'gpt-5' }) }), policy: expect.objectContaining({ threshold: 90 }) }))
    expect(published().find((event) => event.type === 'turn' && event.stage === 'sentinel_review')).toMatchObject({ model: 'openai/gpt-5' })
  })

  it('execu\u00e7\u00e3o ligada mas indispon\u00edvel: a mesa segue sem ela, com aviso na Sa\u00edda da IA', async () => {
    mocks.executionFor.mockImplementation(async (_central: string, execution: 'triage' | 'review') => (execution === 'triage' ? { status: 'unavailable', reason: 'Configure o modelo do "Agente Sentinela" (nota da triagem do plano).' } : ready(execution)))
    const wb = await workbench({ stage: 'spec_ready', plans: [] })
    await generatePlan(wb._id)
    await waitFor('plan_review')
    expect(mocks.triage).not.toHaveBeenCalled()
    expect(published()).toContainEqual(expect.objectContaining({ type: 'notice', level: 'warn', message: 'Agente Sentinela: a triagem do plano est\u00e1 ligada, mas indispon\u00edvel (Configure o modelo do "Agente Sentinela" (nota da triagem do plano)); a mesa seguiu sem ela.' }))
  })

  it('triagem gravada continua decid\u00edvel depois de desligar a execu\u00e7\u00e3o: a trava D7 segue valendo', async () => {
    mocks.applies.mockResolvedValue(false)
    mocks.implementBlock.mockResolvedValue({ code: 'SENTINEL_DECISIONS_PENDING', message: 'O Agente Sentinela pede 1 decis\u00e3o(\u00f5es) no plano' })
    const wb = await workbench()
    await expect(implement(wb._id)).rejects.toMatchObject({ status: 409, code: 'SENTINEL_DECISIONS_PENDING' })
  })
})

describe('revisão adversária da OPE-248 (rodada 1)', () => {
  it('F2: replanejar com a triagem desligada consome a aprovação automática; religada, a triagem da versão seguinte não implementa sozinha', async () => {
    mocks.applies.mockImplementation(async (execution?: string) => execution !== 'triage')
    mocks.prepareReplan.mockResolvedValue({ reviewId: 'r1', feedback: 'decisões' })
    const wb = await workbench({ stage: 'sentinel_blocked', approvedPlanVersion: 1, sentinel: { nextScope: null, autoImplementNext: false, lastHeadSha: 'abc' } })
    // Rodada 2: o primeiro efeito depois da gravação (sincronizar o timer) simula o reinício — nesse instante, a
    // mesa já em Plano pronto não pode ter a aprovação automática gravada.
    const atPlanReview: unknown[] = []
    vi.mocked(syncWorkbenchTimer).mockImplementation(async () => {
      if (doc().stage === 'plan_review') atPlanReview.push((doc().sentinel as { autoImplementNext?: boolean } | null | undefined)?.autoImplementNext)
    })
    await sentinelReplan(wb._id)
    await waitFor('plan_review')
    expect(mocks.triage).not.toHaveBeenCalled()
    expect(atPlanReview[0]).toBe(false)
    vi.mocked(syncWorkbenchTimer).mockImplementation(async () => undefined)
    expect(doc().sentinel).toMatchObject({ autoImplementNext: false })

    // O dono religa a triagem e pede outra revisão do plano.
    mocks.applies.mockResolvedValue(true)
    mocks.triage.mockResolvedValue({ kind: 'review', triageId: 'tr3', counts: counts(0), message: 'nada a decidir' })
    await revisePlan(wb._id, 'Ajuste o texto do plano')
    await vi.waitFor(() => expect(mocks.triage).toHaveBeenCalledTimes(1))
    await waitFor('plan_review')
    expect(mocks.triage).toHaveBeenCalledWith(expect.objectContaining({ autoImplement: false }))
  })
})

describe('revisão adversária da OPE-248 (versão 2, rodada 1)', () => {
  it('F18: v1 com decisão pendente e a triagem desligada — a v2 vai a Plano pronto sem anunciar decisões pendentes', async () => {
    mocks.applies.mockImplementation(async (execution?: string) => execution !== 'triage')
    const wb = await workbench({ sentinel: { nextScope: null, autoImplementNext: false, lastHeadSha: null, pendingDecisions: 1 } })
    await revisePlan(wb._id, 'Ajuste o texto do plano')
    await vi.waitFor(() => expect((doc().plans as unknown[]).length).toBe(2))
    await waitFor('plan_review')
    expect(mocks.triage).not.toHaveBeenCalled()
    expect(doc().sentinel).toMatchObject({ pendingDecisions: 0, autoImplementNext: false })
  })
})
