import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/features/agentic/server/verification-service',()=>({startVerification:vi.fn()}))
import { startVerification } from '@/features/agentic/server/verification-service'

/**
 * "Subindo a prévia" (OPE-88): o app roda o comando do build no host (saída ao vivo na aba Build) —
 * o `docker compose … up -d --build` (Local) ou o script da prévia no GitHub Action — e o agente só
 * entra para preparar (dump/commit) e para corrigir uma falha — sem limite de correções. No GitHub
 * Action, cada correção abre uma tentativa nova (a anterior é invalidada). Cada build é aberto
 * com porta e máquina e fechado com o desfecho (prévia no ar, sem resposta, falha ou interrupção).
 * O registro é melhor esforço: uma falha nele não derruba o build.
 */

const mocks = vi.hoisted(() => ({
  prepareHub: vi.fn(),
  publish: vi.fn(),
  publishAgentic: vi.fn(async () => undefined),
  loadCentral: vi.fn(),
  repoForProject: vi.fn(async () => ({ repo: 'org/app', repoUrl: 'https://github.com/org/app' })),
  pumpQueue: vi.fn(async () => undefined),
  pumpBuild: vi.fn(async () => undefined),
  recordAudit: vi.fn(async () => undefined),
  runTurn: vi.fn(),
  allocatePort: vi.fn(async () => 4015),
  waitPreview: vi.fn(async () => true),
  availability: vi.fn(async () => ({ available: true, reason: null })),
  settings: vi.fn(),
  startBuild: vi.fn(async () => 'b1'),
  resumeBuild: vi.fn(async () => undefined),
  settleBuild: vi.fn(async () => undefined),
  dropBuilds: vi.fn(async () => undefined),
  beginSection: vi.fn(),
  appendOutput: vi.fn(),
  restartSection: vi.fn(),
  setRun: vi.fn(),
  runBuild: vi.fn(),
  probe: vi.fn(),
  runShell: vi.fn(async () => ({ exitCode: 0, status: 'exited', output: '' })),
  reserveRemote: vi.fn(),
  invalidateRemote: vi.fn(async () => undefined),
  assertRemote: vi.fn(async (): Promise<string | null> => null),
}))

// OPE-214: o acompanhamento do run do GitHub Actions usa a integração GitHub (mockada, sem rede).
const gh = vi.hoisted(() => ({ full: vi.fn(), text: vi.fn() }))
vi.mock('@/features/github/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/features/github/client')>()), githubRequestFull: gh.full, githubRequestText: gh.text }))

const memories = vi.hoisted(() => ({ sync: vi.fn<(...args: unknown[]) => Promise<{ applied: boolean; section: string }>>(async () => ({ applied: true, section: '' })) }))
// Métricas dos agentes (OPE-122): o registro dos fatos é mockado (sem banco nem consulta real).
// OPE-178: o contexto da mesa (cabeçalho/MCP `opex_mesa`) é coberto em workflow-workbench-context.test.ts; aqui o prompt fica como o da etapa.
vi.mock('@/features/agentic/server/workbench-context', () => ({ syncWorkbenchContext: vi.fn(async () => ({ header: '', fallback: null, mcp: false })) }))
vi.mock('@/features/agent-metrics/server/record', () => ({ recordWorkbenchEvent: vi.fn(async () => undefined), recordPrReviewReplanned: vi.fn(async () => undefined), recordAgentEvent: vi.fn(), recordAgentRun: vi.fn() }))
vi.mock('@/features/agentic/server/developer-memories', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/features/agentic/server/developer-memories')>()), syncDeveloperMemories: memories.sync }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.recordAudit, AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR', CRIAR: 'CRIAR' } }))
vi.mock('@/features/local-docker/server/active', () => ({ isBuilderMachineActive: async () => false }))
vi.mock('@/features/local-docker/server/agentic-hooks', () => ({ resolveBuildTarget: async () => null, teardownForCleanup: async () => false }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client', () => ({
  runOpencodeShell: mocks.runShell,
  getOpencodeClient: vi.fn(async () => ({
    session: {
      get: async () => ({ id: 'sess-1', location: { directory: '/home/u/app/worktrees/ope-88' } }),
      create: async () => ({ id: 'sess-1', location: { directory: '/home/u/app' } }),
    },
  })),
}))
vi.unmock('@/features/agentic/server/build-job-cleanup')
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { AgenticWorkbench: memoryModel(), AgenticCentral: memoryModel(), AgenticBuildJob: memoryModel(), AgenticEvent: memoryModel() }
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
  isWorkbenchActive: vi.fn(() => false),
  tryMarkWorkbenchActive: vi.fn(() => true),
  clearWorkbenchActive: vi.fn(),
  abortWorkbenchRun: vi.fn(),
  dropWorkbenchEvents: vi.fn(),
  flushWorkbenchEvents: vi.fn(async () => undefined),
  subscribeWorkbench: vi.fn(),
  listWorkbenchEvents: vi.fn(),
}))
vi.mock('@/features/agentic/server/build-logs', () => ({
  startBuild: mocks.startBuild,
  resumeBuild: mocks.resumeBuild,
  settleBuild: mocks.settleBuild,
  dropBuilds: mocks.dropBuilds,
  beginBuildSection: mocks.beginSection,
  appendBuildOutput: mocks.appendOutput,
  restartBuildSection: mocks.restartSection,
  setBuildRun: mocks.setRun,
}))
vi.mock('@/features/agentic/server/preview-build', () => ({ runPreviewBuild: mocks.runBuild, releasePreviewBuild: vi.fn(async () => true) }))
vi.mock('@/features/agentic/server/reconnect', () => ({ probeReconnect: mocks.probe }))
vi.mock('@/features/agentic/server/remote-preview', () => ({ reserveRemotePreview: mocks.reserveRemote, invalidateRemotePreview: mocks.invalidateRemote, assertRemotePreview: mocks.assertRemote, remotePreviewTimeoutMinutes: (minutes: number) => Math.max(25, minutes) }))
vi.mock('@/features/agentic/server/log', () => ({ centralLogger: () => ({ info: vi.fn(), step: vi.fn(), success: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))
vi.mock('@/features/agentic/server/ports', () => ({ releasePreviewPort: vi.fn(async () => undefined), allocatePreviewPort: mocks.allocatePort, waitForPreview: mocks.waitPreview }))
vi.mock('@/features/agentic/server/build-queue', () => ({ pumpBuildQueue: mocks.pumpBuild, buildQueuePosition: vi.fn(async () => null), buildQueuePositions: vi.fn(async () => new Map()) }))
vi.mock('@/features/agentic/server/timer-sync', () => ({ syncWorkbenchTimer: vi.fn(async () => undefined), accumulateWorkPeriodUsage: vi.fn(), closeOrphanWorkPeriods: vi.fn(async () => 0) }))
vi.mock('@/features/agentic/server/session-cleanup', () => ({ deleteWorkbenchSession: vi.fn(async () => true), flushPendingSessionDeletions: vi.fn(async () => undefined) }))
vi.mock('@/features/agentic/server/queue', () => ({ pumpCentralQueue: mocks.pumpQueue }))
vi.mock('@/features/agentic/server/settings', () => ({ loadAgenticSettings: mocks.settings, agenticAvailability: mocks.availability }))
vi.mock('@/features/agentic/server/runner', () => ({ runAgentTurn: mocks.runTurn }))
vi.mock('@/features/tasks/server/service', () => ({ getTask: vi.fn(), moveTask: vi.fn() }))
vi.mock('@/features/ai/task-context-prompt', () => ({ buildTaskContextPrompt: vi.fn(() => 'tarefa') }))

import { releasePreviewBuild } from '@/features/agentic/server/preview-build'
import { readBuiltVersion } from '@/features/agentic/server/preview-version'
import { checkDeliveryGuide, ensureDeliveryGuide } from '@/features/delivery-guide/server/workflow-hook'
import { AgenticBuildJob, AgenticWorkbench } from '@/lib/db/models/Agentic'
import { defaultCentralConfig, DEFAULT_AGENTIC_SETTINGS } from '@/features/agentic/schemas'
import { reconnect, retry, startBuildTurn } from '@/features/agentic/server/workflow'

const model = AgenticWorkbench as unknown as { docs: Record<string, unknown>[]; create: (doc: Record<string, unknown>) => Promise<{ _id: string }> }
const doc = () => model.docs[0] as { stage: string; runState: string; error: string | null; previewBuild: Record<string, unknown> | null; previewBackup: unknown; previewFingerprint?: string | null }

const UP = 'PORT=4015 docker compose -p app-ope-88 up -d --build'

const workbench = (patch: Record<string, unknown> = {}) =>
  model.create({
    centralId: 'c1',
    taskId: 't1',
    taskCode: 'OPE-88',
    taskTitle: 'Logs de build',
    stage: 'build_queued',
    runState: 'idle',
    sessionId: 'sess-1',
    sessionDirectory: '/home/u/app',
    worktreePath: '/home/u/app/worktrees/ope-88',
    branch: 'feat/ope-88',
    composeProject: 'app-ope-88',
    port: 4015,
    buildQueuedAt: new Date(),
    startedAt: new Date(),
    pendingSessionDeletions: [],
    plans: [],
    ...patch,
  })

const succeeded = (text: string) => ({ outcome: 'succeeded', text, message: null, costUsd: 0.01, durationMs: 5 })

/** Central sem backup do banco: o Local sobe sem turno de preparo (OPE-72). */
const localConfig = () => {
  const config = defaultCentralConfig('/home/u/app')
  return { ...config, environment: { ...config.environment, backupDatabase: false } }
}
const githubConfig = () => {
  const config = localConfig()
  return { ...config, environment: { ...config.environment, previewMethod: 'github' as const } }
}

let attempts = 0
beforeEach(() => {
  vi.clearAllMocks()
  model.docs.length = 0
  attempts = 0
  mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: localConfig() })
  // Reserva da tentativa remota: grava como o serviço real (`previewBuild` substituído).
  mocks.reserveRemote.mockImplementation(async (_client: unknown, wb: { _id: string }) => {
    attempts += 1
    const build = { method: 'github', attempt: `a${attempts}`, statePath: `/srv/backups/remote-preview-a${attempts}.json`, dumpRequired: false }
    await AgenticWorkbench.updateOne({ _id: wb._id }, { $set: { previewBuild: build, buildQueuedAt: null } })
    return build
  })
  mocks.settings.mockResolvedValue({ settings: DEFAULT_AGENTIC_SETTINGS })
  mocks.availability.mockResolvedValue({ available: true, reason: null })
  mocks.allocatePort.mockResolvedValue(4015)
  mocks.waitPreview.mockResolvedValue(true)
  mocks.runTurn.mockResolvedValue(succeeded('```json\n{"ok": true}\n```'))
  mocks.runBuild.mockResolvedValue({ exitCode: 0, tail: 'Container app Started' })
})

const appended = () => mocks.appendOutput.mock.calls.map(([, text]) => text as string).join('')

describe('workflow — build da prévia rodado pelo app', () => {
  it('roda o docker compose no worktree, transmite a saída e fecha como concluído sem turno do agente', async () => {
    mocks.runBuild.mockImplementation(async (input: { onOutput: (chunk: string) => void }) => {
      input.onOutput('#1 [internal] load build definition\n')
      return { exitCode: 0, tail: '' }
    })
    const wb = await workbench()
    const id = String(wb._id)
    await startBuildTurn(id)
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(mocks.startBuild).toHaveBeenCalledWith(id, { port: 4015, local: false, method: 'local' })
    expect(mocks.beginSection).toHaveBeenCalledWith(id, UP)
    const input = mocks.runBuild.mock.calls[0]![0] as { run: string; jobId: string }
    // Marcação de prévia (OPE-147) no comando que o app executa.
    expect(input.run).toBe(`cd '/home/u/app/worktrees/ope-88' && BUILDKIT_PROGRESS=plain OPEX_PREVIEW=1 OPEX_PREVIEW_URL='http://192.168.0.64:4015' ${UP}`)
    expect(input.jobId).toMatch(/^build-/)
    expect(appended()).toContain('#1 [internal] load build definition')
    expect(appended()).toContain('exit 0')
    expect(mocks.runTurn).not.toHaveBeenCalled()
    expect(mocks.settleBuild).toHaveBeenCalledWith(id, 'succeeded', null)
    expect(doc().previewBuild).toMatchObject({ method: 'local', port: 4015, docker: null })
    expect(doc().previewBuild).not.toHaveProperty('job')
    expect(mocks.publishAgentic).toHaveBeenCalled()
  })

  it('central que herda as portas reserva a porta na faixa padrão global (Configurações Padrão)', async () => {
    mocks.settings.mockResolvedValue({ settings: { ...DEFAULT_AGENTIC_SETTINGS, ports: { previewPortMin: 6000, previewPortMax: 6010 } } })
    const wb = await workbench({ port: null })
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(mocks.allocatePort).toHaveBeenCalled())
    expect(mocks.allocatePort.mock.calls[0]).toEqual([String(wb._id), '192.168.0.64', { min: 6000, max: 6010 }, undefined])
    // O turno termina antes do próximo caso (um turno ainda rodando contaminaria o build seguinte).
    await vi.waitFor(() => expect(mocks.settleBuild).toHaveBeenCalled())
  })

  it('central personalizada reserva a porta na própria faixa, ignorando o padrão global', async () => {
    const config = localConfig()
    mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: { ...config, environment: { ...config.environment, inheritPorts: false, previewPortMin: 7000, previewPortMax: 7005 } } })
    mocks.settings.mockResolvedValue({ settings: { ...DEFAULT_AGENTIC_SETTINGS, ports: { previewPortMin: 6000, previewPortMax: 6010 } } })
    const wb = await workbench({ port: null })
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(mocks.allocatePort).toHaveBeenCalled())
    expect(mocks.allocatePort.mock.calls[0]?.[2]).toEqual({ min: 7000, max: 7005 })
    // O turno termina antes do próximo caso (um turno ainda rodando contaminaria o build seguinte).
    await vi.waitFor(() => expect(mocks.settleBuild).toHaveBeenCalled())
  })

  it('guia da entrega: começa junto com o build e é conferido de novo ao fim, sem segurar a prévia', async () => {
    // O guia nunca termina: a prévia não pode depender dele.
    const seen: [string, string, number][] = []
    const state = () => doc() as unknown as { stage: string; guideTicket?: number }
    const never = (call: string) => () => {
      seen.push([call, state().stage, state().guideTicket ?? 0])
      return new Promise<void>(() => undefined)
    }
    vi.mocked(ensureDeliveryGuide).mockImplementation(never('gera'))
    vi.mocked(checkDeliveryGuide).mockImplementation(never('confere'))
    let finishBuild: (value: { exitCode: number; tail: string }) => void = () => undefined
    mocks.runBuild.mockImplementation(() => new Promise((resolve) => (finishBuild = resolve)))
    const wb = await workbench()
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(mocks.runBuild).toHaveBeenCalled())
    await vi.waitFor(() => expect(ensureDeliveryGuide).toHaveBeenCalledTimes(1))
    expect(ensureDeliveryGuide).toHaveBeenCalledWith(String(wb._id))
    expect(doc().stage).toBe('building')
    finishBuild({ exitCode: 0, tail: '' })
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    // A prévia já entra marcada como não conferida; a conferência começa depois (senão a marca a descartaria).
    expect(state().guideTicket).toBe(1)
    await vi.waitFor(() => expect(checkDeliveryGuide).toHaveBeenCalledTimes(1))
    expect(seen).toEqual([['gera', 'building', 0], ['confere', 'preview', 1]])
  })

  it('guia da entrega: chave "Gerar prévia" desligada durante o build também marca e confere a versão publicada', async () => {
    const calls: [string, number][] = []
    const note = (call: string) => async () => void calls.push([call, (doc() as unknown as { guideTicket?: number }).guideTicket ?? 0])
    vi.mocked(ensureDeliveryGuide).mockImplementation(note('gera'))
    vi.mocked(checkDeliveryGuide).mockImplementation(note('confere'))
    mocks.runTurn.mockReturnValue(new Promise(() => undefined))
    let finishBuild: (value: { exitCode: number; tail: string }) => void = () => undefined
    mocks.runBuild.mockImplementation(() => new Promise((resolve) => (finishBuild = resolve)))
    const wb = await workbench()
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(calls).toEqual([['gera', 0]]))
    model.docs[0]!.agenticFlow = 'auto_pr'
    finishBuild({ exitCode: 0, tail: '' })
    await vi.waitFor(() => expect(doc().stage).toBe('opening_pr'))
    // Início do build, prévia publicada e "Abrindo o PR".
    await vi.waitFor(() => expect(calls).toEqual([['gera', 0], ['confere', 1], ['gera', 1]]))
  })

  it('guia da entrega que falha não muda o resultado do build', async () => {
    vi.mocked(ensureDeliveryGuide).mockRejectedValue(new Error('OpenCode fora do ar'))
    vi.mocked(checkDeliveryGuide).mockRejectedValue(new Error('OpenCode fora do ar'))
    const wb = await workbench()
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(doc().runState).toBe('idle')
    expect(doc().error ?? null).toBeNull()
  })

  it('prévia sem resposta fecha como "unhealthy"', async () => {
    mocks.waitPreview.mockResolvedValue(false)
    const wb = await workbench()
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(mocks.settleBuild).toHaveBeenCalled())
    expect(mocks.settleBuild).toHaveBeenCalledWith(String(wb._id), 'unhealthy', expect.stringContaining('não respondeu'))
  })

  it('build que falha: o agente corrige com o final da saída e o app roda de novo, sem limite de correções', async () => {
    mocks.runBuild
      .mockResolvedValueOnce({ exitCode: 1, tail: 'ERROR: npm ci falhou' })
      .mockResolvedValueOnce({ exitCode: 1, tail: 'ERROR: tsc falhou' })
      .mockResolvedValueOnce({ exitCode: 1, tail: 'ERROR: lint falhou' })
      .mockResolvedValueOnce({ exitCode: 0, tail: '' })
    const wb = await workbench()
    const id = String(wb._id)
    await startBuildTurn(id)
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(mocks.runBuild).toHaveBeenCalledTimes(4)
    expect(mocks.runTurn).toHaveBeenCalledTimes(3)
    const prompts = mocks.runTurn.mock.calls.map(([, request]) => (request as { text: string; stage: string }).text)
    expect(prompts[0]).toContain('ERROR: npm ci falhou')
    expect(prompts[2]).toContain('correção 3')
    expect(mocks.beginSection).toHaveBeenCalledTimes(4)
    expect(appended()).toContain('agente corrigindo o código (correção 3)')
    expect(mocks.settleBuild).toHaveBeenCalledWith(id, 'succeeded', null)
  })

  it('OPE-97: memórias recusadas pela sessão vão à frente do primeiro prompt do agente de build (uma vez por turno)', async () => {
    memories.sync.mockResolvedValueOnce({ applied: false, section: '## Memórias e instruções permanentes\n- Rode o lint.' })
    mocks.runBuild
      .mockResolvedValueOnce({ exitCode: 1, tail: 'ERROR: npm ci falhou' })
      .mockResolvedValueOnce({ exitCode: 1, tail: 'ERROR: tsc falhou' })
      .mockResolvedValueOnce({ exitCode: 0, tail: '' })
    const wb = await workbench()
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    const prompts = mocks.runTurn.mock.calls.map(([, request]) => (request as { text: string }).text)
    expect(prompts).toHaveLength(2)
    expect(prompts[0]!.startsWith('## Memórias e instruções permanentes\n- Rode o lint.\n\n---\n')).toBe(true)
    expect(prompts[0]).toContain('ERROR: npm ci falhou')
    expect(prompts[1]).not.toContain('Memórias e instruções permanentes')
  })

  it('OPE-97: memórias aplicadas como instrução da sessão não entram no prompt do build', async () => {
    mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: defaultCentralConfig('/home/u/app') })
    memories.sync.mockResolvedValueOnce({ applied: true, section: '## Memórias e instruções permanentes\n- Rode o lint.' })
    const wb = await workbench()
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(memories.sync).toHaveBeenCalled()
    expect((mocks.runTurn.mock.calls[0]![1] as { text: string }).text).not.toContain('Memórias e instruções permanentes')
  })

  it('agente que não consegue corrigir (ok:false) falha o build com o motivo', async () => {
    mocks.runBuild.mockResolvedValue({ exitCode: 2, tail: 'erro' })
    mocks.runTurn.mockResolvedValue(succeeded('```json\n{"ok": false, "error": "dependência fora do ar"}\n```'))
    const wb = await workbench()
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    expect(mocks.settleBuild).toHaveBeenCalledWith(String(wb._id), 'failed', 'O agente não conseguiu corrigir o build: dependência fora do ar')
  })

  it('correção interrompida fecha como interrompido', async () => {
    mocks.runBuild.mockResolvedValue({ exitCode: 1, tail: 'erro' })
    mocks.runTurn.mockResolvedValue({ outcome: 'interrupted', text: '', message: 'Interrompido', costUsd: 0, durationMs: 1 })
    const wb = await workbench()
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(doc().runState).toBe('interrupted'))
    expect(mocks.settleBuild).toHaveBeenCalledWith(String(wb._id), 'interrupted', 'Interrompido')
  })

  it('comando que não terminou no host falha o build sem chamar o agente', async () => {
    mocks.runBuild.mockResolvedValue({ exitCode: null, tail: 'O comando sumiu do host' })
    const wb = await workbench()
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    expect(doc().error).toContain('O comando sumiu do host')
    expect(mocks.runTurn).not.toHaveBeenCalled()
  })

  it('tempo limite estourado (exit 124) falha o build sem mandar o agente "corrigir"', async () => {
    mocks.runBuild.mockResolvedValue({ exitCode: 124, tail: '#12 [build 5/9] RUN npm ci' })
    const wb = await workbench()
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    expect(doc().error).toContain('excedeu o tempo limite')
    expect(mocks.runTurn).not.toHaveBeenCalled()
    expect(mocks.runBuild).toHaveBeenCalledTimes(1)
    expect(mocks.settleBuild).toHaveBeenCalledWith(String(wb._id), 'failed', expect.stringContaining('tempo limite'))
  })

  it('OPE-1: endereço da prévia loopback ou vazio para a mesa com erro acionável, sem reservar porta nem rodar o build', async () => {
    for (const previewHost of ['localhost', '127.0.0.1', '']) {
      vi.clearAllMocks()
      model.docs.length = 0
      const config = localConfig()
      mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: { ...config, environment: { ...config.environment, previewHost } } })
      const wb = await workbench()
      await expect(startBuildTurn(String(wb._id))).rejects.toThrow(/Endereço da prévia/)
      expect(mocks.allocatePort).not.toHaveBeenCalled()
      expect(mocks.runBuild).not.toHaveBeenCalled()
    }
  })

  it('falha no registro do build não derruba o build', async () => {
    mocks.startBuild.mockRejectedValueOnce(new Error('mongo fora'))
    const wb = await workbench()
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
  })

  it('reconexão com o comando ainda no host: retoma a leitura do mesmo job, sem sondar a sessão', async () => {
    const wb = await workbench({ stage: 'building', runState: 'interrupted', lastStage: 'building', lastPrompt: { stage: 'building', text: UP }, previewBuild: { method: 'local', port: 4015, docker: null, job: 'build-abc' } })
    const id = String(wb._id)
    await reconnect(id)
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(mocks.probe).not.toHaveBeenCalled()
    expect(mocks.resumeBuild).toHaveBeenCalledWith(id)
    expect(mocks.restartSection).toHaveBeenCalledWith(id)
    expect(mocks.beginSection).not.toHaveBeenCalled()
    expect((mocks.runBuild.mock.calls[0]![0] as { jobId: string }).jobId).toBe('build-abc')
  })

  it('job reservado antes da queda: a prévia fica com a versão provada pelo mesmo job, não com uma guardada antes', async () => {
    mocks.probe.mockResolvedValue({ outcome: 'finished' })
    vi.mocked(readBuiltVersion).mockResolvedValueOnce('v2')
    const wb = await workbench({ stage: 'building', runState: 'interrupted', lastStage: 'building', lastPrompt: { stage: 'building', text: UP }, previewBuild: { method: 'local', port: 4015, docker: null, job: 'build-abc', jobConfirmed: false }, previewFingerprint: 'v1' })
    await reconnect(String(wb._id))
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    await vi.waitFor(() => expect(doc().previewFingerprint).toBe('v2'))
    expect(vi.mocked(readBuiltVersion).mock.calls[0]![1]).toEqual({ jobId: 'build-abc' })
  })

  it('app caiu com o build aprovado e a leitura pela metade: a retomada lê de novo, pelo mesmo job, sem refazer o build', async () => {
    // O registro do job enquanto a leitura roda (ele sai logo depois dela).
    let heldUntil = 0
    vi.mocked(readBuiltVersion).mockImplementationOnce(async () => {
      const [held] = await AgenticBuildJob.find({ _id: 'build-abc' }).lean()
      heldUntil = held?.nextAttemptAt.getTime() ?? 0
      return 'v1'
    })
    const wb = await workbench({ stage: 'building', runState: 'interrupted', lastStage: 'building', lastPrompt: { stage: 'building', text: UP }, previewVersionFor: 'build-abc', previewFingerprint: null, previewBuild: { method: 'local', port: 4015, docker: null, passed: true } })
    await reconnect(String(wb._id))
    await vi.waitFor(() => expect(doc()).toMatchObject({ stage: 'preview', previewFingerprint: 'v1' }))
    expect(vi.mocked(readBuiltVersion).mock.calls[0]![1]).toEqual({ jobId: 'build-abc' })
    expect(mocks.runBuild).not.toHaveBeenCalled()
    // Folga nova: a rotina de limpeza não tira o job do host no meio desta leitura.
    expect(heldUntil).toBeGreaterThan(Date.now() + 30_000)
    // O job só sai do host depois da leitura, que depende dele.
    await vi.waitFor(() => expect(releasePreviewBuild).toHaveBeenCalledWith('build-abc'))
    expect(vi.mocked(readBuiltVersion).mock.invocationCallOrder[0]!).toBeLessThan(vi.mocked(releasePreviewBuild).mock.invocationCallOrder.at(-1)!)
  })

  it('retomada sem prova da versão: a prévia fica sem versão', async () => {
    const wb = await workbench({ stage: 'building', runState: 'interrupted', lastStage: 'building', lastPrompt: { stage: 'building', text: UP }, previewBuild: { method: 'local', port: 4015, docker: null, job: 'build-abc' }, previewFingerprint: 'v1' })
    await reconnect(String(wb._id))
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(doc().previewFingerprint).toBeNull()
  })

  it('com o backup ligado, um turno curto do agente só faz o dump e o servidor confere antes do build', async () => {
    mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: defaultCentralConfig('/home/u/app') })
    const wb = await workbench()
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect((mocks.runTurn.mock.calls[0]![1] as { text: string }).text).toContain('mongodump')
    expect(mocks.runShell).toHaveBeenCalledWith(expect.anything(), '/home/u/app', expect.stringMatching(/^test -s /), { timeoutMs: 15000 })
    expect(appended()).toContain('agente preparando a prévia (dump do MongoDB)')
    // A conferência do dump vem antes de o app rodar o build.
    expect(mocks.runShell.mock.invocationCallOrder[0]!).toBeLessThan(mocks.runBuild.mock.invocationCallOrder[0]!)
  })
})

describe('workflow — prévia no GitHub Action rodada pelo app', () => {
  beforeEach(() => {
    mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: githubConfig() })
    finishedRun('success', '')
  })

  /** O build remoto não passa pela fila: entra pelo "Tentar novamente" da mesa parada em "Subindo a prévia". */
  const startRemote = async () => {
    const wb = await workbench({ stage: 'building', runState: 'failed', buildQueuedAt: null, lastStage: 'building', lastPrompt: { stage: 'building', text: 'x' }, previewBuild: { method: 'github' } })
    await retry(String(wb._id))
    return wb
  }

  it('mostra o motivo e a ação quando o GitHub recusa recuperar o artefato expirado',async()=>{
    vi.mocked(startVerification).mockResolvedValueOnce('recover:9:one:abc')
    mocks.runBuild.mockResolvedValueOnce({exitCode:1,tail:'[preview] Artefato ausente ou expirado. Reexecução da imagem sem confirmação (HTTP 403). detalhes privados'})
    await startRemote()
    await vi.waitFor(()=>expect(doc().error).toMatch(/Artefato ausente ou expirado.*HTTP 403.*outro commit/))
    expect(doc().error).not.toContain('detalhes privados')
    expect(mocks.runBuild).toHaveBeenCalledTimes(1)
  })

  it('falha da imagem junto com TypeScript deixa a correção exclusivamente com o CI',async()=>{
    const hub = await import('@/features/agentic/server/hub')
    // A leitura do DTO durante o build precisa enxergar o turno que acabou de começar.
    vi.mocked(hub.tryMarkWorkbenchActive).mockImplementationOnce(()=>{
      vi.mocked(hub.isWorkbenchActive).mockReturnValueOnce(true)
      return true
    })
    vi.mocked(startVerification).mockResolvedValueOnce('integrated')
    mocks.runBuild.mockImplementationOnce(async()=>{
      model.docs[0]!.verification={id:'ci',status:'failed',kind:'code',waitingFix:true,jobs:[{name:'TypeScript',conclusion:'failure'}]}
      return {exitCode:1,tail:'Falha no job da imagem (failure)'}
    })
    await startRemote()
    await vi.waitFor(()=>expect(doc()).toMatchObject({runState:'failed',failedImageVerification:'ci',publishedSha:null}))
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect(mocks.runBuild).toHaveBeenCalledTimes(1)
  })

  it('publicação sem commit legível: a prévia sobe sem versão, sem ler o worktree no lugar', async () => {
    await startRemote()
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(vi.mocked(readBuiltVersion).mock.calls.map((call) => call[1])).toEqual([{ sha: null }])
    expect(doc().previewFingerprint).toBeNull()
  })

  it('leitura do commit publicado que não responde: a mesa chega à prévia sem esperar, e a versão entra depois', async () => {
    let resolve!: (value: string) => void
    mocks.assertRemote.mockResolvedValueOnce('abc')
    vi.mocked(readBuiltVersion).mockReturnValueOnce(new Promise((done) => (resolve = done)))
    await startRemote()
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(doc().previewFingerprint).toBeNull()
    resolve('remota')
    await vi.waitFor(() => expect(doc().previewFingerprint).toBe('remota'))
  })

  it('o agente commita, o app roda o script da tentativa e confere a publicação', async () => {
    mocks.assertRemote.mockResolvedValueOnce('abc')
    vi.mocked(readBuiltVersion).mockResolvedValueOnce('remota')
    mocks.runBuild.mockImplementation(async (input: { onOutput: (chunk: string) => void }) => {
      input.onOutput('Prévia GitHub: https://github.com/org/app/actions/runs/42\n')
      return { exitCode: 0, tail: '' }
    })
    const wb = await startRemote()
    const id = String(wb._id)
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(mocks.startBuild).toHaveBeenCalledWith(id, { port: 4015, local: false, method: 'github' })
    expect((mocks.runTurn.mock.calls[0]![1] as { text: string }).text).toContain('Commit para a prévia no GitHub Action')
    const input = mocks.runBuild.mock.calls[0]![0] as { run: string; timeoutMs: number }
    expect(input.run).toBe("cd '/home/u/app/worktrees/ope-88' && npx tsx scripts/preview-github.ts '/srv/backups/remote-preview-a1.json' 'a1'")
    // O script espera testes + workflow: nunca menos de 25 min.
    expect(input.timeoutMs).toBeGreaterThanOrEqual(25 * 60_000)
    expect(appended()).toContain('actions/runs/42')
    expect(mocks.assertRemote).toHaveBeenCalledTimes(1)
    // A versão da prévia remota é a do commit que o script confirmou ter publicado, e não a do worktree.
    expect(vi.mocked(readBuiltVersion).mock.calls.map((call) => call[1])).toEqual([{ sha: 'abc' }])
    await vi.waitFor(() => expect(doc().previewFingerprint).toBe('remota'))
    expect(mocks.invalidateRemote).not.toHaveBeenCalled()
    // A tentativa remota leva a faixa efetiva (central nova herda a padrão global, 5002–5998).
    expect(mocks.reserveRemote.mock.calls[0]?.[5]).toEqual({ min: 5002, max: 5998 })
    expect(mocks.settleBuild).toHaveBeenCalledWith(id, 'succeeded', null)
  })

  it('falha do script: o agente corrige e commita, a tentativa é invalidada e o app roda uma nova', async () => {
    mocks.runBuild.mockResolvedValueOnce({ exitCode: 1, tail: 'Testes falharam no workflow' }).mockResolvedValueOnce({ exitCode: 0, tail: '' })
    await startRemote()
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    const fix = (mocks.runTurn.mock.calls[1]![1] as { text: string }).text
    expect(fix).toContain('Testes falharam no workflow')
    expect(fix).toContain('COMMITE na branch da mesa')
    expect(mocks.invalidateRemote).toHaveBeenCalledTimes(1)
    expect(mocks.reserveRemote).toHaveBeenCalledTimes(2)
    const runs = mocks.runBuild.mock.calls.map(([input]) => (input as { run: string }).run)
    expect(runs[0]).toContain("'a1'")
    expect(runs[1]).toContain("'a2'")
    // As duas execuções ficam no mesmo build da aba.
    expect(mocks.startBuild).toHaveBeenCalledTimes(1)
    expect(mocks.beginSection).toHaveBeenCalledTimes(2)
    expect(doc().previewBuild).toMatchObject({ method: 'github', attempt: 'a2', port: 4015, prepared: true })
  })

  it('tempo esgotado no GitHub Action falha sem correção e invalida a tentativa', async () => {
    mocks.runBuild.mockResolvedValue({ exitCode: 124, tail: 'aguardando o workflow' })
    await startRemote()
    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    expect(doc().error).toContain('excedeu o tempo limite')
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect(mocks.invalidateRemote).toHaveBeenCalled()
  })

  /** Run já concluído na primeira consulta (o acompanhamento não precisa esperar o intervalo). */
  const finishedRun = (conclusion: 'success' | 'failure', log: string) => {
    gh.full.mockImplementation(async (path: string) => ({
      data: path.includes('/jobs')
        ? { jobs: [{ id: 1, name: 'preview', status: 'completed', conclusion, steps: [{ number: 1, name: 'Testes completos (antes do build)', status: 'completed', conclusion }] }] }
        : { status: 'completed', conclusion },
      notModified: false,
      etag: null,
      status: 200,
      next: null,
      rateRemaining: 5000,
    }))
    gh.text.mockResolvedValue(log)
  }
  const scriptOutput = (lines: string[], exitCode = 0) =>
    mocks.runBuild.mockImplementation(async (input: { onOutput: (chunk: string) => void }) => {
      for (const line of lines) input.onOutput(line)
      return { exitCode, tail: lines.at(-1) ?? '' }
    })

  it('OPE-214: a aba mostra as etapas e o log do run na ordem, antes da publicação e do exit', async () => {
    finishedRun('success', '2026-11-27T22:15:01Z #12 [build 5/9] RUN pnpm build\n')
    scriptOutput(['remote: Create a pull request\n', 'Prévia GitHub: https://github.com/org/app/actions/runs/42\n', 'Prévia publicada na porta 4015\n'])
    await startRemote()
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    const log = appended()
    expect(gh.full).toHaveBeenCalledWith('/repos/org/app/actions/runs/42', expect.anything())
    const order = ['actions/runs/42', 'Etapa 1/1 · Testes completos', 'RUN pnpm build', 'GitHub Actions concluído', 'Prévia publicada', 'exit 0'].map((text) => log.indexOf(text))
    expect(order.every((at) => at >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('OPE-214: run que falha mostra o trecho na aba e o leva ao agente de correção', async () => {
    finishedRun('failure', '2026-11-27T22:15:01Z FAIL soma.test.ts\n2026-11-27T22:15:02Z ##[error]Process completed with exit code 1.\n')
    mocks.runBuild
      .mockImplementationOnce(async (input: { onOutput: (chunk: string) => void }) => {
        input.onOutput('Prévia GitHub: https://github.com/org/app/actions/runs/42\n[preview] Testes/build remoto falharam (failure)\n')
        return { exitCode: 1, tail: '[preview] Testes/build remoto falharam (failure)' }
      })
      .mockResolvedValueOnce({ exitCode: 0, tail: '' })
    await startRemote()
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(appended()).toContain('GitHub Actions falhou')
    const fix = (mocks.runTurn.mock.calls[1]![1] as { text: string }).text
    expect(fix).toContain('etapa 1 "Testes completos (antes do build)"')
    expect(fix).toContain('FAIL soma.test.ts')
    expect(fix).toContain('[preview] Testes/build remoto falharam')
  })

  it('OPE-214: erro do host depois da URL encerra o acompanhamento do run (nada mais é consultado nem escrito)', async () => {
    // Run que não termina: sem o abort, o acompanhamento seguiria consultando e escrevendo.
    gh.full.mockImplementation(async (path: string) => ({ data: path.includes('/jobs') ? { jobs: [] } : { status: 'in_progress', conclusion: null }, notModified: false, etag: null, status: 200, next: null, rateRemaining: 5000 }))
    mocks.runBuild.mockImplementationOnce(async (input: { onOutput: (chunk: string) => void }) => {
      input.onOutput('Prévia GitHub: https://github.com/org/app/actions/runs/42\nretido\n')
      await vi.waitFor(() => expect(gh.full).toHaveBeenCalled())
      throw new Error('conexão com o host caiu')
    })
    await startRemote()
    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    expect(appended()).toContain('retido')
    // O sinal das consultas ao GitHub foi abortado: o polling (a cada 5 s) não volta a consultar.
    const signal = (gh.full.mock.calls.at(-1)![1] as { signal: AbortSignal }).signal
    expect(signal.aborted).toBe(true)
    const calls = gh.full.mock.calls.length
    const writes = mocks.appendOutput.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(gh.full.mock.calls.length).toBe(calls)
    expect(mocks.appendOutput.mock.calls.length).toBe(writes)
  })

  it('OPE-214: URL de outro repositório não liga o acompanhamento', async () => {
    scriptOutput(['Prévia GitHub: https://github.com/outro/repo/actions/runs/1\n'])
    await startRemote()
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(gh.full).not.toHaveBeenCalled()
    expect(mocks.setRun).not.toHaveBeenCalled()
  })

  it('OPE-221: o build guarda o run do repositório da central, não as URLs de fixture do log dos testes', async () => {
    finishedRun('success', '2026-11-27T22:15:01Z details_url: https://github.com/org/app/actions/runs/9\n')
    scriptOutput(['Prévia GitHub: https://github.com/org/app/actions/runs/42\n', 'Prévia publicada na porta 4015\n'])
    const wb = await startRemote()
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(appended()).toContain('actions/runs/9')
    expect(mocks.setRun.mock.calls).toEqual([[String(wb._id), { repo: 'org/app', runId: 42 }]])
  })

  it('OPE-214: falha no acompanhamento vira aviso no log e não muda o resultado do build', async () => {
    const { GithubError } = await import('@/features/github/client')
    gh.full.mockRejectedValue(new GithubError('O GitHub negou o acesso (confira as permissões do token)', 'FORBIDDEN', 403))
    scriptOutput(['Prévia GitHub: https://github.com/org/app/actions/runs/42\n', 'Prévia publicada na porta 4015\n'])
    const wb = await startRemote()
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(appended()).toContain('Não foi possível acompanhar o GitHub Actions')
    expect(appended()).toContain('Prévia publicada na porta 4015')
    expect(mocks.settleBuild).toHaveBeenCalledWith(String(wb._id), 'succeeded', null)
  })

  it('OPE-214: build Local não acompanha o GitHub Actions', async () => {
    mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: localConfig() })
    scriptOutput(['https://github.com/org/app/actions/runs/42\n'])
    const wb = await workbench()
    await startBuildTurn(String(wb._id))
    await vi.waitFor(() => expect(doc().stage).toBe('preview'))
    expect(gh.full).not.toHaveBeenCalled()
    expect(mocks.setRun).not.toHaveBeenCalled()
  })

  it('falha de uma tentativa antiga não invalida a reserva de uma tentativa mais nova', async () => {
    // A preparação da tentativa "a1" falha DEPOIS de a mesa já ter reservado outra tentativa (a2).
    mocks.runTurn.mockImplementationOnce(async () => {
      await AgenticWorkbench.updateOne({ _id: doc()._id as never }, { $set: { previewBuild: { method: 'github', attempt: 'a2', statePath: '/srv/backups/remote-preview-a2.json', dumpRequired: false } } })
      return { outcome: 'failed', text: '', message: 'O agente não concluiu a etapa', costUsd: 0, durationMs: 5 }
    })
    const wb = await workbench({ stage: 'building', runState: 'failed', buildQueuedAt: null, lastStage: 'building', lastPrompt: { stage: 'building', text: 'x' }, previewBuild: { method: 'github', attempt: 'a1', statePath: '/srv/backups/remote-preview-a1.json', dumpRequired: false } })
    await retry(String(wb._id))
    await vi.waitFor(() => expect(doc().runState).toBe('failed'))
    expect(mocks.invalidateRemote).toHaveBeenCalledTimes(1)
    // Só a tentativa que falhou (a1) é invalidada; o estado da a2 fica.
    expect(mocks.invalidateRemote.mock.calls[0]).toEqual([expect.anything(), expect.objectContaining({ previewBuild: expect.objectContaining({ attempt: 'a2' }) }), expect.any(String), { attempt: 'a1' }])
    expect(doc().previewBuild).toMatchObject({ attempt: 'a2' })
  })
})
