import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/features/agentic/server/verification-service',()=>({startVerification:vi.fn()}))

/**
 * Execução única do guia da entrega (OPE-285) no fluxo real da mesa, com o módulo do guia real. O agente, o git e o banco
 * são simulados. Cada execução abre uma sessão do OpenCode (`session.create`): é ela que se conta aqui.
 */

const guide = vi.hoisted(() => ({ create: vi.fn(), revision: vi.fn(), run: vi.fn() }))
const mocks = vi.hoisted(() => ({
  prepareHub: vi.fn(),
  publish: vi.fn(),
  publishAgentic: vi.fn(async () => undefined),
  loadCentral: vi.fn(),
  repoForProject: vi.fn(),
  shell: vi.fn(async () => ({ exitCode: 0, stdout: '', stderr: '' })),
  syncTimer: vi.fn(async () => undefined),
  pumpQueue: vi.fn(async () => undefined),
  recordAudit: vi.fn(async () => undefined),
  runTurn: vi.fn(),
  runBuild: vi.fn(),
  allocatePort: vi.fn(async () => 4010),
  moveTask: vi.fn(async () => undefined),
  getTask: vi.fn(),
  availability: vi.fn(async () => ({ available: true, reason: null })),
  settings: vi.fn(),
  prepare: vi.fn(),
  buildDraft: vi.fn(),
  publishPreview: vi.fn(),
  /** Turnos vivos neste processo, como no hub real. */
  active: new Set<string>(),
}))

vi.unmock('@/features/delivery-guide/server/workflow-hook')
const builtVersion = vi.hoisted(() => vi.fn())
vi.mock('@/features/agentic/server/preview-version', () => ({ readBuiltVersion: builtVersion }))
vi.mock('@/features/delivery-guide/server/models', async () => ({ DeliveryGuide: (await import('../../helpers/memory-model')).memoryModel(), deliveryGuideDb: vi.fn(async () => undefined) }))
vi.mock('@/features/delivery-guide/server/revision', async (original) => ({ ...(await original<typeof import('@/features/delivery-guide/server/revision')>()), readRevision: guide.revision }))
vi.mock('@/lib/ai/opencode-run', () => ({ runAgentTurn: guide.run }))
// Observações do Agente Opex: consultariam o banco a cada mudança de etapa.
vi.mock('@/features/opex-agent/server/watch-events', () => ({ watchWorkbenchChanged: vi.fn(async () => undefined) }))
vi.mock('@/features/architect-agent/server/generate', () => ({ withTimeout: (promise: Promise<unknown>) => promise }))
const hostShell = vi.hoisted(() => vi.fn())
vi.mock('@/features/sentinel-agent/server/host-shell', () => ({ runHostCommandFull: hostShell }))
vi.mock('@/features/agentic/server/plugin-workflow', async () => {
  const actual = await vi.importActual<typeof import('@/features/agentic/server/plugin-workflow')>('@/features/agentic/server/plugin-workflow')
  return {
    workbenchKindFor: actual.workbenchKindFor,
    pluginClientName: async () => null,
    preparePluginImplementation: mocks.prepare,
    buildPluginDraft: mocks.buildDraft,
    publishPluginPreview: mocks.publishPreview,
  }
})

// Métricas dos agentes (OPE-122): o registro dos fatos é mockado (sem banco nem consulta real).
vi.mock('@/features/agent-metrics/server/record', () => ({ recordWorkbenchEvent: vi.fn(async () => undefined), recordPrReviewReplanned: vi.fn(async () => undefined), recordAgentEvent: vi.fn(), recordAgentRun: vi.fn() }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.recordAudit, AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR', CRIAR: 'CRIAR', APROVAR: 'APROVAR' } }))
// Builder Machine desativada: o build e a limpeza seguem no servidor.
vi.mock('@/features/local-docker/server/active', () => ({ isBuilderMachineActive: async () => false }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }, loggerFor: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client', () => ({
  runOpencodeShell: mocks.shell,
  getOpencodeClient: vi.fn(async () => ({
    session: {
      get: async () => ({ id: 'sess-1', location: { directory: '/home/u/app/worktrees/ope-285' } }),
      // Só o agente do guia abre sessão aqui: a mesa já tem a dela.
      create: guide.create,
      remove: async () => undefined,
      form: { cancel: async () => undefined },
    },
    permission: { reply: async () => undefined },
  })),
}))
// Refinamento na mesa (OPE-137): a tarefa não tem refinamento (abre direto no planejamento).
vi.mock('@/features/refinement/server/service', () => ({ refinementSnapshot: vi.fn(async () => null), releaseRefinementSession: vi.fn(async () => undefined) }))
vi.unmock('@/features/agentic/server/build-job-cleanup')
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  const workbench = memoryModel()
  // O schema real aplica `startedAt` por padrão; o dublê em memória precisa do mesmo default.
  const baseCreate = workbench.create
  workbench.create = (doc: Record<string, unknown>) => baseCreate({ startedAt: new Date(), ...doc })
  return { AgenticWorkbench: workbench, AgenticCentral: memoryModel(), AgenticBuildJob: memoryModel(), AgenticEvent: memoryModel(), AgenticBuild: memoryModel() }
})
vi.mock('@/features/agentic/server/centrals', () => ({
  loadCentral: mocks.loadCentral,
  repoForProject: mocks.repoForProject,
  publishAgentic: mocks.publishAgentic,
  entryColumnForProject: vi.fn(async () => null),
}))
vi.mock('@/features/agentic/server/hub', () => ({
  prepareHub: mocks.prepareHub,
  publishWorkbenchEvent: mocks.publish,
  isWorkbenchActive: (id: string) => mocks.active.has(id),
  tryMarkWorkbenchActive: (id: string) => !mocks.active.has(id) && Boolean(mocks.active.add(id)),
  clearWorkbenchActive: (id: string) => void mocks.active.delete(id),
  abortWorkbenchRun: vi.fn(),
  dropWorkbenchEvents: vi.fn(),
  flushWorkbenchEvents: vi.fn(async () => undefined),
  subscribeWorkbench: vi.fn(),
  listWorkbenchEvents: vi.fn(),
}))
vi.mock('@/features/agentic/server/log', () => ({ centralLogger: () => ({ info: vi.fn(), step: vi.fn(), success: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))
vi.mock('@/features/agentic/server/ports', () => ({ releasePreviewPort: vi.fn(async () => undefined), allocatePreviewPort: mocks.allocatePort, waitForPreview: vi.fn(async () => true) }))
vi.mock('@/features/agentic/server/timer-sync', () => ({ syncWorkbenchTimer: mocks.syncTimer, accumulateWorkPeriodUsage: vi.fn(), closeOrphanWorkPeriods: vi.fn(async () => 0) }))
vi.mock('@/features/agentic/server/session-cleanup', () => ({ deleteWorkbenchSession: vi.fn(async () => true), flushPendingSessionDeletions: vi.fn(async () => undefined) }))
vi.mock('@/features/agentic/server/queue', () => ({ pumpCentralQueue: mocks.pumpQueue }))
// A fila do build não entra neste teste: a mesa em PR automático não deve passar por ela.
vi.mock('@/features/agentic/server/build-queue', () => ({ buildQueuePosition: vi.fn(async () => null), buildQueuePositions: vi.fn(async () => new Map()), pumpBuildQueue: vi.fn() }))
vi.mock('@/features/agentic/server/settings', () => ({ loadAgenticSettings: mocks.settings, agenticAvailability: mocks.availability }))
vi.mock('@/features/agentic/server/runner', () => ({ runAgentTurn: mocks.runTurn }))
// O app roda o comando do build no host (aba Build).
vi.mock('@/features/agentic/server/preview-build', () => ({ runPreviewBuild: mocks.runBuild, releasePreviewBuild: vi.fn(async () => true) }))
vi.mock('@/features/tasks/server/service', () => ({ getTask: mocks.getTask, moveTask: mocks.moveTask }))
vi.mock('@/features/ai/task-context-prompt', () => ({ buildTaskContextPrompt: vi.fn(() => 'tarefa') }))
// OPE-117: memórias (contexto e MCP) mockadas, para o turno não depender do Engramind nem do OpenCode.
vi.mock('@/features/ai/server/agent-memory-context', async () => (await import('../../helpers/memory-context')).memoryContextModule())
vi.mock('@/features/ai/server/self-memory/settings', async () => (await import('../../helpers/memory-context')).selfMemorySettingsModule())
vi.mock('@/features/ai/server/self-memory/mcp', async () => (await import('../../helpers/memory-context')).selfMemoryMcpModule())

import { AgenticBuildJob, AgenticWorkbench } from '@/lib/db/models/Agentic'
import { DEFAULT_AGENTIC_SETTINGS, defaultCentralConfig } from '@/features/agentic/schemas'
import { BUILD_JOB_GRACE_MS, processPendingBuildJobs } from '@/features/agentic/server/build-job-cleanup'
import { releasePreviewBuild } from '@/features/agentic/server/preview-build'
import { approve, handlePrCiFailure, handlePrConflict, implement, requestCorrection, retry, startBuildTurn } from '@/features/agentic/server/workflow'
import { DeliveryGuide } from '@/features/delivery-guide/server/models'
import { getDeliveryGuide, requestDeliveryGuide } from '@/features/delivery-guide/server/guides'
import { guideItemLink } from '@/features/delivery-guide/view-state'
import { toWorkbenchDto } from '@/features/agentic/server/dto'
import type { IAgenticWorkbench } from '@/lib/db/models/Agentic'

type Docs = { docs: Record<string, unknown>[]; create: (doc: Record<string, unknown>) => Promise<{ _id: string }> }
const benches = AgenticWorkbench as unknown as Docs
const guides = DeliveryGuide as unknown as Docs
const jobs = AgenticBuildJob as unknown as Docs
/** Jobs de build ainda por limpar no host. */
const pendingJobs = () => jobs.docs.map((job) => job._id)

const workbench = async (overrides: Record<string, unknown> = {}) =>
  String(
    (
      await benches.create({
        centralId: 'c1',
        taskId: 't1',
        taskCode: 'OPE-285',
        taskTitle: 'Execução única',
        stage: 'build_queued',
        runState: 'idle',
        sessionId: 'sess-1',
        sessionDirectory: '/home/u/app',
        branch: 'feat/ope-285',
        worktreePath: '/home/u/app/worktrees/ope-285',
        composeProject: 'app-ope-285',
        port: 4010,
        agenticFlow: 'preview',
        pr: null,
        plans: [{ version: 1, text: '# Plano', feedback: null, createdAt: new Date() }],
        pendingSessionDeletions: [],
        deliveryGuide: null,
        guideAutoRun: null,
        guideTicket: 0,
        ...overrides,
      })
    )._id,
  )

const CI = { headBranch: 'feat/ope-285', headSha: 'head-1', failures: [{ id: 'check:1', name: 'test', url: 'https://github.com/org/app/actions/runs/1/job/1', runId: 1, jobId: 1, summary: 'falhou' }], key: 'head-1:check:1', rerunAllowed: true, attempt: 1 }
const CONFLICT = { baseBranch: 'main', headBranch: 'feat/ope-285', baseSha: 'base-1', headSha: 'head-1' }

const succeeded = (text: string) => ({ outcome: 'succeeded', text, message: null, costUsd: 0, durationMs: 1 })
const answer = (...titles: string[]) => succeeded(JSON.stringify({ items: titles.map((title) => ({ title, where: 'Topo', steps: ['Abra'], expected: 'Aparece' })) }))
const version = (name: string) => ({ fingerprint: name, tree: `tree-${name}`, base: 'base' })
const doc = () => benches.docs[0]!
const runs = () => guide.create.mock.calls.length
const waitForStage = (stage: string) => vi.waitFor(() => expect({ stage: doc().stage, error: doc().error ?? null }).toEqual({ stage, error: null }))
/** Todas as conferências pedidas pela mesa terminaram. */
const settled = (ticket: number) => vi.waitFor(() => expect([doc().guideTicket, (doc().deliveryGuide as { ticket: number } | null)?.ticket]).toEqual([ticket, ticket]))
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  return { promise: new Promise<T>((done) => (resolve = done)), resolve: (value: T) => resolve(value) }
}

beforeEach(async () => {
  // Trabalho em segundo plano do caso anterior termina antes das contagens deste.
  await new Promise((resolve) => setTimeout(resolve, 20))
  vi.clearAllMocks()
  mocks.active.clear()
  benches.docs.length = 0
  guides.docs.length = 0
  jobs.docs.length = 0
  const config = defaultCentralConfig('/home/u/app')
  mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: { ...config, environment: { ...config.environment, backupDatabase: false } } })
  mocks.repoForProject.mockResolvedValue({ repo: 'org/app', repoUrl: 'https://github.com/org/app' })
  mocks.settings.mockResolvedValue({ settings: DEFAULT_AGENTIC_SETTINGS })
  mocks.getTask.mockResolvedValue({ id: 't1', code: 'OPE-285', title: 'Execução única', description: 'Pedido', technicalSpec: null })
  mocks.runBuild.mockResolvedValue({ exitCode: 0, tail: '' })
  builtVersion.mockResolvedValue('v1')
  mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string }) =>
    succeeded(request.stage === 'opening_pr' ? '```json\n{"url":"https://github.com/org/app/pull/9","number":9}\n```' : '```json\n{"ok": true, "sha": "abc1234"}\n```'),
  )
  guide.create.mockImplementation(async () => ({ id: 'guia-1' }))
  guide.revision.mockReset().mockResolvedValue(version('v1'))
  hostShell.mockResolvedValue({ exitCode: 0, output: 'DONE\n' })
  guide.run.mockResolvedValue(answer('Mudança 1', 'Mudança 2', 'Mudança 3'))
})

describe('uma execução automática por mesa', () => {
  it('prévia e depois PR: executa ao subir a prévia e o PR reaproveita', async () => {
    const build = deferred<{ exitCode: number; tail: string }>()
    mocks.runBuild.mockReturnValue(build.promise)
    const id = await workbench()
    await startBuildTurn(id)
    // Em paralelo ao build, que ainda não terminou.
    await vi.waitFor(async () => expect((await getDeliveryGuide(id)).state).toBe('done'))
    expect(doc().stage).toBe('building')
    expect(runs()).toBe(1)
    build.resolve({ exitCode: 0, tail: '' })
    await waitForStage('preview')
    await approve(id)
    await waitForStage('pr_open')
    // Início e fim do build, início e confirmação do PR: dois inícios (1 cada) e duas publicações (2 cada).
    await settled(6)
    expect(runs()).toBe(1)
    // Vários itens, uma execução.
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, items: [{ title: 'Mudança 1' }, { title: 'Mudança 2' }, { title: 'Mudança 3' }] })
  })

  it('PR direto: executa ao começar a abrir o PR', async () => {
    const pr = deferred<unknown>()
    mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string }) => (request.stage === 'opening_pr' ? pr.promise : succeeded('ok')))
    const id = await workbench({ stage: 'plan_review', agenticFlow: 'auto_pr' })
    await implement(id)
    await vi.waitFor(() => expect(runs()).toBe(1))
    expect(doc().stage).toBe('opening_pr')
    pr.resolve(succeeded('```json\n{"url":"https://github.com/org/app/pull/9","number":9}\n```'))
    await waitForStage('pr_open')
    await settled(3)
    expect(runs()).toBe(1)
    expect(mocks.runBuild).not.toHaveBeenCalled()
  })

  it('código alterado no build, no conflito e no CI: nenhuma outra execução, e o guia fica como da versão anterior', async () => {
    const build = deferred<{ exitCode: number; tail: string }>()
    mocks.runBuild.mockReturnValue(build.promise)
    const id = await workbench()
    await startBuildTurn(id)
    await vi.waitFor(async () => expect((await getDeliveryGuide(id)).state).toBe('done'))
    const outdated = { state: 'done', previous: true, checking: false, canGenerate: true, error: null }

    guide.revision.mockResolvedValue(version('v2'))
    build.resolve({ exitCode: 0, tail: '' })
    await waitForStage('preview')
    await settled(3)
    expect(await getDeliveryGuide(id)).toMatchObject(outdated)

    await approve(id)
    await waitForStage('pr_open')
    await settled(6)

    guide.revision.mockResolvedValue(version('v3'))
    expect(await handlePrConflict(id, CONFLICT)).toBe(true)
    await waitForStage('pr_open')
    await settled(8)

    guide.revision.mockResolvedValue(version('v4'))
    expect(await handlePrCiFailure(id, CI)).toBe(true)
    await waitForStage('pr_open')
    await settled(10)

    expect(runs()).toBe(1)
    expect(await getDeliveryGuide(id)).toMatchObject(outdated)
    // Só o pedido do dono gera o guia da versão nova.
    await requestDeliveryGuide(id)
    await vi.waitFor(async () => expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false }))
    expect(runs()).toBe(2)
  })

  it('código corrigido ao abrir o PR: o guia gerado de novo não abre a prévia, que ainda é a da versão anterior', async () => {
    const withRoute = (title: string) => succeeded(JSON.stringify({ items: [{ title, where: 'Topo', steps: ['Abra'], expected: 'Aparece', route: { path: '/tarefas', file: 'src/app/tarefas/page.tsx' } }] }))
    guide.run.mockResolvedValue(withRoute('Antes'))
    hostShell.mockResolvedValue({ exitCode: 0, output: 'OK r 0\nDONE\n' })
    const link = async () => {
      const dto = await getDeliveryGuide(id)
      return guideItemLink(dto.items[0]!, dto, toWorkbenchDto(doc() as unknown as IAgenticWorkbench))
    }
    const id = await workbench()
    await startBuildTurn(id)
    await waitForStage('preview')
    await settled(3)
    await vi.waitFor(async () => expect((await getDeliveryGuide(id)).state).toBe('done'))
    expect(await link()).toMatch(/:4010\/tarefas$/)

    mocks.runTurn.mockImplementation(async () => {
      guide.revision.mockResolvedValue(version('v2'))
      return succeeded('```json\n{"url":"https://github.com/org/app/pull/9","number":9}\n```')
    })
    await approve(id)
    await waitForStage('pr_open')
    await settled(6)
    expect(await getDeliveryGuide(id)).toMatchObject({ previous: true, canGenerate: true })

    guide.run.mockResolvedValue(withRoute('Depois'))
    await requestDeliveryGuide(id)
    await vi.waitFor(async () => expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, items: [{ title: 'Depois', previewPath: '/tarefas' }] }))
    expect(doc().previewHealthy).toBe(true)
    expect(await link()).toBeNull()
  })

  it('build corrigido e refeito: vale a versão do comando que subiu a prévia', async () => {
    mocks.runBuild.mockResolvedValueOnce({ exitCode: 1, tail: 'erro' }).mockResolvedValueOnce({ exitCode: 0, tail: '' })
    builtVersion.mockResolvedValue('v2')
    const id = await workbench()
    await startBuildTurn(id)
    await waitForStage('preview')
    await vi.waitFor(() => expect(doc().previewFingerprint).toBe('v2'))
    // Só o build que passou é lido.
    expect(builtVersion).toHaveBeenCalledTimes(1)
  })

  it('"Gerar prévia" desligada durante o build: a prévia no ar também guarda a versão dela', async () => {
    mocks.runBuild.mockImplementationOnce(async () => {
      doc().agenticFlow = 'auto_pr'
      return { exitCode: 0, tail: '' }
    })
    const id = await workbench()
    await startBuildTurn(id)
    await waitForStage('pr_open')
    await vi.waitFor(() => expect(doc().previewFingerprint).toBe('v1'))
  })

  it('leitura do guia que nunca responde: o build começa e a prévia sobe mesmo assim', async () => {
    guide.revision.mockReturnValue(new Promise(() => undefined))
    const id = await workbench()
    await startBuildTurn(id)
    await waitForStage('preview')
    expect(guide.revision.mock.calls[0]![1]).toMatchObject({ plainFiles: false })
    expect(builtVersion.mock.calls[0]!.slice(0, 2)).toEqual([{ worktree: '/home/u/app/worktrees/ope-285', baseRef: 'origin/main' }, { jobId: expect.stringMatching(/^build-/) }])
    await vi.waitFor(() => expect(doc().previewFingerprint).toBe('v1'))
  })

  it.each(['preview', 'pr_open'])('leitura da versão que não responde: a mesa chega a %s sem esperar, e a versão entra depois', async (stage) => {
    const reading = deferred<string | null>()
    builtVersion.mockReturnValue(reading.promise)
    mocks.runBuild.mockImplementationOnce(async () => {
      if (stage === 'pr_open') doc().agenticFlow = 'auto_pr'
      return { exitCode: 0, tail: '' }
    })
    const id = await workbench()
    await startBuildTurn(id)
    await waitForStage(stage)
    expect(builtVersion).toHaveBeenCalled()
    expect(doc()).toMatchObject({ previewHealthy: true, previewFingerprint: null })
    // A data do job no host é a prova da versão: ele só sai depois da leitura.
    expect(releasePreviewBuild).not.toHaveBeenCalled()
    // As conferências do guia também publicam: só depois delas a publicação contada é a da versão.
    await settled(stage === 'preview' ? 3 : 6)
    await new Promise((resolve) => setTimeout(resolve, 20))
    mocks.publishAgentic.mockClear()
    reading.resolve('v1')
    await vi.waitFor(() => expect(doc().previewFingerprint).toBe('v1'))
    await vi.waitFor(() => expect(mocks.publishAgentic).toHaveBeenCalledWith({ centralId: 'c1', workbenchId: id, taskId: 't1' }))
    expect(releasePreviewBuild).toHaveBeenCalledTimes(1)
  })

  it('app reiniciado com a mesa já na prévia e a leitura pela metade: a rotina tira o job do host, sem refazer o build nem chamar o agente', async () => {
    // A leitura nunca termina: é o app que caiu no meio dela.
    builtVersion.mockReturnValueOnce(new Promise(() => undefined))
    guide.create.mockResolvedValue({ id: 'guia' })
    const id = await workbench()
    await startBuildTurn(id)
    await waitForStage('preview')
    await settled(3)
    const job = doc().previewVersionFor as string
    expect(pendingJobs()).toEqual([job])
    const before = { builds: mocks.runBuild.mock.calls.length, turns: mocks.runTurn.mock.calls.length, guides: runs() }

    // Dentro da folga, a leitura ainda pode precisar do job.
    expect(await processPendingBuildJobs()).toBe(0)
    expect(releasePreviewBuild).not.toHaveBeenCalled()

    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + BUILD_JOB_GRACE_MS + 1_000)
    try {
      expect(await processPendingBuildJobs()).toBe(1)
      expect(await processPendingBuildJobs()).toBe(0)
    } finally {
      now.mockRestore()
    }
    expect(vi.mocked(releasePreviewBuild).mock.calls).toEqual([[job]])
    expect(pendingJobs()).toEqual([])
    expect(doc()).toMatchObject({ stage: 'preview', runState: 'idle', previewHealthy: true })
    expect({ builds: mocks.runBuild.mock.calls.length, turns: mocks.runTurn.mock.calls.length, guides: runs() }).toEqual(before)
  })

  it.each([['que passou', 0], ['que falhou de vez', 124]])('build %s: o job sai do host e não fica pendência', async (_name, exitCode) => {
    mocks.runBuild.mockResolvedValueOnce({ exitCode, tail: '' })
    guide.create.mockResolvedValue({ id: 'guia' })
    await startBuildTurn(await workbench())
    await vi.waitFor(() => expect(releasePreviewBuild).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(pendingJobs()).toEqual([]))
  })

  it.each(['v1', null])('leitura (%s) que termina depois de outro build começar: não vale para a prévia nova nem avisa sobre ela', async (late) => {
    const first = deferred<string | null>()
    const second = deferred<string | null>()
    builtVersion.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const id = await workbench()
    await startBuildTurn(id)
    await waitForStage('preview')
    Object.assign(doc(), { stage: 'build_queued', runState: 'idle' })
    await startBuildTurn(id)
    await waitForStage('preview')
    await vi.waitFor(() => expect(builtVersion).toHaveBeenCalledTimes(2))
    first.resolve(late)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(doc().previewFingerprint).toBeNull()
    expect(mocks.publish).not.toHaveBeenCalledWith(id, expect.objectContaining({ message: expect.stringContaining('Abrir na prévia') }))
    second.resolve('v2')
    await vi.waitFor(() => expect(doc().previewFingerprint).toBe('v2'))
  })

  it('build novo: a versão da prévia anterior deixa de valer assim que o comando começa', async () => {
    const id = await workbench({ previewFingerprint: 'antiga' })
    const build = deferred<{ exitCode: number; tail: string }>()
    mocks.runBuild.mockReturnValue(build.promise)
    await startBuildTurn(id)
    await vi.waitFor(() => expect(mocks.runBuild).toHaveBeenCalled())
    expect(doc().previewFingerprint).toBeNull()
    build.resolve({ exitCode: 0, tail: '' })
    await waitForStage('preview')
  })

  it('build sem prova da versão: a prévia segue, sem links, e a mesa avisa', async () => {
    builtVersion.mockResolvedValue(null)
    const id = await workbench()
    await startBuildTurn(id)
    await waitForStage('preview')
    expect(doc()).toMatchObject({ previewHealthy: true, previewFingerprint: null })
    await vi.waitFor(() => expect(mocks.publish).toHaveBeenCalledWith(id, expect.objectContaining({ type: 'notice', level: 'warn', message: expect.stringContaining('Abrir na prévia') })))
  })

  it('guia que falhou e build repetido: não executa de novo nem segura a mesa', async () => {
    guide.run.mockResolvedValue({ outcome: 'failed', text: '', message: 'sem crédito' })
    mocks.runBuild.mockResolvedValueOnce({ exitCode: null, tail: 'O comando sumiu do host' })
    const id = await workbench()
    await startBuildTurn(id)
    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    await vi.waitFor(async () => expect((await getDeliveryGuide(id)).state).toBe('failed'))
    await retry(id)
    // A fila do build é simulada: a vez da mesa chega aqui.
    expect(doc().stage).toBe('build_queued')
    await startBuildTurn(id)
    await waitForStage('preview')
    await approve(id)
    await waitForStage('pr_open')
    await settled(7)
    expect(runs()).toBe(1)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'failed', error: 'sem crédito', canGenerate: true })
  })

  it('guia que nunca termina: a prévia e o PR seguem, e nada é executado de novo', async () => {
    guide.run.mockReturnValue(new Promise(() => undefined))
    const id = await workbench()
    await startBuildTurn(id)
    await waitForStage('preview')
    await approve(id)
    await waitForStage('pr_open')
    await settled(6)
    expect(runs()).toBe(1)
    expect((await getDeliveryGuide(id)).state).toBe('generating')
  })

  it('PR que já estava aberto sem guia: conflito e CI não executam o agente, e o dono pode gerar', async () => {
    const id = await workbench({ stage: 'pr_open', pr: { number: 9, url: 'https://github.com/org/app/pull/9', state: 'open', mergedAt: null, mergeCommitSha: null, lastReviewId: 0, lastCommentId: 0, closedNotified: false, conflictBaseSha: null, conflictHeadSha: null } })
    expect(await handlePrConflict(id, CONFLICT)).toBe(true)
    await waitForStage('pr_open')
    await settled(2)
    expect(await handlePrCiFailure(id, CI)).toBe(true)
    await waitForStage('pr_open')
    await settled(4)
    expect(runs()).toBe(0)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'none', canGenerate: true })
  })
})

describe('mesa de plugin', () => {
  it('a primeira versão publicada executa; a seguinte só confere, e o dono gera de novo', async () => {
    const plugin = { pluginId: 'relogio', scope: 'owner', clientId: null, baseVersionId: null, draftVersionId: 'v1', workDir: '/home/u/app/worktrees/ope-285', approved: false, compileAttempts: 0, testAttempts: 0 }
    mocks.prepare.mockResolvedValue(plugin)
    mocks.buildDraft.mockResolvedValue({ ok: true, versionId: 'v1', number: 1 })
    mocks.publishPreview.mockResolvedValueOnce({ previewUrl: '/dashboard', number: 1, runtimeError: null, tree: 'tree-v1' }).mockResolvedValueOnce({ previewUrl: '/dashboard', number: 2, runtimeError: null, tree: 'tree-v2' })
    const id = await workbench({ kind: 'plugin', plugin, stage: 'plan_review', worktreePath: plugin.workDir })
    await implement(id)
    await waitForStage('preview')
    await vi.waitFor(async () => expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, onPreview: true }))
    expect(runs()).toBe(1)

    guide.revision.mockResolvedValue(version('v2'))
    // A correção volta ao planejador; a implementação do plano novo publica outra versão.
    mocks.runTurn.mockResolvedValue(succeeded('# Plano\n\n1. Trocar a cor\n2. Conferir\n3. Testar'))
    await requestCorrection(id, 'Troque a cor')
    await waitForStage('plan_review')
    await implement(id)
    await vi.waitFor(() => expect(mocks.publishPreview).toHaveBeenCalledTimes(2))
    await waitForStage('preview')
    await settled(4)
    expect(runs()).toBe(1)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, onPreview: false, canGenerate: true })

    await requestDeliveryGuide(id)
    await vi.waitFor(async () => expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, onPreview: true }))
    expect(runs()).toBe(2)
  })

  it('leitura do guia que nunca responde: a versão compila e vai para a prévia mesmo assim', async () => {
    guide.revision.mockReturnValue(new Promise(() => undefined))
    const plugin = { pluginId: 'relogio', scope: 'owner', clientId: null, baseVersionId: null, draftVersionId: 'v1', workDir: '/home/u/app/worktrees/ope-285', approved: false, compileAttempts: 0, testAttempts: 0 }
    mocks.prepare.mockResolvedValue(plugin)
    mocks.buildDraft.mockResolvedValue({ ok: true, versionId: 'v1', number: 1 })
    mocks.publishPreview.mockResolvedValue({ previewUrl: '/dashboard', number: 1, runtimeError: null, tree: 'tree-v1' })
    const id = await workbench({ kind: 'plugin', plugin, stage: 'plan_review', worktreePath: plugin.workDir })
    await implement(id)
    await waitForStage('preview')
    expect(doc().plugin).toMatchObject({ previewTree: 'tree-v1' })
    // A versão do plugin guarda só caminho e conteúdo: o guia lê a pasta pela mesma regra.
    expect(guide.revision.mock.calls[0]![1]).toMatchObject({ plainFiles: true })
  })
})
