import { beforeEach, describe, expect, it, vi } from 'vitest'
import {startVerification} from '@/features/agentic/server/verification-service'
import {approve,fixVerification,startPendingTurn} from '@/features/agentic/server/workflow'
vi.mock(import('@/features/agentic/server/verification-service'),async (original)=>({ ...await original(),startVerification:vi.fn() }))
vi.mock('@/features/agentic/server/verification-branch',()=>({cleanHead:async()=>'a'.repeat(40),contract:async()=>({ref:'main',revision:'abc',expected:['Tests','Types']}),publishBranch:mocks.push}))
vi.mock('@/features/github/client',()=>({githubRequest:mocks.github}))

/**
 * Fluxo da mesa (OPE-53): a tarefa pode ser preparada para **Publicar prévia** (padrão) ou
 * **PR automático**. No PR automático a implementação pula a prévia/fila do build e encadeia a
 * abertura do PR na mesma sessão; a porta da prévia nunca é reservada.
 */

const mocks = vi.hoisted(() => ({
  push:vi.fn(),github:vi.fn(),strict:vi.fn(),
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
  runBuild: vi.fn(async () => ({ exitCode: 0, tail: '' })),
  allocatePort: vi.fn(async () => 4010),
  moveTask: vi.fn(async () => undefined),
  getTask: vi.fn(),
  availability: vi.fn(async () => ({ available: true, reason: null })),
  settings: vi.fn(),
}))

// Métricas dos agentes (OPE-122): o registro dos fatos é mockado (sem banco nem consulta real).
vi.mock('@/features/agent-metrics/server/record', () => ({ recordWorkbenchEvent: vi.fn(async () => undefined), recordPrReviewReplanned: vi.fn(async () => undefined), recordAgentEvent: vi.fn(), recordAgentRun: vi.fn() }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.recordAudit,recordAuditStrict:mocks.strict, AcaoAuditoria: { APROVAR:'APROVAR', ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR', CRIAR: 'CRIAR' } }))
// Builder Machine desativada: o build e a limpeza seguem no servidor.
vi.mock('@/features/local-docker/server/active', () => ({ isBuilderMachineActive: async () => false }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client', () => ({
  runOpencodeShell: mocks.shell,
  getOpencodeClient: vi.fn(async () => ({
    session: {
      get: async () => ({ id: 'sess-1', location: { directory: '/home/u/app/worktrees/ope-53' } }),
      create: async () => ({ id: 'sess-1', location: { directory: '/home/u/app' } }),
    },
  })),
}))
// Refinamento na mesa (OPE-137): a tarefa não tem refinamento (abre direto no planejamento).
vi.mock('@/features/refinement/server/service', () => ({ refinementSnapshot: vi.fn(async () => null), releaseRefinementSession: vi.fn(async () => undefined) }))
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  const workbench = memoryModel()
  // O schema real aplica `startedAt` por padrão; o dublê em memória precisa do mesmo default.
  const baseCreate = workbench.create
  workbench.create = (doc: Record<string, unknown>) => baseCreate({ startedAt: new Date(), ...doc })
  return { AgenticWorkbench: workbench, AgenticCentral: memoryModel(), AgenticEvent: memoryModel(), AgenticBuild: memoryModel() }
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
  isWorkbenchActive: () => false,
  tryMarkWorkbenchActive: vi.fn(() => true),
  clearWorkbenchActive: vi.fn(),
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
vi.mock('@/features/agentic/server/preview-build', () => ({ runPreviewBuild: mocks.runBuild, releasePreviewBuild: vi.fn(async () => undefined) }))
vi.mock('@/features/tasks/server/service', () => ({ getTask: mocks.getTask, moveTask: mocks.moveTask }))
vi.mock('@/features/ai/task-context-prompt', () => ({ buildTaskContextPrompt: vi.fn(() => 'tarefa') }))
// OPE-117: memórias (contexto e MCP) mockadas, para o turno não depender do Engramind nem do OpenCode.
vi.mock('@/features/ai/server/agent-memory-context', async () => (await import('../../helpers/memory-context')).memoryContextModule())
vi.mock('@/features/ai/server/self-memory/settings', async () => (await import('../../helpers/memory-context')).selfMemorySettingsModule())
vi.mock('@/features/ai/server/self-memory/mcp', async () => (await import('../../helpers/memory-context')).selfMemoryMcpModule())

import { checkDeliveryGuide, ensureDeliveryGuide } from '@/features/delivery-guide/server/workflow-hook'
import { AgenticWorkbench } from '@/lib/db/models/Agentic'
import { DEFAULT_AGENTIC_SETTINGS, defaultCentralConfig } from '@/features/agentic/schemas'
import { implement, startWorkbench, retry } from '@/features/agentic/server/workflow'

const model = AgenticWorkbench as unknown as {
  docs: Record<string, unknown>[]
  create: (doc: Record<string, unknown>) => Promise<{ _id: string }>
}

const workbench = async (overrides: Record<string, unknown> = {}) =>
  model.create({
    centralId: 'c1',
    taskId: 't1',
    taskCode: 'OPE-53',
    taskTitle: 'Switch de fluxo',
    stage: 'plan_review',
    runState: 'idle',
    sessionId: 'sess-1',
    sessionDirectory: '/home/u/app',
    branch: 'feat/ope-53-fluxo',
    worktreePath: '/home/u/app/worktrees/ope-53',
    composeProject: 'app-ope-53',
    pr: null,
    plans: [{ version: 1, text: '# Plano', feedback: null, createdAt: new Date() }],
    pendingSessionDeletions: [],
    startedAt: new Date(),
    ...overrides,
  })

const succeeded = (text: string) => ({ outcome: 'succeeded', text, message: null, costUsd: 0, durationMs: 1 })
const waitForStage = (stage: string) => vi.waitFor(() => expect(model.docs[0]!.stage).toBe(stage))

beforeEach(() => {
  vi.clearAllMocks()
  model.docs.length = 0
  mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: defaultCentralConfig('/home/u/app') })
  mocks.repoForProject.mockResolvedValue(null)
  mocks.settings.mockResolvedValue({ settings: DEFAULT_AGENTIC_SETTINGS })
  mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string }) =>
    request.stage === 'opening_pr' ? succeeded('```json\n{"url":"https://github.com/org/app/pull/9","number":9}\n```') : succeeded('ok'),
  )
})

describe('fluxo Publicar prévia (padrão)', () => {
  const sha='a'.repeat(40)
  const verification={id:'ci',sha,branch:'feat/ope-53-fluxo',repo:'org/app',runId:123,runAttempt:1,status:'failed',kind:'code',waitingFix:true,jobs:[{id:23,name:'Vitest',conclusion:'failure',status:'completed',output:{summary:'AssertionError: valor inesperado'}}]}
  it('não registra aprovação excepcional se a reserva já pertence a outro turno',async()=>{
    mocks.getTask.mockResolvedValue({code:'OPE-53',title:'Teste'})
    mocks.repoForProject.mockResolvedValue({repo:'org/app'})
    const wb=await workbench({stage:'preview',publishedSha:sha,verification,turnClaim:{id:'outro',at:new Date()}})
    await expect(approve(wb._id,{approval:{id:'ci',sha,force:true}})).rejects.toMatchObject({code:'WORKBENCH_BUSY'})
    expect(mocks.strict).not.toHaveBeenCalled()
    expect(mocks.recordAudit).not.toHaveBeenCalledWith(expect.objectContaining({depois:expect.objectContaining({excepcional:true})}))
  })
  it('aplica limite e logs do CI sem exigir imagem publicada após falha de tipos',async()=>{
    mocks.repoForProject.mockResolvedValue({repo:'org/app'})
    const types={...verification,ciFixAttempts:1,jobs:[{...verification.jobs[0],name:'TypeScript',output:{summary:'error TS2345'}}]}
    const wb=await workbench({stage:'building',runState:'failed',failedImageVerification:'ci',publishedSha:null,verification:types})
    await fixVerification(wb._id,'ci')
    await vi.waitFor(()=>expect(mocks.runTurn).toHaveBeenCalledTimes(1))
    expect(mocks.runTurn.mock.calls[0]![1]).toMatchObject({stage:'fixing_ci',text:expect.stringContaining('error TS2345')})
    expect(model.docs[0]?.verification).toMatchObject({ciFixAttempts:2,waitingFix:false})
    await vi.waitFor(()=>expect(model.docs[0]?.runState).toBe('failed'))
  })
  it('recusa a aprovação de falha sem confirmação e protege a identidade da exceção',async()=>{
    mocks.getTask.mockResolvedValue({code:'OPE-53',title:'Teste'})
    mocks.repoForProject.mockResolvedValue({repo:'org/app'})
    const wb=await workbench({stage:'preview',publishedSha:sha,verification,previewUrl:'http://localhost:4100'})
    await expect(approve(wb._id)).rejects.toMatchObject({code:'VERIFICATION_CHANGED'})
    await expect(approve(wb._id,{approval:{id:'ci',sha:'b'.repeat(40),force:true}})).rejects.toMatchObject({code:'VERIFICATION_CHANGED'})
    await approve(wb._id,{approval:{id:'ci',sha,force:true}})
    await waitForStage('pr_open')
    expect(mocks.strict).toHaveBeenCalledWith(expect.objectContaining({depois:expect.objectContaining({sha,excepcional:true})}))
    expect(mocks.runTurn.mock.calls[0]![1].text).toContain(sha)
  })
  it('retoma a aprovação enfileirada com a mesma auditoria antes de abrir o PR',async()=>{
    mocks.getTask.mockResolvedValue({code:'OPE-53',title:'Teste'})
    mocks.repoForProject.mockResolvedValue({repo:'org/app'})
    const wb=await workbench({stage:'preview',publishedSha:sha,verification})
    await workbench({taskId:'outra',stage:'implementing',runState:'running'})
    mocks.loadCentral.mockResolvedValue({doc:{projectName:'App',projectId:'p1'},config:{...defaultCentralConfig('/home/u/app'),maxConcurrent:1}})
    mocks.strict.mockRejectedValueOnce(new Error('reinício'))
    await expect(approve(wb._id,{approval:{id:'ci',sha,force:true}})).rejects.toThrow('reinício')
    const event=mocks.strict.mock.calls[0]![0]
    expect(model.docs[0]?.pendingTurn).toMatchObject({action:'approve',approvalAudit:event})
    expect(mocks.runTurn).not.toHaveBeenCalled()
    model.docs.pop()
    mocks.strict.mockRejectedValueOnce({code:11000,keyValue:{_id:event.id}})
    await startPendingTurn(wb._id)
    await waitForStage('pr_open')
    expect(mocks.strict).toHaveBeenLastCalledWith(event)
    expect(mocks.strict.mock.invocationCallOrder[1]).toBeLessThan(mocks.runTurn.mock.invocationCallOrder[0]!)
  })
  it('corrige com logs e exige um novo commit',async()=>{
    mocks.repoForProject.mockResolvedValue({repo:'org/app'})
    const wb=await workbench({stage:'preview',publishedSha:sha,verification})
    await fixVerification(wb._id,'ci')
    await vi.waitFor(()=>expect(model.docs[0]?.runState).toBe('failed'))
    expect(mocks.runTurn.mock.calls[0]![1].text).toContain('AssertionError: valor inesperado')
    expect(model.docs[0]?.error).toContain('novo commit')
    expect(startVerification).not.toHaveBeenCalled()
  })
  it('a rotina encontra a reserva ao interromper a implementação antes do primeiro POST',async()=>{
    const real=await vi.importActual<typeof import('@/features/agentic/server/verification-service')>('@/features/agentic/server/verification-service')
    vi.mocked(startVerification).mockImplementationOnce(real.startVerification)
    mocks.repoForProject.mockResolvedValue({repo:'org/app'})
    const wb=await workbench({agenticFlow:'preview'})
    const pause=Promise.withResolvers<void>()
    mocks.push.mockReturnValueOnce(pause.promise)
    mocks.github.mockResolvedValue({workflow_run_id:7})
    try {
      await implement(wb._id)
      await vi.waitFor(()=>expect(mocks.push).toHaveBeenCalled())
      expect(model.docs[0]).toMatchObject({stage:'build_queued',runState:'idle',verification:{dispatch:{phase:'reserved'}}})
      expect(mocks.github).not.toHaveBeenCalled()
      await (await import('@/features/agentic/server/verification-watch')).watchVerifications()
      expect(model.docs[0]?.verification).toMatchObject({runId:7})
      expect(mocks.github).toHaveBeenCalledTimes(1)
    } finally { pause.resolve() }
  })
  it('ao fim da implementação vai para a fila do build, sem abrir PR', async () => {
    const wb = await workbench({ agenticFlow: 'preview' })

    await implement(wb._id)
    await waitForStage('build_queued')

    expect(model.docs[0]!.buildQueuedAt).toBeInstanceOf(Date)
    expect(startVerification).toHaveBeenCalledTimes(1)
    expect(model.docs[0]!.pr).toBeNull()
    expect(mocks.allocatePort).not.toHaveBeenCalled()
  })
})

describe('fluxo PR automático', () => {
  it('guia da entrega: começa junto com "Abrindo o PR" e é conferido ao abrir, sem segurar o PR', async () => {
    vi.mocked(ensureDeliveryGuide).mockReturnValue(new Promise(() => undefined))
    vi.mocked(checkDeliveryGuide).mockReturnValue(new Promise(() => undefined))
    let openPr: (value: unknown) => void = () => undefined
    mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string }) => (request.stage === 'opening_pr' ? new Promise((resolve) => (openPr = resolve)) : succeeded('ok')))
    const wb = await workbench({ agenticFlow: 'auto_pr' })
    await implement(wb._id)
    await vi.waitFor(() => expect(mocks.runTurn).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(ensureDeliveryGuide).toHaveBeenCalledTimes(1))
    openPr(succeeded('```json\n{"url":"https://github.com/org/app/pull/9","number":9}\n```'))
    await waitForStage('pr_open')
    expect(model.docs[0]!.guideTicket).toBe(1)
    await vi.waitFor(() => expect(checkDeliveryGuide).toHaveBeenCalledTimes(1))
    expect(ensureDeliveryGuide).toHaveBeenCalledTimes(1)
  })

  it('pula a prévia e abre o PR direto após a implementação', async () => {
    const wb = await workbench({ agenticFlow: 'auto_pr' })

    await implement(wb._id)
    await waitForStage('pr_open')

    const doc = model.docs[0]!
    expect(doc.buildQueuedAt ?? null).toBeNull()
    expect(doc.pr).toMatchObject({ number: 9, url: 'https://github.com/org/app/pull/9', state: 'open' })
    expect(mocks.allocatePort).not.toHaveBeenCalled()
    expect(mocks.publish).toHaveBeenCalledWith(wb._id, expect.objectContaining({ type: 'notice', message: expect.stringContaining('Geração de prévia desligada') }))
    expect(mocks.runTurn.mock.calls.map(([, request]) => request.stage)).toEqual(['implementing', 'opening_pr'])
  })

  it('a mesa copia o fluxo salvo na tarefa ao abrir', async () => {
    mocks.getTask.mockResolvedValue({ id: 't1', code: 'OPE-53', title: 'Switch', columnId: 'col', project: { id: 'p1' }, agenticFlow: 'auto_pr' })
    await startWorkbench('c1', 't1')
    expect(model.docs[0]!.agenticFlow).toBe('auto_pr')
  })

  it('tarefa sem fluxo definido abre no padrão Publicar prévia', async () => {
    mocks.getTask.mockResolvedValue({ id: 't2', code: 'OPE-54', title: 'Outra', columnId: 'col', project: { id: 'p1' }, agenticFlow: 'preview' })
    await startWorkbench('c1', 't2')
    expect(model.docs[0]!.agenticFlow).toBe('preview')
  })
})

describe('fluxo herdado do padrão da central (OPE-79)', () => {
  const centralWith = (publishPreview: boolean) => {
    const config = defaultCentralConfig('/home/u/app')
    config.environment.publishPreview = publishPreview
    mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config })
  }
  const task = (overrides: Record<string, unknown>) =>
    mocks.getTask.mockResolvedValue({ id: 't1', code: 'OPE-79', title: 'Fluxo herdado', columnId: 'col', project: { id: 'p1' }, agenticFlow: null, ...overrides })

  it('tarefa sem escolha usa o padrão da central (Publicar prévia)', async () => {
    centralWith(true)
    await task({})
    await startWorkbench('c1', 't1')
    expect(model.docs[0]!.agenticFlow).toBe('preview')
  })

  it('tarefa sem escolha usa o padrão da central (PR automático)', async () => {
    centralWith(false)
    await task({ agenticFlow: null })
    await startWorkbench('c1', 't1')
    expect(model.docs[0]!.agenticFlow).toBe('auto_pr')
  })

  it('a escolha da tarefa vence o padrão da central', async () => {
    centralWith(false)
    await task({ agenticFlow: 'preview' })
    await startWorkbench('c1', 't1')
    expect(model.docs[0]!.agenticFlow).toBe('preview')
  })

  it('a coluna "Ao abrir a mesa" herdada do padrão global move a tarefa', async () => {
    centralWith(true)
    mocks.settings.mockResolvedValue({ settings: { ...DEFAULT_AGENTIC_SETTINGS, columns: { queue: null, onStart: 'doing', onPr: null, onDone: null } } })
    await task({})
    await startWorkbench('c1', 't1')
    expect(mocks.moveTask).toHaveBeenCalledWith('t1', { targetColumn: 'doing' }, 'local')
  })
})

describe('prévia GitHub Action', () => {
  // O planejamento disparado em segundo plano pelos testes de abertura (startWorkbench) termina depois deles:
  // espera esses turnos órfãos antes de contar as chamadas desta seção.
  beforeEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
    mocks.runTurn.mockClear()
  })
  const remote = () => {
    const config = defaultCentralConfig('/home/u/app')
    config.environment.previewMethod = 'github'
    mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config })
    mocks.repoForProject.mockResolvedValue({ repo: 'org/app', repoUrl: 'https://github.com/org/app' })
    mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string }) =>
      succeeded(request.stage === 'building' ? '```json\n{"ok":true}\n```' : 'ok'),
    )
  }

  it('encadeia build remoto sem fila e preserva a reserva da porta', async () => {
    remote()
    const wb = await workbench({ agenticFlow: 'preview', port: 4010 })
    await implement(wb._id)
    await waitForStage('preview')
    expect(model.docs[0]!.buildQueuedAt ?? null).toBeNull()
    expect(model.docs[0]!.previewBuild).toMatchObject({ method: 'github', statePath: expect.stringContaining('remote-preview-') })
    expect(startVerification).toHaveBeenCalledTimes(1)
    expect(model.docs[0]!.previewUrl).toBe('http://192.168.0.64:4010')
    expect(model.docs[0]!.pr).toBeNull()
    expect(mocks.runTurn.mock.calls.map(([, r]) => r.stage)).toEqual(['implementing', 'building'])
    // O agente só prepara (commit); quem roda o script da prévia remota é o app (aba Build).
    expect(mocks.runTurn.mock.calls[1][1].text).toContain('Commit para a prévia no GitHub Action')
    expect(mocks.runBuild).toHaveBeenCalledWith(expect.objectContaining({ run: expect.stringContaining('npx tsx scripts/preview-github.ts') }))
  })

  it('PR automático pula também o método remoto', async () => {
    remote()
    mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string }) =>
      succeeded(request.stage === 'opening_pr' ? '```json\n{"url":"https://github.com/org/app/pull/9","number":9}\n```' : 'ok'),
    )
    const wb = await workbench({ agenticFlow: 'auto_pr' })
    await implement(wb._id)
    await waitForStage('pr_open')
    expect(mocks.allocatePort).not.toHaveBeenCalled()
    expect(model.docs[0]!.previewBuild).toBeUndefined()
    expect(startVerification).not.toHaveBeenCalled()
  })

  it('retentativa remota não entra na fila mesmo se a central agora estiver Local', async () => {
    mocks.repoForProject.mockResolvedValue({ repo: 'org/app' })
    mocks.runTurn.mockResolvedValue(succeeded('```json\n{"ok":true}\n```'))
    const wb = await workbench({ stage: 'building', runState: 'failed', port: 4010, previewBuild: { method: 'github', attempt: 'old', statePath: '/tmp/old' }, lastPrompt: { stage: 'building', text: 'old' } })
    await retry(wb._id)
    await waitForStage('preview')
    expect(model.docs[0]!.buildQueuedAt ?? null).toBeNull()
    expect((model.docs[0]!.previewBuild as { attempt: string }).attempt).not.toBe('old')
  })
})
