import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  loadSettings: vi.fn(),
  availability: vi.fn(),
  concluded: vi.fn(),
  find: vi.fn(),
  updateOne: vi.fn(),
  publish: vi.fn(),
  getTask: vi.fn(),
  stream: vi.fn(),
  decide: vi.fn(),
  usage: vi.fn(),
  docs: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn() }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/models/AiUsageLog", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({ AiUsageLog: { create: mocks.usage } }))()) as Record<string, unknown>) }))
vi.mock('@/lib/db/models/DevTask', () => ({ DevTask: { find: mocks.find, updateOne: mocks.updateOne } }))
vi.mock("@nandobfer/integracoes/modules/server/debug", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({ integrationDebug: () => ({ step: vi.fn(), info: vi.fn(), success: vi.fn(), error: vi.fn(), warn: vi.fn(), request: vi.fn(), response: vi.fn() }) }))()) as Record<string, unknown>) }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/stream", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({ streamAi: mocks.stream }))()) as Record<string, unknown>) }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/decide", () => ({ decide: mocks.decide }))
vi.mock('@/features/ai/server/settings', () => ({ loadTaskTagsSettings: mocks.loadSettings, availabilityOfTaskTags: mocks.availability }))
vi.mock('@/features/tasks/server/service', () => ({ concludedColumnKeys: mocks.concluded, getTask: mocks.getTask, publishTasksUpdated: mocks.publish }))

import { DEFAULT_TASK_TAGS_SETTINGS, type TaskTagsSettings } from '@/features/ai/schemas'
import { taskTagsSourceHash } from '@/features/ai/task-tags'
import { generateTagsForInput, generateTaskTags, runTaskTagsBackfill, runTaskTagsConcludedBackfill } from '@/features/ai/server/task-tags'

const settings = (overrides: Partial<TaskTagsSettings> = {}): TaskTagsSettings => ({ ...DEFAULT_TASK_TAGS_SETTINGS, enabled: true, provider: 'gemini', model: 'gemini-3-flash', ...overrides })

const task = (overrides: Record<string, unknown> = {}) => ({ id: 'a', code: 'OPX-1', title: 'Ajustar rodapé', description: 'Corpo', taskType: 'bugfix', project: null, summary: null, ...overrides })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.loadSettings.mockResolvedValue({ settings: settings(), isDefault: false, updatedAt: new Date() })
  mocks.availability.mockResolvedValue({ available: true, reason: null })
  mocks.concluded.mockResolvedValue(['done'])
  mocks.docs = []
  mocks.find.mockImplementation(() => ({ select: () => ({ lean: async () => mocks.docs }) }))
  mocks.getTask.mockImplementation(async (id: string) => task({ id }))
  mocks.stream.mockImplementation(async function* () {
    yield { type: 'delta', text: '{"tags":["tarefas"]}' }
    yield { type: 'done', finishReason: 'stop', durationMs: 5, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: null } }
  })
})

describe('generateTaskTags', () => {
  it('gera pelo provedor de texto e grava as tags com o hash da fonte', async () => {
    const tags = await generateTaskTags('a')
    expect(tags).toEqual(['tarefas'])
    expect(mocks.updateOne).toHaveBeenCalledWith(
      { _id: 'a' },
      expect.objectContaining({ $set: expect.objectContaining({ tags: ['tarefas'], tagsSourceHash: expect.any(String), tagsUpdatedAt: expect.any(Date) }) }),
      { timestamps: false },
    )
    expect(mocks.publish).toHaveBeenCalledWith(['a'])
  })

  it('gera pelo JEV (uma pergunta noul por tag, acima do limiar)', async () => {
    mocks.loadSettings.mockResolvedValue({ settings: settings({ provider: 'jev', model: 'jev-latest', jevThreshold: 0.5 }), isDefault: false, updatedAt: new Date() })
    mocks.decide.mockResolvedValue({ answers: { tag_tarefas: { type: 'noul', noul: 0.9 }, tag_horas: { type: 'noul', noul: 0.2 } } })
    expect(await generateTaskTags('a')).toEqual(['tarefas'])
    expect(mocks.decide).toHaveBeenCalledOnce()
    expect(mocks.decide).toHaveBeenCalledWith(expect.objectContaining({ provider: 'jev', model: 'jev-latest', tracking: { feature: 'task-tags', subject: 'a' } }))
    expect(mocks.usage).not.toHaveBeenCalled()
  })

  it('modelo de decisão de outro provedor: mesmo limiar, máximo de tags e uma linha de uso por geração', async () => {
    const decision = { provider: 'gemini' as const, model: 'gemini-decision-2', modality: 'decision' as const, jevThreshold: 0.5 }
    mocks.loadSettings.mockResolvedValue({ settings: settings({ ...decision, maxTags: 1 }), isDefault: false, updatedAt: new Date() })
    mocks.decide.mockResolvedValue({ answers: { tag_tarefas: { type: 'noul', noul: 0.7 }, tag_horas: { type: 'noul', noul: 0.9 } }, usage: { inputTokens: 100, outputTokens: null }, costUsd: 0.002 })
    expect(await generateTaskTags('a')).toEqual(['horas'])
    expect(mocks.decide).toHaveBeenCalledWith(expect.objectContaining({ provider: 'gemini', model: 'gemini-decision-2' }))
    expect(mocks.stream).not.toHaveBeenCalled()
    expect(mocks.usage).toHaveBeenCalledOnce()
    expect(mocks.usage).toHaveBeenCalledWith(expect.objectContaining({ feature: 'task-tags', provider: 'gemini', ok: true, inputTokens: 100, costUsd: 0.002 }))
  })

  it.each(['gemini', 'jev'] as const)('nenhuma resposta (%s) é falha: a tarefa não é gravada como "sem tags"', async (provider) => {
    mocks.loadSettings.mockResolvedValue({ settings: settings({ provider, model: 'm', modality: 'decision' }), isDefault: false, updatedAt: new Date() })
    mocks.decide.mockResolvedValue({ answers: {}, usage: {}, costUsd: 0 })
    expect(await generateTaskTags('a')).toBeNull()
    expect(mocks.updateOne).not.toHaveBeenCalled()
    if (provider === 'gemini') expect(mocks.usage).toHaveBeenCalledWith(expect.objectContaining({ ok: false }))
  })

  it('respostas todas abaixo do limiar gravam a tarefa sem tags', async () => {
    mocks.loadSettings.mockResolvedValue({ settings: settings({ provider: 'gemini', model: 'm', modality: 'decision' }), isDefault: false, updatedAt: new Date() })
    mocks.decide.mockResolvedValue({ answers: { tag_tarefas: { type: 'noul', noul: 0.01 } }, usage: {}, costUsd: 0 })
    expect(await generateTaskTags('a')).toEqual([])
    expect(mocks.updateOne).toHaveBeenCalledOnce()
  })

  it('tags avulsas do portal também enviam contexto para o registro centralizado', async () => {
    mocks.loadSettings.mockResolvedValue({ settings: settings({ provider: 'jev', model: 'jev-latest' }) })
    mocks.decide.mockResolvedValue({ answers: { tag_tarefas: { type: 'noul', noul: 0.9 } } })
    expect(await generateTagsForInput({ title: 'Rodapé', description: 'Corpo', taskType: 'bugfix', projectName: null, summary: null }, 'client:draft')).toEqual(['tarefas'])
    expect(mocks.decide).toHaveBeenCalledWith(expect.objectContaining({ tracking: { feature: 'task-tags', subject: 'client:draft' } }))
    expect(mocks.usage).not.toHaveBeenCalled()
  })
})

describe('runTaskTagsBackfill', () => {
  it('com a feature indisponível, não varre nada', async () => {
    mocks.availability.mockResolvedValue({ available: false, reason: 'desativada' })
    expect(await runTaskTagsBackfill()).toContain('Pulada')
    expect(mocks.find).not.toHaveBeenCalled()
  })

  it('varre só as não arquivadas fora das colunas de conclusão e sem tags atualizadas', async () => {
    const current = { title: 'Título B', description: 'Corpo B' }
    mocks.docs = [
      { _id: 'a', code: 'OPX-1', title: 'Título A', description: 'Corpo A', tagsSourceHash: null },
      { _id: 'b', code: 'OPX-2', title: current.title, description: current.description, tagsSourceHash: taskTagsSourceHash(current) },
    ]
    expect(await runTaskTagsBackfill()).toContain('1 tarefa(s) marcada(s)')
    expect(mocks.find).toHaveBeenCalledWith({ archived: { $ne: true }, columnId: { $nin: ['done'] } })
    expect(mocks.getTask).toHaveBeenCalledTimes(1)
    expect(mocks.getTask).toHaveBeenCalledWith('a')
  })

  it('nada pendente devolve o aviso sem gerar', async () => {
    const current = { title: 'Título B', description: 'Corpo B' }
    mocks.docs = [{ _id: 'b', code: 'OPX-2', title: current.title, description: current.description, tagsSourceHash: taskTagsSourceHash(current) }]
    expect(await runTaskTagsBackfill()).toBe('Nenhuma tag pendente')
    expect(mocks.getTask).not.toHaveBeenCalled()
  })
})

describe('runTaskTagsConcludedBackfill', () => {
  it('com a feature indisponível, não varre nada', async () => {
    mocks.availability.mockResolvedValue({ available: false, reason: 'desativada' })
    expect(await runTaskTagsConcludedBackfill()).toContain('Pulada')
    expect(mocks.find).not.toHaveBeenCalled()
  })

  it('sem colunas de conclusão configuradas, não varre nada', async () => {
    mocks.concluded.mockResolvedValue([])
    expect(await runTaskTagsConcludedBackfill()).toContain('Nenhuma coluna de conclusão')
    expect(mocks.find).not.toHaveBeenCalled()
  })

  it('escopo "pending" varre só as concluídas sem tags atualizadas', async () => {
    mocks.docs = [
      { _id: 'a', code: 'OPX-1', title: 'Título A', description: 'Corpo A', tagsSourceHash: null },
      { _id: 'b', code: 'OPX-2', title: 'Título B', description: 'Corpo B', tagsSourceHash: taskTagsSourceHash({ title: 'Título B', description: 'Corpo B' }) },
    ]
    expect(await runTaskTagsConcludedBackfill('pending')).toContain('1 tarefa(s) marcada(s)')
    expect(mocks.find).toHaveBeenCalledWith({ archived: { $ne: true }, columnId: { $in: ['done'] } })
    expect(mocks.getTask).toHaveBeenCalledTimes(1)
    expect(mocks.getTask).toHaveBeenCalledWith('a')
  })

  it('escopo "all" regenera mesmo as concluídas já atualizadas', async () => {
    const current = { title: 'Título B', description: 'Corpo B' }
    mocks.docs = [{ _id: 'b', code: 'OPX-2', title: current.title, description: current.description, tagsSourceHash: taskTagsSourceHash(current) }]
    expect(await runTaskTagsConcludedBackfill('all')).toContain('1 tarefa(s) marcada(s)')
    expect(mocks.getTask).toHaveBeenCalledWith('b')
  })

  it('escopo "pending" sem pendentes devolve o aviso', async () => {
    const current = { title: 'Título B', description: 'Corpo B' }
    mocks.docs = [{ _id: 'b', code: 'OPX-2', title: current.title, description: current.description, tagsSourceHash: taskTagsSourceHash(current) }]
    expect(await runTaskTagsConcludedBackfill('pending')).toContain('Nenhuma tag pendente nas tarefas concluídas')
    expect(mocks.getTask).not.toHaveBeenCalled()
  })
})
