import { beforeEach, describe, expect, it, vi } from 'vitest'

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
  allocatePort: vi.fn(async () => 4010),
  moveTask: vi.fn(async () => undefined),
  getTask: vi.fn(),
  availability: vi.fn(async () => ({ available: true, reason: null })),
  settings: vi.fn(),
  assertAgentConfigs: vi.fn(async () => undefined),
}))

// Métricas dos agentes (OPE-122): o registro dos fatos é mockado (sem banco nem consulta real).
vi.mock('@/features/agent-metrics/server/record', () => ({ recordWorkbenchEvent: vi.fn(async () => undefined), recordPrReviewReplanned: vi.fn(async () => undefined), recordAgentEvent: vi.fn(), recordAgentRun: vi.fn() }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.recordAudit, AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR', CRIAR: 'CRIAR' } }))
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
  return { AgenticWorkbench: workbench, AgenticCentral: memoryModel(), AgenticEvent: memoryModel() }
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
vi.mock('@/features/agentic/server/build-queue', () => ({ buildQueuePosition: vi.fn(async () => null), buildQueuePositions: vi.fn(async () => new Map()), pumpBuildQueue: vi.fn() }))
vi.mock('@/features/agentic/server/settings', () => ({ loadAgenticSettings: mocks.settings, agenticAvailability: mocks.availability, assertAgentConfigs: mocks.assertAgentConfigs }))
vi.mock('@/features/agentic/server/runner', () => ({ runAgentTurn: mocks.runTurn }))
vi.mock('@/features/tasks/server/service', () => ({ getTask: mocks.getTask, moveTask: mocks.moveTask }))
vi.mock('@/features/ai/task-context-prompt', () => ({ buildTaskContextPrompt: vi.fn(() => 'tarefa') }))

import { AgenticWorkbench } from '@/lib/db/models/Agentic'
import { DEFAULT_AGENTIC_SETTINGS, defaultCentralConfig } from '@/features/agentic/schemas'
import { getWorkbench, implement, setWorkbenchModel, startWorkbench } from '@/features/agentic/server/workflow'
import * as adversaryHook from '@/features/adversarial-agent/server/workflow-hook'

/** Mock global do Agente Adversário (`__tests__/setup.ts`): inativo por padrão. */
const adversary = adversaryHook as unknown as { adversaryApplies: ReturnType<typeof vi.fn>; adversaryAgent: ReturnType<typeof vi.fn> }
const ADVERSARY_AGENT = { agent: 'review', model: 'anthropic/opus', variant: 'high', fallbacks: [] }

/**
 * Troca do modelo na mesa: vale só para o papel escolhido, a partir do próximo turno, mantendo o
 * agente da etapa; "voltar ao padrão" remove a troca.
 */

const model = AgenticWorkbench as unknown as {
  docs: Record<string, unknown>[]
  create: (doc: Record<string, unknown>) => Promise<{ _id: string }>
}

const workbench = async (overrides: Record<string, unknown> = {}) =>
  model.create({
    centralId: 'c1',
    taskId: 't1',
    taskCode: 'OPE-70',
    taskTitle: 'Trocar modelo',
    stage: 'plan_review',
    runState: 'idle',
    sessionId: 'sess-1',
    sessionDirectory: '/home/u/app',
    branch: 'feat/ope-70',
    worktreePath: '/home/u/app/worktrees/ope-53',
    composeProject: 'app-ope-70',
    pr: null,
    plans: [{ version: 1, text: '# Plano', feedback: null, createdAt: new Date() }],
    pendingSessionDeletions: [],
    agenticFlow: 'auto_pr',
    modelOverrides: null,
    startedAt: new Date(),
    ...overrides,
  })

const succeeded = (text: string) => ({ outcome: 'succeeded', text, message: null, costUsd: 0, durationMs: 1 })
const waitForStage = (stage: string) => vi.waitFor(() => expect([model.docs[0]!.stage, model.docs[0]!.runState, model.docs[0]!.error]).toEqual([stage, 'idle', null]))
const agentOf = (stage: string) => mocks.runTurn.mock.calls.find(([, request]) => request.stage === stage)?.[1].agent

const settings = {
  ...DEFAULT_AGENTIC_SETTINGS,
  agents: {
    ...DEFAULT_AGENTIC_SETTINGS.agents,
    planning: { agent: 'plan', model: 'anthropic/opus', variant: 'high' },
    implementation: { agent: 'build', model: 'anthropic/sonnet', variant: null },
    pr: { agent: 'build', model: 'anthropic/haiku', variant: null },
  },
}

beforeEach(() => {
  vi.clearAllMocks()
  adversary.adversaryApplies.mockResolvedValue(false)
  adversary.adversaryAgent.mockResolvedValue(null)
  model.docs.length = 0
  mocks.loadCentral.mockResolvedValue({ doc: { projectName: 'App', projectId: 'p1' }, config: defaultCentralConfig('/home/u/app') })
  mocks.repoForProject.mockResolvedValue(null)
  mocks.settings.mockResolvedValue({ settings })
  mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string }) =>
    request.stage === 'opening_pr' ? succeeded('```json\n{"url":"https://github.com/org/app/pull/9","number":9}\n```') : succeeded('ok'),
  )
})

describe('trocar o modelo na mesa', () => {
  it('grava a troca do papel (mesa antiga com o campo nulo), confere no OpenCode, audita e avisa', async () => {
    const wb = await workbench()
    const dto = await setWorkbenchModel(wb._id, { role: 'planning', model: 'openai/gpt-5', variant: 'medium' })

    expect(model.docs[0]!.modelOverrides).toEqual({ planning: { model: 'openai/gpt-5', variant: 'medium' } })
    expect(mocks.assertAgentConfigs).toHaveBeenCalledWith([{ label: 'Modelo do Plano', config: { agent: null, model: 'openai/gpt-5', variant: 'medium' } }], false)
    expect(dto.models).toMatchObject({
      planning: { model: 'openai/gpt-5', variant: 'medium', overridden: true },
      implementation: { model: 'anthropic/sonnet', variant: null, overridden: false },
    })
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ antes: expect.objectContaining({ etapa: 'Planejamento', modelo: 'anthropic/opus (high)', trocado: false }), depois: expect.objectContaining({ modelo: 'openai/gpt-5 (medium)', trocado: true }) }),
    )
    expect(mocks.publish).toHaveBeenCalledWith(wb._id, expect.objectContaining({ type: 'notice', message: 'Modelo do Plano trocado para openai/gpt-5 (medium): vale a partir do próximo turno.' }))
  })

  it('voltar ao padrão remove só a troca daquele papel', async () => {
    const wb = await workbench({ modelOverrides: { planning: { model: 'openai/gpt-5', variant: null }, pr: { model: 'openai/o3', variant: null } } })
    const dto = await setWorkbenchModel(wb._id, { role: 'planning', model: null, variant: null })

    expect(model.docs[0]!.modelOverrides).toEqual({ pr: { model: 'openai/o3', variant: null } })
    expect(dto.models?.planning).toMatchObject({ model: 'anthropic/opus', variant: 'high', overridden: false, source: 'global' })
    expect(mocks.assertAgentConfigs).not.toHaveBeenCalled()
    expect(mocks.publish).toHaveBeenCalledWith(wb._id, expect.objectContaining({ message: expect.stringContaining('Modelo do Plano voltou ao padrão (anthropic/opus (high))') }))
  })

  it('papel Fork da mesa: grava, audita e avisa que vale nas próximas mensagens dos forks; a conversa principal não muda', async () => {
    const wb = await workbench()
    const dto = await setWorkbenchModel(wb._id, { role: 'fork', model: 'openai/gpt-5', variant: null })
    expect(model.docs[0]!.modelOverrides).toEqual({ fork: { model: 'openai/gpt-5', variant: null } })
    expect(dto.models?.fork).toMatchObject({ model: 'openai/gpt-5', overridden: true, source: 'workbench' })
    expect(dto.models?.planning).toMatchObject({ overridden: false })
    expect(mocks.recordAudit).toHaveBeenCalledWith(expect.objectContaining({ depois: expect.objectContaining({ etapa: 'Fork da conversa', trocado: true }) }))
    expect(mocks.publish).toHaveBeenCalledWith(wb._id, expect.objectContaining({ message: expect.stringContaining('Modelo do Fork trocado para openai/gpt-5: vale a partir da próxima mensagem dos forks desta mesa') }))
  })

  it('Agente Adversário (OPE-187): grava a troca da mesa, audita e avisa nomeando o agente; voltar ao padrão remove', async () => {
    adversary.adversaryApplies.mockResolvedValue(true)
    adversary.adversaryAgent.mockResolvedValue(ADVERSARY_AGENT)
    const wb = await workbench()
    const dto = await setWorkbenchModel(wb._id, { role: 'adversarial', model: 'openai/gpt-5', variant: null })

    expect(model.docs[0]!.modelOverrides).toEqual({ adversarial: { model: 'openai/gpt-5', variant: null } })
    expect(mocks.assertAgentConfigs).toHaveBeenCalledWith([{ label: 'Modelo do Agente Adversário', config: { agent: null, model: 'openai/gpt-5', variant: null } }], false)
    expect(dto.models?.adversarial).toMatchObject({ model: 'openai/gpt-5', overridden: true, source: 'workbench', inherited: { model: 'anthropic/opus', variant: 'high' }, inheritedSource: 'adversary' })
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ antes: expect.objectContaining({ etapa: 'Agente Adversário', modelo: 'anthropic/opus (high)', trocado: false }), depois: expect.objectContaining({ modelo: 'openai/gpt-5', trocado: true }) }),
    )
    expect(mocks.publish).toHaveBeenCalledWith(wb._id, expect.objectContaining({ message: 'Modelo do Agente Adversário trocado para openai/gpt-5: vale a partir do próximo turno.' }))

    const back = await setWorkbenchModel(wb._id, { role: 'adversarial', model: null, variant: null })
    expect(model.docs[0]!.modelOverrides).toEqual({})
    expect(back.models?.adversarial).toMatchObject({ model: 'anthropic/opus', variant: 'high', overridden: false, source: 'adversary' })
    expect(mocks.publish).toHaveBeenCalledWith(wb._id, expect.objectContaining({ message: expect.stringContaining('Modelo do Agente Adversário voltou ao padrão (anthropic/opus (high))') }))
  })

  it('Agente Adversário fora da mesa: a seção não vem no DTO, mas a troca pedida é gravada (decisão do dono)', async () => {
    adversary.adversaryApplies.mockResolvedValue(false)
    adversary.adversaryAgent.mockResolvedValue(ADVERSARY_AGENT)
    const wb = await workbench()
    expect((await getWorkbench(wb._id)).models).not.toHaveProperty('adversarial')
    const dto = await setWorkbenchModel(wb._id, { role: 'adversarial', model: 'openai/gpt-5', variant: null })
    expect(model.docs[0]!.modelOverrides).toEqual({ adversarial: { model: 'openai/gpt-5', variant: null } })
    expect(dto.models).not.toHaveProperty('adversarial')
  })

  it('modelo inexistente no OpenCode não é gravado', async () => {
    const wb = await workbench()
    mocks.assertAgentConfigs.mockRejectedValueOnce(Object.assign(new Error('Modelo do Plano: modelo x/y não está disponível no OpenCode'), { status: 400 }))
    await expect(setWorkbenchModel(wb._id, { role: 'planning', model: 'x/y', variant: null })).rejects.toMatchObject({ status: 400 })
    expect(model.docs[0]!.modelOverrides).toBeNull()
  })

  it('o turno usa o modelo trocado do papel e mantém o agente; os outros papéis seguem o configurado', async () => {
    const wb = await workbench({ modelOverrides: { implementation: { model: 'openai/gpt-5', variant: 'high' } } })
    await implement(wb._id)
    await waitForStage('pr_open')

    expect(agentOf('implementing')).toEqual({ agent: 'build', model: 'openai/gpt-5', variant: 'high' })
    expect(agentOf('opening_pr')).toEqual({ agent: 'build', model: 'anthropic/haiku', variant: null })
  })

  it('trocar com o agente respondendo não muda o turno atual: vale a partir do próximo', async () => {
    const wb = await workbench()
    mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string }) => {
      if (request.stage === 'implementing') {
        await setWorkbenchModel(wb._id, { role: 'implementation', model: 'openai/gpt-5', variant: null })
        await setWorkbenchModel(wb._id, { role: 'pr', model: 'openai/o3', variant: null })
        return succeeded('ok')
      }
      return succeeded('```json\n{"url":"https://github.com/org/app/pull/9","number":9}\n```')
    })
    await implement(wb._id)
    await waitForStage('pr_open')

    expect(agentOf('implementing')).toEqual({ agent: 'build', model: 'anthropic/sonnet', variant: null })
    expect(agentOf('opening_pr')).toEqual({ agent: 'build', model: 'openai/o3', variant: null })
  })

  it('central ilegível: a mesa vem sem os modelos (seletor oculto)', async () => {
    const wb = await workbench()
    mocks.loadCentral.mockRejectedValueOnce(new Error('central excluída'))
    expect((await getWorkbench(wb._id)).models).toBeNull()
  })
})

describe('modelos de fallback na mesa', () => {
  const GPT = { model: 'openai/gpt-5', variant: 'high' }

  it('modelo falhou no provedor: o mesmo turno segue com o fallback (mesmo agente) e avisa; o turno seguinte volta ao principal', async () => {
    mocks.settings.mockResolvedValue({ settings: { ...settings, agents: { ...settings.agents, implementation: { ...settings.agents.implementation, fallbacks: [GPT] } } } })
    let failed = false
    mocks.runTurn.mockImplementation(async (_client: unknown, request: { stage: string; agent: { model: string } }) => {
      if (request.stage === 'implementing' && !failed) {
        failed = true
        return { outcome: 'failed', text: '', message: 'limite de uso', costUsd: 0, durationMs: 1, failure: 'model' }
      }
      return request.stage === 'opening_pr' ? succeeded('```json\n{"url":"https://github.com/org/app/pull/9","number":9}\n```') : succeeded('ok')
    })
    const wb = await workbench()
    await implement(wb._id)
    await waitForStage('pr_open')

    const implementing = mocks.runTurn.mock.calls.filter(([, request]) => request.stage === 'implementing').map(([, request]) => request)
    expect(implementing.map((request) => request.agent)).toEqual([
      { agent: 'build', model: 'anthropic/sonnet', variant: null },
      { agent: 'build', model: 'openai/gpt-5', variant: 'high' },
    ])
    expect(implementing[1].text).toContain('A execução anterior desta etapa não terminou (limite de uso). Retome de onde parou')
    expect(mocks.publish).toHaveBeenCalledWith(wb._id, expect.objectContaining({ type: 'notice', level: 'warn', message: 'anthropic/sonnet falhou (limite de uso): continuando com openai/gpt-5 (high) — fallback 1 de 1.' }))
    expect(agentOf('opening_pr')).toEqual({ agent: 'build', model: 'anthropic/haiku', variant: null })
  })

  it('erro da etapa (não do modelo) não troca de modelo', async () => {
    mocks.settings.mockResolvedValue({ settings: { ...settings, agents: { ...settings.agents, implementation: { ...settings.agents.implementation, fallbacks: [GPT] } } } })
    mocks.runTurn.mockResolvedValue({ outcome: 'failed', text: '', message: 'Conexão com o OpenCode perdida durante a execução', costUsd: 0, durationMs: 1, failure: 'other' })
    const wb = await workbench()
    await implement(wb._id)
    await vi.waitFor(() => expect(model.docs[0]!.runState).toBe('failed'))
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect(model.docs[0]!.error).toBe('Conexão com o OpenCode perdida durante a execução')
  })
})

describe('modelos escolhidos na abertura da mesa (OPE-134)', () => {
  const task = { id: 't1', code: 'OPE-134', title: 'Modelos na abertura', columnId: 'col', project: { id: 'p1' }, agenticFlow: 'preview' }

  it('grava as trocas, audita e o primeiro turno (planejamento) já usa o modelo escolhido', async () => {
    mocks.getTask.mockResolvedValue(task)
    const dto = await startWorkbench('c1', 't1', undefined, undefined, { planning: { model: 'openai/gpt-5', variant: 'medium' } })

    expect(model.docs[0]!.modelOverrides).toEqual({ planning: { model: 'openai/gpt-5', variant: 'medium' } })
    expect(mocks.assertAgentConfigs).toHaveBeenCalledWith([{ label: 'Modelo do Plano', config: { agent: null, model: 'openai/gpt-5', variant: 'medium' } }], false)
    expect(mocks.recordAudit).toHaveBeenCalledWith(expect.objectContaining({ depois: expect.objectContaining({ modelos: { Planejamento: 'openai/gpt-5 (medium)' } }) }))
    expect(dto.models?.planning).toMatchObject({ model: 'openai/gpt-5', variant: 'medium', overridden: true, source: 'workbench' })

    await vi.waitFor(() => expect(model.docs[0]!.stage).toBe('plan_review'))
    expect(agentOf('planning')).toEqual({ agent: 'plan', model: 'openai/gpt-5', variant: 'medium' })
  })

  it('modelo inválido recusa a abertura antes de criar a mesa', async () => {
    mocks.getTask.mockResolvedValue(task)
    mocks.assertAgentConfigs.mockRejectedValueOnce(Object.assign(new Error('Modelo do Plano: modelo x/y não está disponível no OpenCode'), { status: 400 }))
    await expect(startWorkbench('c1', 't1', undefined, undefined, { planning: { model: 'x/y', variant: null } })).rejects.toMatchObject({ status: 400 })
    expect(model.docs).toHaveLength(0)
  })

  it('sem trocas não grava modelOverrides nem audita modelos', async () => {
    mocks.getTask.mockResolvedValue(task)
    await startWorkbench('c1', 't1')

    expect(model.docs[0]!.modelOverrides ?? null).toBeNull()
    expect(mocks.assertAgentConfigs).not.toHaveBeenCalled()
    expect(mocks.recordAudit).toHaveBeenCalledWith(expect.objectContaining({ depois: { tarefa: 'OPE-134', central: 'App' } }))
    await vi.waitFor(() => expect(model.docs[0]!.stage).toBe('plan_review'))
  })
})
