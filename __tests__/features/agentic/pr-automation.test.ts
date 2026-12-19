import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Merge automático do PR (OPE-50): com a opção ligada na central, o agente faz o merge do próprio PR
 * (merge commit) e apaga a branch remota — sem nova aprovação. O merge é confirmado no GitHub antes
 * de concluir e a exclusão da branch remota é um passo próprio.
 */

const mocks = vi.hoisted(() => ({
  prepareHub: vi.fn(),
  publish: vi.fn(),
  publishAgentic: vi.fn(async () => undefined),
  loadCentral: vi.fn(),
  repoForProject: vi.fn(async () => ({ repo: 'org/app', repoUrl: 'https://github.com/org/app' })),
  syncTimer: vi.fn(async () => undefined),
  pumpQueue: vi.fn(async () => undefined),
  recordAudit: vi.fn(async () => undefined),
  runTurn: vi.fn(),
  githubRequest: vi.fn(),
  availability: vi.fn(async () => ({ available: true, reason: null })),
  settings: vi.fn(),
  moveTask: vi.fn(async () => undefined),
  blocksAutoMerge: vi.fn(async () => false),
}))

// Métricas dos agentes (OPE-122): o registro dos fatos é mockado (sem banco nem consulta real).
vi.mock('@/features/agent-metrics/server/record', () => ({ recordWorkbenchEvent: vi.fn(async () => undefined), recordPrReviewReplanned: vi.fn(async () => undefined), recordAgentEvent: vi.fn(), recordAgentRun: vi.fn() }))
vi.mock('@/features/agentic/server/developer-memories', () => ({ syncDeveloperMemories: async () => ({ applied: true, section: '' }), withDeveloperMemories: (_sync: unknown, text: string) => text }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.recordAudit, AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR', CRIAR: 'CRIAR' } }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client', () => ({
  getOpencodeClient: vi.fn(async () => ({
    session: {
      get: async () => ({ id: 'sess-1', location: { directory: '/home/u/app/worktrees/ope-50' } }),
      create: async () => ({ id: 'sess-1', location: { directory: '/home/u/app' } }),
    },
  })),
}))
vi.mock('@/features/github/client', () => ({ githubRequest: mocks.githubRequest, githubPaginate: vi.fn(async () => []) }))
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { AgenticWorkbench: memoryModel(), AgenticCentral: memoryModel(), AgenticEvent: memoryModel() }
})
vi.mock('@/features/agentic/server/centrals', () => ({
  loadCentral: mocks.loadCentral,
  repoForProject: mocks.repoForProject,
  publishAgentic: mocks.publishAgentic,
  entryColumnForProject: vi.fn(async () => null),
}))
// Registro de atividade real do hub (OPE-266: a corrida da reserva depende dele); o resto é mockado.
vi.mock('@/features/agentic/server/hub', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import('@/features/agentic/server/hub')
  return {
  prepareHub: mocks.prepareHub,
  publishWorkbenchEvent: mocks.publish,
  isWorkbenchActive: actual.isWorkbenchActive,
  markWorkbenchActive: actual.markWorkbenchActive,
  tryMarkWorkbenchActive: actual.tryMarkWorkbenchActive,
  clearWorkbenchActive: actual.clearWorkbenchActive,
  abortWorkbenchRun: vi.fn(),
  dropWorkbenchEvents: vi.fn(),
  flushWorkbenchEvents: vi.fn(async () => undefined),
  subscribeWorkbench: vi.fn(),
  listWorkbenchEvents: vi.fn(),
  }
})
vi.mock('@/features/agentic/server/log', () => ({ centralLogger: () => ({ info: vi.fn(), step: vi.fn(), success: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))
vi.mock('@/features/agentic/server/ports', () => ({ releasePreviewPort: vi.fn(async () => undefined), allocatePreviewPort: vi.fn(), waitForPreview: vi.fn() }))
vi.mock('@/features/agentic/server/timer-sync', () => ({ syncWorkbenchTimer: mocks.syncTimer, accumulateWorkPeriodUsage: vi.fn(), closeOrphanWorkPeriods: vi.fn(async () => 0) }))
vi.mock('@/features/agentic/server/session-cleanup', () => ({ deleteWorkbenchSession: vi.fn(async () => true), flushPendingSessionDeletions: vi.fn(async () => undefined) }))
vi.mock('@/features/agentic/server/queue', () => ({ pumpCentralQueue: mocks.pumpQueue }))
vi.mock('@/features/agentic/server/settings', () => ({ loadAgenticSettings: mocks.settings, agenticAvailability: mocks.availability }))
vi.mock('@/features/agentic/server/runner', () => ({ runAgentTurn: mocks.runTurn }))
vi.mock('@/features/tasks/server/service', () => ({ getTask: vi.fn(), moveTask: mocks.moveTask }))
vi.mock('@/features/ai/task-context-prompt', () => ({ buildTaskContextPrompt: vi.fn(() => 'tarefa') }))
// Varredura real dos PRs (OPE-266): revisão automática, relato e agenda mockados.
vi.mock('@/features/pr-review/server/gate', () => ({
  loadPrReviewGate: async () => ({ replan: () => ({ allowed: true, reason: null }), blocksAutoMerge: mocks.blocksAutoMerge, reviewStatus: async () => ({ enabled: true, state: 'running', verdict: null }) }),
}))
vi.mock('@/features/agentic/server/pr-watch-schedule', () => ({ loadPrWatchSchedule: async () => null }))
vi.mock('@/features/agentic/server/pr-watch-report', () => ({ startPrWatchReport: async () => ({ step: vi.fn(), finish: vi.fn(async () => undefined), fail: vi.fn(async () => undefined) }) }))
// Sem espera real entre as leituras do estado de merge (GitHub calculando).
vi.mock('@/features/agentic/server/pull-merge-state', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import('@/features/agentic/server/pull-merge-state')
  return { ...actual, readPullMergeState: (repo: string, number: number) => actual.readPullMergeState(repo, number, { delayMs: 0 }) }
})

import { AgenticCentral, AgenticWorkbench } from '@/lib/db/models/Agentic'
import { watchPullRequests } from '@/features/agentic/server/pr-watch'
import { defaultCentralConfig, DEFAULT_AGENTIC_SETTINGS } from '@/features/agentic/schemas'
import { getWorkbench, handleMergeRecheck, handlePrAutoMerge, retry } from '@/features/agentic/server/workflow'

const model = AgenticWorkbench as unknown as {
  docs: Record<string, unknown>[]
  create: (doc: Record<string, unknown>) => Promise<{ _id: string }>
}

interface WorkbenchState {
  stage: string
  runState: string
  error?: string | null
  lastPrompt?: { text: string } | null
  branch?: string | null
  pr: { number: number; url: string; state: string; mergedAt?: Date | null; mergeCommitSha?: string | null; conflictBaseSha?: string | null; conflictHeadSha?: string | null }
}

const centrals = AgenticCentral as unknown as { docs: Record<string, unknown>[]; create: (doc: Record<string, unknown>) => Promise<{ _id: string }> }

const doc = () => model.docs[0] as unknown as WorkbenchState

const workbench = async (overrides: Record<string, unknown> = {}) =>
  model.create({
    centralId: 'c1',
    taskId: 't1',
    taskCode: 'OPE-50',
    taskTitle: 'Merge automático',
    stage: 'pr_open',
    runState: 'idle',
    sessionId: 'sess-1',
    sessionDirectory: '/home/u/app',
    branch: 'feat/ope-50',
    worktreePath: '/home/u/app/worktrees/ope-50',
    pr: { number: 7, url: 'https://github.com/org/app/pull/7', state: 'open', mergedAt: null, mergeCommitSha: null, lastReviewId: 0, lastCommentId: 0, closedNotified: false },
    pendingSessionDeletions: [],
    plans: [],
    ...overrides,
  })

const AUTO_MERGE = { baseBranch: 'main' }

const succeeded = (text: string) => ({ outcome: 'succeeded', text, message: null, costUsd: 0.01, durationMs: 5 })

/** Configuração da central com (ou sem) o merge automático e sem limpeza (conclui na hora). */
const central = (autoMerge: boolean) => ({
  doc: { projectName: 'App', projectId: 'p1' },
  config: { ...defaultCentralConfig('/home/u/app'), cleanup: { teardownEnvironment: false, removeWorktree: false, deleteBranch: false }, git: { ...defaultCentralConfig('/home/u/app').git, autoMerge } },
})

const MERGED = { merged: true, merged_at: '2026-10-12T10:00:00Z', merge_commit_sha: 'mergesha', head: { ref: 'feat/ope-50' } }

beforeEach(() => {
  vi.clearAllMocks()
  model.docs.length = 0
  centrals.docs.length = 0
  mocks.blocksAutoMerge.mockResolvedValue(false)
  mocks.repoForProject.mockResolvedValue({ repo: 'org/app', repoUrl: 'https://github.com/org/app' })
  mocks.loadCentral.mockResolvedValue(central(true))
  mocks.settings.mockResolvedValue({ settings: DEFAULT_AGENTIC_SETTINGS })
  mocks.availability.mockResolvedValue({ available: true, reason: null })
  mocks.githubRequest.mockResolvedValue(MERGED)
  mocks.runTurn.mockResolvedValue(succeeded('ok.\n```json\n{"ok": true}\n```'))
})

describe('handlePrAutoMerge', () => {
  it('com a opção ligada, inicia o merge na mesa que acompanha o PR', async () => {
    const wb = await workbench()
    expect(await handlePrAutoMerge(String(wb._id), AUTO_MERGE)).toBe(true)
    expect(doc().stage).toBe('merging_pr')
    expect(doc().runState).toBe('running')
    expect(doc().lastPrompt!.text).toContain('--merge')
    expect(doc().lastPrompt!.text).toContain('--admin')
  })

  it('com a opção desligada, não faz nada', async () => {
    mocks.loadCentral.mockResolvedValue(central(false))
    const wb = await workbench()
    expect(await handlePrAutoMerge(String(wb._id), AUTO_MERGE)).toBe(false)
    expect(doc().stage).toBe('pr_open')
    expect(doc().lastPrompt).toBeUndefined()
  })

  it('não age quando a mesa não está acompanhando o PR ou está executando', async () => {
    const wb = await workbench({ stage: 'preview' })
    expect(await handlePrAutoMerge(String(wb._id), AUTO_MERGE)).toBe(false)
    expect(doc().stage).toBe('preview')

    const running = await (model.create as (doc: Record<string, unknown>) => Promise<{ _id: string }>)({
      centralId: 'c1',
      taskId: 't2',
      taskCode: 'OPE-50b',
      taskTitle: 'x',
      stage: 'pr_open',
      runState: 'running',
      branch: 'feat/x',
      pr: { number: 8, url: 'https://github.com/org/app/pull/8', state: 'open', lastReviewId: 0, lastCommentId: 0, closedNotified: false },
    })
    expect(await handlePrAutoMerge(String(running._id), AUTO_MERGE)).toBe(false)
  })
})

describe('execução do merge e da exclusão da branch remota', () => {
  it('confirma o merge no GitHub, apaga a branch remota e conclui a mesa', async () => {
    const wb = await workbench()
    const stages: string[] = []
    mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string }) => {
      stages.push(request.stage)
      return succeeded('ok.\n```json\n{"ok": true}\n```')
    })
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().stage).toBe('done'))
    // A exclusão remota acontece mesmo com a limpeza da branch LOCAL desligada.
    expect(stages).toEqual(['merging_pr', 'deleting_pr_branch'])
    expect(doc().pr.state).toBe('merged')
    expect(doc().pr.mergeCommitSha).toBe('mergesha')
  })

  it('o bloco JSON do agente não basta: sem confirmação do GitHub, a etapa falha', async () => {
    mocks.githubRequest.mockResolvedValue({ merged: false, merged_at: null, merge_commit_sha: null, head: { ref: 'feat/ope-50' } })
    const wb = await workbench()
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    expect(doc().stage).toBe('merging_pr')
    expect(doc().error).toContain('não confirmou o merge')
  })

  it('branch do PR divergente da esperada: conclui sem apagar a branch remota', async () => {
    mocks.githubRequest.mockResolvedValue({ ...MERGED, head: { ref: 'outra-branch' } })
    const wb = await workbench()
    const stages: string[] = []
    mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string }) => {
      stages.push(request.stage)
      return succeeded('ok.\n```json\n{"ok": true}\n```')
    })
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().stage).toBe('done'))
    expect(stages).toEqual(['merging_pr'])
  })

  it('falha ao apagar a branch remota deixa a mesa para Tentar novamente', async () => {
    const wb = await workbench()
    mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string }) =>
      request.stage === 'merging_pr' ? succeeded('```json\n{"ok": true}\n```') : succeeded('```json\n{"ok": false, "error": "sem permissão"}\n```'),
    )
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    expect(doc().stage).toBe('deleting_pr_branch')
    expect(doc().error).toContain('sem permissão')
  })
})

/**
 * OPE-266: recusa do merge por conflito (inclusive surgido entre a checagem da varredura e o `gh pr merge`)
 * segue sozinha para a resolução; recusas por outros motivos mantêm o tratamento próprio.
 */
describe('merge recusado por conflito', () => {
  /** O `retry` devolve o DTO da mesa (datas obrigatórias). */
  const DTO_DATES = { startedAt: new Date('2026-12-18T10:00:00Z'), updatedAt: new Date('2026-12-18T10:00:00Z') }
  const CONFLICTED = { merged: false, merged_at: null, merge_commit_sha: null, mergeable: false, mergeable_state: 'dirty', base: { ref: 'main', sha: 'b1' }, head: { ref: 'feat/ope-50', sha: 'h1' } }

  /** Registra as etapas e prompts dos turnos; cada etapa responde o texto dado (padrão: ok). */
  const turns = (answers: Record<string, string> = {}) => {
    const calls: { stage: string; text: string }[] = []
    mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string; text: string }) => {
      calls.push({ stage: request.stage, text: request.text })
      return succeeded(answers[request.stage] ?? '```json\n{"ok": true, "sha": "abc1234"}\n```')
    })
    return calls
  }

  it('regressão: a recusa por conflito encadeia a resolução e, depois, o merge do novo head conclui a mesa', async () => {
    mocks.githubRequest.mockResolvedValue(CONFLICTED)
    const calls = turns({ merging_pr: 'O GitHub recusou: merge conflict.\n```json\n{"ok": false, "error": "Pull request is not mergeable: merge conflict"}\n```' })
    const wb = await workbench()
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    expect(doc().runState).toBe('idle')
    expect(calls.map((call) => call.stage)).toEqual(['merging_pr', 'resolving_conflicts'])
    expect(calls[1]!.text).toContain('git merge origin/main')
    // O merge não é repetido sobre a revisão em conflito: um único turno de merge.
    expect(calls.filter((call) => call.text.includes('gh pr merge'))).toHaveLength(1)
    expect(doc().pr.conflictBaseSha).toBe('b1')
    expect(doc().pr.conflictHeadSha).toBe('h1')
    expect(mocks.publish).toHaveBeenCalledWith(String(wb._id), expect.objectContaining({ type: 'notice', message: expect.stringContaining('recusou o merge do PR #7 por conflito com main') }))

    // Retomada pela varredura real, no mesmo PR com o novo head publicado pela resolução.
    await centrals.create({ _id: 'c1', config: central(true).config })
    const github = { pull: { ...CONFLICTED, mergeable: true, mergeable_state: 'clean', head: { ref: 'feat/ope-50', sha: 'h2' } } as Record<string, unknown> }
    mocks.githubRequest.mockImplementation(async () => github.pull)
    calls.length = 0
    mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string; text: string }) => {
      calls.push({ stage: request.stage, text: request.text })
      if (request.stage === 'merging_pr') github.pull = { ...MERGED, head: { ref: 'feat/ope-50', sha: 'h2' } }
      return succeeded('```json\n{"ok": true}\n```')
    })

    // Enquanto a revisão automática do novo head bloqueia, a varredura espera (não mergeia).
    mocks.blocksAutoMerge.mockResolvedValue(true)
    await watchPullRequests()
    expect(mocks.blocksAutoMerge).toHaveBeenCalledWith('org/app', 7, 'h2')
    expect(doc().stage).toBe('pr_open')
    expect(calls).toHaveLength(0)

    // Liberada a revisão, a varredura inicia o merge do novo head e a mesa conclui.
    mocks.blocksAutoMerge.mockResolvedValue(false)
    await watchPullRequests()
    await vi.waitFor(() => expect(doc().stage).toBe('done'))
    expect(calls.map((call) => call.stage)).toEqual(['merging_pr', 'deleting_pr_branch'])
  })

  it('confere o PR gravado na mesa, não o repositório vinculado hoje ao projeto', async () => {
    // O vínculo mudou para org/outro, cujo #7 está mergeado; o PR da mesa (org/app#7) recusou por conflito.
    mocks.repoForProject.mockResolvedValue({ repo: 'org/outro', repoUrl: 'https://github.com/org/outro' })
    mocks.githubRequest.mockImplementation(async (path: string) => (path.startsWith('/repos/org/outro/') ? MERGED : CONFLICTED))
    const calls = turns({ merging_pr: '```json\n{"ok": false, "error": "conflito"}\n```' })
    const wb = await workbench()
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    expect(calls.map((call) => call.stage)).toEqual(['merging_pr', 'resolving_conflicts'])
    expect(mocks.githubRequest).toHaveBeenCalledWith('/repos/org/app/pulls/7')
    expect(mocks.githubRequest).not.toHaveBeenCalledWith('/repos/org/outro/pulls/7')
    expect(doc().pr.state).toBe('open')
  })

  it('conflito confirmado só depois das releituras: a varredura reconfere a mesa parada e inicia a resolução, sem reenviar o merge', async () => {
    await centrals.create({ _id: 'c1', config: central(true).config })
    const github = { pull: { ...CONFLICTED, mergeable: null, mergeable_state: 'unknown' } as Record<string, unknown> }
    mocks.githubRequest.mockImplementation(async () => github.pull)
    const calls = turns({ merging_pr: 'O GitHub recusou o merge por conflito com main.' })
    const wb = await workbench()
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    expect(doc().stage).toBe('merging_pr')
    expect(doc().error).toContain('a próxima verificação do PR confere de novo')
    expect((doc().pr as { mergeRecheckAt?: Date | null }).mergeRecheckAt).toBeTruthy()

    // Ainda calculando na varredura: continua esperando, sem turno.
    await watchPullRequests()
    expect(calls.map((call) => call.stage)).toEqual(['merging_pr'])

    // O GitHub publica o conflito depois do limite inicial: a varredura inicia a resolução.
    github.pull = CONFLICTED
    await watchPullRequests()
    await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    expect(calls.map((call) => call.stage)).toEqual(['merging_pr', 'resolving_conflicts'])
    expect(calls.filter((call) => call.text.includes('gh pr merge'))).toHaveLength(1)
    expect((doc().pr as { mergeRecheckAt?: Date | null }).mergeRecheckAt ?? null).toBeNull()
    expect(doc().pr.conflictHeadSha).toBe('h1')
  })

  it('o agente só relata a recusa (sem bloco JSON): o conflito no GitHub também encaminha a resolução', async () => {
    mocks.githubRequest.mockResolvedValue(CONFLICTED)
    const calls = turns({ merging_pr: 'Tenho instrução para parar: o GitHub recusou o merge por conflito com main.' })
    const wb = await workbench()
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    expect(calls.map((call) => call.stage)).toEqual(['merging_pr', 'resolving_conflicts'])
  })

  it('conflito surgido depois da checagem (agente respondeu ok) também vai para a resolução', async () => {
    mocks.githubRequest.mockResolvedValue({ ...CONFLICTED, mergeable: null })
    const calls = turns({ merging_pr: '```json\n{"ok": true}\n```' })
    const wb = await workbench()
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    expect(calls.map((call) => call.stage)).toEqual(['merging_pr', 'resolving_conflicts'])
  })

  it('GitHub ainda calculando: relê o estado antes de decidir', async () => {
    const pending = { ...CONFLICTED, mergeable: null, mergeable_state: 'unknown' }
    mocks.githubRequest.mockResolvedValueOnce(pending).mockResolvedValueOnce(pending).mockResolvedValue(CONFLICTED)
    const calls = turns({ merging_pr: '```json\n{"ok": false, "error": "conflito"}\n```' })
    const wb = await workbench()
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    expect(calls.map((call) => call.stage)).toEqual(['merging_pr', 'resolving_conflicts'])
  })

  it('recusa sem conflito (proteção de branch) mantém o tratamento próprio: falha visível no merge', async () => {
    mocks.githubRequest.mockResolvedValue({ ...CONFLICTED, mergeable: true, mergeable_state: 'blocked' })
    const calls = turns({ merging_pr: '```json\n{"ok": false, "error": "Required status check is expected"}\n```' })
    const wb = await workbench()
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    expect(doc().stage).toBe('merging_pr')
    expect(doc().error).toContain('Required status check is expected')
    expect(calls.map((call) => call.stage)).toEqual(['merging_pr'])
    expect(doc().pr.conflictHeadSha ?? null).toBeNull()
  })

  it('recusa sem conflito com a consulta ao GitHub falhando preserva o motivo do agente', async () => {
    mocks.githubRequest.mockRejectedValue(new Error('GitHub respondeu 503'))
    turns({ merging_pr: '```json\n{"ok": false, "error": "Required status check is expected"}\n```' })
    const wb = await workbench()
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    expect(doc().stage).toBe('merging_pr')
    expect(doc().error).toContain('Required status check is expected')
    expect(doc().error).toContain('não foi possível confirmar o estado do PR #7 no GitHub (GitHub respondeu 503)')
  })

  it('falha na resolução fica visível e não volta ao merge (sem ciclo)', async () => {
    mocks.githubRequest.mockResolvedValue(CONFLICTED)
    const calls = turns({ merging_pr: '```json\n{"ok": false, "error": "conflito"}\n```', resolving_conflicts: '```json\n{"ok": false, "error": "conflito em arquivo binário"}\n```' })
    const wb = await workbench()
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    expect(doc().stage).toBe('resolving_conflicts')
    expect(doc().error).toContain('conflito em arquivo binário')
    expect(calls.map((call) => call.stage)).toEqual(['merging_pr', 'resolving_conflicts'])
  })

  it('o mesmo estado já resolvido automaticamente não encadeia outra resolução', async () => {
    mocks.githubRequest.mockResolvedValue(CONFLICTED)
    const calls = turns({ merging_pr: '```json\n{"ok": false, "error": "conflito"}\n```' })
    const wb = await workbench({ pr: { number: 7, url: 'https://github.com/org/app/pull/7', state: 'open', mergedAt: null, mergeCommitSha: null, lastReviewId: 0, lastCommentId: 0, closedNotified: false, conflictBaseSha: 'b1', conflictHeadSha: 'h1' } })
    await handlePrAutoMerge(String(wb._id), AUTO_MERGE)

    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    expect(doc().stage).toBe('merging_pr')
    expect(doc().error).toContain('continua em conflito com main')
    expect(calls.map((call) => call.stage)).toEqual(['merging_pr'])
  })

  it('Tentar novamente no merge com conflito confirmado inicia a resolução (não repete o merge)', async () => {
    mocks.githubRequest.mockResolvedValue(CONFLICTED)
    const calls = turns()
    const wb = await workbench({ ...DTO_DATES, stage: 'merging_pr', runState: 'failed', error: 'O merge não foi concluído: conflito', lastStage: 'merging_pr', lastPrompt: { stage: 'merging_pr', text: 'gh pr merge 7 --merge' } })
    await retry(String(wb._id))

    await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    expect(calls.map((call) => call.stage)).toEqual(['resolving_conflicts'])
    expect(doc().pr.conflictHeadSha).toBe('h1')
  })

  it('Tentar novamente no merge sem conflito repete o merge', async () => {
    const calls = turns({ merging_pr: '```json\n{"ok": true}\n```' })
    const wb = await workbench({ ...DTO_DATES, stage: 'merging_pr', runState: 'failed', error: 'O GitHub não confirmou o merge', lastStage: 'merging_pr', lastPrompt: { stage: 'merging_pr', text: 'gh pr merge 7 --merge' } })
    await retry(String(wb._id))

    await vi.waitFor(() => expect(doc().stage).toBe('done'))
    expect(calls.map((call) => call.stage)).toEqual(['merging_pr', 'deleting_pr_branch'])
  })

  /** Mesa parada no merge com a reconferência marcada (estado inconclusivo depois da recusa). */
  const refusedPending = (pr: Record<string, unknown> = {}) =>
    workbench({
      ...DTO_DATES,
      stage: 'merging_pr',
      runState: 'failed',
      error: 'O merge não foi concluído: conflito',
      lastStage: 'merging_pr',
      lastPrompt: { stage: 'merging_pr', text: 'gh pr merge 7 --merge' },
      turnStartedAt: new Date('2026-12-18T10:00:00Z'),
      pr: { number: 7, url: 'https://github.com/org/app/pull/7', state: 'open', mergedAt: null, mergeCommitSha: null, lastReviewId: 0, lastCommentId: 0, closedNotified: false, mergeRecheckAt: new Date(), ...pr },
    })

  it('corrida: Tentar novamente e a reconferência disputam a mesma reserva e só uma resolução começa', async () => {
    const calls = turns()
    const wb = await refusedPending()
    let release: (value: unknown) => void = () => undefined
    // O Tentar novamente fica segurado na consulta ao GitHub, já depois de checar a mesa (antes da reserva).
    mocks.githubRequest.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
    const retrying = retry(String(wb._id))
    await vi.waitFor(() => expect(mocks.githubRequest).toHaveBeenCalledTimes(1))

    expect(await handleMergeRecheck(String(wb._id), CONFLICTED)).toBe('conflict')
    release(CONFLICTED)

    await expect(retrying).rejects.toMatchObject({ code: 'WORKBENCH_BUSY' })
    await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    expect(calls.map((call) => call.stage)).toEqual(['resolving_conflicts'])
  })

  it('corrida com leitura da mesa entre a reserva e a ativação: a leitura não derruba a reserva e o Tentar novamente não inicia outro turno', async () => {
    const calls = turns()
    const wb = await refusedPending()
    let release: (value: { available: boolean; reason: null }) => void = () => undefined
    // A reconferência reserva e fica segurada na checagem de disponibilidade.
    mocks.availability.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
    const rechecking = handleMergeRecheck(String(wb._id), CONFLICTED)
    await vi.waitFor(() => expect(mocks.availability).toHaveBeenCalledTimes(1))
    expect(doc().runState).toBe('failed')

    // O dono abre a mesa (a leitura reconcilia) e clica em Tentar novamente.
    await getWorkbench(String(wb._id)).catch(() => undefined)
    expect(doc().runState).toBe('failed')
    mocks.githubRequest.mockResolvedValue(CONFLICTED)
    await expect(retry(String(wb._id))).rejects.toMatchObject({ code: 'WORKBENCH_BUSY' })

    release({ available: true, reason: null })
    expect(await rechecking).toBe('conflict')
    await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    expect(calls.map((call) => call.stage)).toEqual(['resolving_conflicts'])
  })

  it('falha ao gravar o início da resolução: a mesa volta ao estado anterior e a varredura seguinte inicia a resolução', async () => {
    await centrals.create({ _id: 'c1', config: central(true).config })
    const calls = turns()
    await refusedPending()
    mocks.githubRequest.mockResolvedValue(CONFLICTED)
    const updateOne = (AgenticWorkbench as unknown as { updateOne: (...args: unknown[]) => Promise<unknown> }).updateOne
    let failed = false
    const spy = vi.spyOn(AgenticWorkbench as unknown as { updateOne: (filter: unknown, update: { $set?: { stage?: string } }) => Promise<unknown> }, 'updateOne').mockImplementation(async (filter, update) => {
      if (!failed && update.$set?.stage === 'resolving_conflicts') {
        failed = true
        throw new Error('Mongo indisponível')
      }
      return updateOne(filter, update)
    })
    await watchPullRequests()

    expect(failed).toBe(true)
    expect(calls).toHaveLength(0)
    expect(doc().stage).toBe('merging_pr')
    expect(doc().runState).toBe('failed')
    expect(doc().error).toBe('O merge não foi concluído: conflito')
    expect((doc() as unknown as { turnClaim?: unknown }).turnClaim ?? null).toBeNull()
    expect((doc().pr as { mergeRecheckAt?: Date | null }).mergeRecheckAt).toBeTruthy()

    await watchPullRequests()
    await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    expect(calls.map((call) => call.stage)).toEqual(['resolving_conflicts'])
    spy.mockRestore()
  })

  it('falha do banco que dura até a varredura seguinte: nada é gravado pela metade e a varredura seguinte inicia a resolução', async () => {
    await centrals.create({ _id: 'c1', config: central(true).config })
    const calls = turns()
    await refusedPending()
    mocks.githubRequest.mockResolvedValue(CONFLICTED)
    const updateOne = (AgenticWorkbench as unknown as { updateOne: (...args: unknown[]) => Promise<unknown> }).updateOne
    let down = false
    let outage = true
    // O banco aceita a reserva e cai logo depois: a transição e a liberação da reserva falham.
    const spy = vi.spyOn(AgenticWorkbench as unknown as { updateOne: (filter: unknown, update: { $set?: Record<string, unknown> }) => Promise<unknown> }, 'updateOne').mockImplementation(async (filter, update) => {
      if (down) throw new Error('Mongo indisponível')
      const result = await updateOne(filter, update)
      if (outage && update.$set?.turnClaim) down = true
      return result
    })
    await watchPullRequests()

    expect(calls).toHaveLength(0)
    expect(doc().stage).toBe('merging_pr')
    expect(doc().runState).toBe('failed')
    expect(doc().error).toBe('O merge não foi concluído: conflito')
    expect(doc().pr.conflictHeadSha ?? null).toBeNull()
    expect((doc().pr as { mergeRecheckAt?: Date | null }).mergeRecheckAt).toBeTruthy()
    // A leitura da mesa não a trata como turno perdido (o estado nunca virou running).
    await getWorkbench(String(model.docs[0]!._id)).catch(() => undefined)
    expect(doc().runState).toBe('failed')

    // O banco volta; a varredura seguinte (2 min depois) encontra a reserva abandonada já expirada.
    down = false
    outage = false
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 2 * 60_000)
    try {
      await watchPullRequests()
      await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    } finally {
      vi.useRealTimers()
      spy.mockRestore()
    }
    expect(calls.map((call) => call.stage)).toEqual(['resolving_conflicts'])
  })

  it('reserva expirada: a chamada que retoma depois da substituta não apaga o turno ativo nem inicia outro', async () => {
    const { isWorkbenchActive } = await import('@/features/agentic/server/hub')
    const wb = await refusedPending()
    const id = String(wb._id)
    let finishTurn: (value: unknown) => void = () => undefined
    const calls: string[] = []
    mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string }) => {
      calls.push(request.stage)
      await new Promise((resolve) => (finishTurn = resolve))
      return succeeded('```json\n{"ok": true, "sha": "abc1234"}\n```')
    })
    let release: (value: { available: boolean; reason: null }) => void = () => undefined
    // A reconferência reserva e fica parada na checagem de disponibilidade por mais que a validade da reserva.
    mocks.availability.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
    const rechecking = handleMergeRecheck(id, CONFLICTED)
    await vi.waitFor(() => expect(mocks.availability).toHaveBeenCalledTimes(1))
    const claim = (model.docs[0] as { turnClaim: { id: string; at: Date } }).turnClaim
    claim.at = new Date(Date.now() - 5 * 60_000)

    // O dono toma a reserva expirada e a resolução começa (registrada no hub).
    mocks.githubRequest.mockResolvedValue(CONFLICTED)
    await retry(id)
    await vi.waitFor(() => expect(calls).toEqual(['resolving_conflicts']))
    expect(isWorkbenchActive(id)).toBe(true)

    // A chamada antiga retoma: recebe a recusa sem tocar no registro do turno ativo.
    release({ available: true, reason: null })
    expect(await rechecking).toBe('skipped')
    expect(isWorkbenchActive(id)).toBe(true)
    await getWorkbench(id).catch(() => undefined)
    expect(doc().runState).toBe('running')
    expect(doc().stage).toBe('resolving_conflicts')
    await expect(retry(id)).rejects.toBeTruthy()

    finishTurn(undefined)
    await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    expect(calls).toEqual(['resolving_conflicts'])
    expect(isWorkbenchActive(id)).toBe(false)
  })

  it('reserva expirada na ordem inversa: a chamada vencida chega primeiro ao hub e a dona atual ainda inicia o turno', async () => {
    const { isWorkbenchActive } = await import('@/features/agentic/server/hub')
    const calls = turns()
    const wb = await refusedPending()
    const id = String(wb._id)
    let releaseOld: (value: { available: boolean; reason: null }) => void = () => undefined
    let releaseNew: (value: { available: boolean; reason: null }) => void = () => undefined
    mocks.availability
      .mockImplementationOnce(() => new Promise((resolve) => (releaseOld = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (releaseNew = resolve)))
    // A reconferência reserva e fica parada até a reserva vencer.
    const rechecking = handleMergeRecheck(id, CONFLICTED)
    await vi.waitFor(() => expect(mocks.availability).toHaveBeenCalledTimes(1))
    const claim = (model.docs[0] as { turnClaim: { id: string; at: Date } }).turnClaim
    const oldClaimId = claim.id
    claim.at = new Date(Date.now() - 5 * 60_000)

    // O dono toma a reserva vencida e fica parado na checagem de disponibilidade.
    mocks.githubRequest.mockResolvedValue(CONFLICTED)
    const retrying = retry(id)
    await vi.waitFor(() => expect(mocks.availability).toHaveBeenCalledTimes(2))
    expect((model.docs[0] as { turnClaim: { id: string } }).turnClaim.id).not.toBe(oldClaimId)

    // A chamada vencida chega primeiro ao hub e fica segurada na gravação condicional do início.
    const updateOne = (AgenticWorkbench as unknown as { updateOne: (...args: unknown[]) => Promise<unknown> }).updateOne
    let releaseWrite: () => void = () => undefined
    let oldWriteHeld = false
    const spy = vi.spyOn(AgenticWorkbench as unknown as { updateOne: (filter: Record<string, unknown>, update: unknown) => Promise<unknown> }, 'updateOne').mockImplementation(async (filter, update) => {
      if (filter['turnClaim.id'] === oldClaimId && !oldWriteHeld) {
        oldWriteHeld = true
        await new Promise<void>((resolve) => (releaseWrite = resolve))
      }
      return updateOne(filter, update)
    })
    try {
      releaseOld({ available: true, reason: null })
      await vi.waitFor(() => expect(oldWriteHeld).toBe(true))
      expect(isWorkbenchActive(id)).toBe(true)

      // A dona atual chega com o hub ocupado pela vencida: espera, em vez de desistir.
      releaseNew({ available: true, reason: null })
      await new Promise((resolve) => setTimeout(resolve, 20))
      releaseWrite()

      expect(await rechecking).toBe('skipped')
      await retrying
      await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    } finally {
      spy.mockRestore()
    }
    expect(calls.map((call) => call.stage)).toEqual(['resolving_conflicts'])
    expect(isWorkbenchActive(id)).toBe(false)
  })

  it('PR fechado sem merge na reconferência: avisa o fechamento e não resolve; reaberto, volta a ser acompanhado', async () => {
    await centrals.create({ _id: 'c1', config: central(true).config })
    const calls = turns()
    await refusedPending()
    mocks.githubRequest.mockResolvedValue({ ...CONFLICTED, state: 'closed' })
    await watchPullRequests()

    expect(calls).toHaveLength(0)
    expect(doc().pr.state).toBe('closed')
    expect(mocks.publish).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ type: 'notice', message: 'O PR #7 foi fechado sem merge. Reabra o PR no GitHub ou exclua a mesa.' }))
    expect((doc().pr as { mergeRecheckAt?: Date | null }).mergeRecheckAt).toBeTruthy()

    // Reaberto no GitHub: a próxima varredura volta a acompanhar o PR e inicia a resolução.
    mocks.githubRequest.mockResolvedValue({ ...CONFLICTED, state: 'open' })
    await watchPullRequests()
    await vi.waitFor(() => expect(doc().stage).toBe('pr_open'))
    expect(calls.map((call) => call.stage)).toEqual(['resolving_conflicts'])
    expect(doc().pr.state).toBe('open')
  })

  it('PR mergeado na reconferência com falha transitória: a mesa continua elegível e a varredura seguinte conclui, sem reenviar o merge', async () => {
    await centrals.create({ _id: 'c1', config: central(true).config })
    const calls = turns()
    await refusedPending()
    mocks.githubRequest.mockResolvedValue({ ...MERGED, state: 'closed' })
    // A reconferência carrega a mesa; a conclusão falha ao carregar a central.
    mocks.loadCentral.mockResolvedValueOnce(central(true)).mockRejectedValueOnce(new Error('Mongo indisponível'))
    await watchPullRequests()

    expect(doc().stage).toBe('merging_pr')
    expect((doc().pr as { mergeRecheckAt?: Date | null }).mergeRecheckAt).toBeTruthy()

    await watchPullRequests()
    await vi.waitFor(() => expect(doc().stage).toBe('done'))
    expect(doc().pr.state).toBe('merged')
    expect(calls).toHaveLength(0)
  })
})
