import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeGithub } from '../../helpers/fake-github'
import type { MemoryModel } from '../../helpers/memory-model'

/** Ferramentas de épicos e dependências dos agentes sobre os serviços reais, com o GitHub simulado. */

const mocks = vi.hoisted(() => ({
  github: null as unknown as FakeGithub,
  models: {} as Record<string, MemoryModel>,
  pending: [] as Promise<unknown>[],
  audit: vi.fn(),
  publish: vi.fn(),
  queue: vi.fn(),
}))

vi.unmock('@/features/epics/server/gate')
vi.unmock('@/features/epics/server/deliveries')
vi.mock('ai', () => ({ dynamicTool: (def: unknown) => def }))
vi.mock('@/features/agentic/server/centrals', () => ({ listCentrals: async () => [] }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.audit, AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', MOVER: 'MOVER', EXCLUIR: 'EXCLUIR' } }))
vi.mock('@/lib/logger', () => {
  const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
  return { logger, loggerFor: () => logger }
})
vi.mock('@/lib/pusher/channels', () => ({ appChannel: () => 'private-app', publishAppEvent: mocks.publish, publishToChannels: vi.fn() }))
vi.mock('@/lib/after-response', () => ({ runAfterResponse: (_: string, task: () => Promise<unknown>) => void mocks.pending.push(task()) }))
vi.mock('@/features/observability/server/registry', () => ({ observedProjectOf: async () => null }))
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: async () => ({}) }))
vi.mock('@/lib/integrations/server', () => ({ integrationDebug: vi.fn() }))
vi.mock('@/features/agentic/server/queue', () => ({ notifyTasksColumnChanged: mocks.queue, listCentralQueue: async () => [] }))
vi.mock('@/features/agentic/server/settings', () => ({ loadAgenticSettings: async () => ({ settings: { columns: { queue: 'todo', onStart: 'doing', onPr: null, onDone: 'done' } } }) }))
vi.mock('@/features/opex-agent/server/watch-events', () => ({ watchTaskMoved: async () => {}, watchTaskArchived: async () => {}, watchTargetDeleted: async () => {} }))
vi.mock('@/features/github/server/events', () => ({ publishGithubUpdated: vi.fn() }))
vi.mock('@/features/github/server/mappings', () => ({ getMapping: async () => ({ typeLabels: {}, priorityLabels: {} }) }))
vi.mock('@/features/github/logic', async (original) => ({ ...(await original<object>()), reverseLabels: () => [], issueTaskType: () => null, mapTaskType: () => ({ value: null }), mapPriority: () => ({ value: 'medium' }) }))
vi.mock('@/features/github/client', async () => {
  const { fakeGithub } = await import('../../helpers/fake-github')
  mocks.github = fakeGithub()
  return mocks.github.clientMock()
})
vi.mock('@/lib/db/models/DevTask', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.task = memoryModel()
  return { DevTask: mocks.models.task, TaskComment: memoryModel() }
})
vi.mock('@/lib/db/models/Project', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.project = memoryModel()
  return { Project: mocks.models.project }
})
vi.mock('@/lib/db/models/TaskBoard', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.column = memoryModel()
  mocks.models.layout = memoryModel()
  return { TaskBoardColumn: mocks.models.column, TaskBoardLayout: mocks.models.layout }
})
vi.mock('@/lib/db/models/Github', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.link = memoryModel()
  return { GithubIssueLink: mocks.models.link, GithubMapping: memoryModel() }
})
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.central = memoryModel()
  mocks.models.workbench = memoryModel()
  return { AgenticCentral: mocks.models.central, AgenticWorkbench: mocks.models.workbench, AgenticEvent: memoryModel() }
})
vi.mock('@/lib/db/models/TaskAttachment', async () => ({ TaskAttachment: (await import('../../helpers/memory-model')).memoryModel() }))
vi.mock('@/lib/db/models/TimeLog', async () => ({ TimeLog: (await import('../../helpers/memory-model')).memoryModel() }))
vi.mock('@/lib/db/models/AuditLog', async () => ({ AuditLog: (await import('../../helpers/memory-model')).memoryModel() }))
vi.mock('@/lib/db/models/Plugin', async () => ({ Plugin: (await import('../../helpers/memory-model')).memoryModel() }))
vi.mock('@/lib/db/models/Orcamento', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { OrcamentoClient: memoryModel(), OrcamentoDraft: memoryModel() }
})

import { Epic, EpicLock, EpicOperation, TaskDelivery, TaskDependency, TaskRelationSync } from '@/lib/db/models/Epic'
import { needsConfirmation } from '@/features/opex-agent/server/tools/registry'
import { epicTools } from '@/features/opex-agent/server/tools/epics'
import { issueTools } from '@/features/opex-agent/server/tools/issues'
import { taskTools } from '@/features/opex-agent/server/tools/tasks'

const epicModels = [Epic, EpicLock, EpicOperation, TaskDelivery, TaskDependency, TaskRelationSync] as unknown as MemoryModel[]
const REPO = 'o/app'
let projectId = ''

const settle = async () => {
  while (mocks.pending.length) await Promise.all(mocks.pending.splice(0))
}
const tasks = () => mocks.models.task!.docs
const byCode = (code: string) => tasks().find((doc) => doc.code === code)!

const seedTask = async (code: string, fields: Record<string, unknown> = {}, issue: { number?: number; title?: string; body?: string; state?: 'OPEN' | 'CLOSED' } | null = {}) => {
  const number = issue?.number ?? Number(code.split('-')[1])
  const doc = await mocks.models.task!.create({ code, title: `Tarefa ${code}`, projectId, columnId: 'backlog', order: number, kind: 'task', epicId: null, epicOrder: 0, archived: false, priority: 'medium', taskType: 'feature', description: null, comments: [], ...fields })
  const id = String((doc as unknown as { _id: string })._id)
  if (issue) {
    mocks.github.addIssue(REPO, number, { title: String(fields.title ?? `Tarefa ${code}`), body: String(fields.description ?? ''), state: issue.state ?? 'OPEN' })
    await mocks.models.link!.create({ repo: REPO, number, url: `https://github.com/${REPO}/issues/${number}`, taskId: id, taskCode: code, issueState: issue.state === 'CLOSED' ? 'closed' : 'open', issueStateReason: null })
  }
  return id
}

type Result = Record<string, unknown>
const run = async (name: string, input: unknown): Promise<Result> => {
  const tool = [...epicTools, ...issueTools, ...taskTools].find((item) => item.name === name)!
  const result = (await tool.execute(tool.input.parse(input) as never, { sessionId: 's1', actorId: 'local' })) as Result
  await settle()
  return result
}

/** Épico APP-1 com APP-2 e APP-3 (que depende da APP-2). */
const seedEpic = async () => {
  for (const code of ['APP-2', 'APP-3']) await seedTask(code)
  const created = await run('create_epic', { title: 'Épico · Campanhas', projectId, children: [{ ref: 'APP-2' }, { ref: 'APP-3', dependsOn: ['APP-2'] }] })
  return String(created.epic)
}

beforeEach(async () => {
  vi.clearAllMocks()
  mocks.pending.length = 0
  for (const item of [...Object.values(mocks.models), ...epicModels]) item.docs.length = 0
  mocks.github.reset()
  const project = await mocks.models.project!.create({ name: 'app', repo: REPO, sigla: 'APP', closedColumnKey: 'done', entryColumnKey: 'todo', enabled: true, taskSeq: 100 })
  projectId = String((project as unknown as { _id: string })._id)
  await mocks.models.central!.create({ projectId, config: { enabled: true, columns: { inheritQueue: true, inheritMovement: true, queue: null, onStart: null, onPr: null, onDone: null } } })
  for (const key of ['backlog', 'todo', 'doing', 'done']) await mocks.models.column!.create({ key, name: key, color: '#808080', icon: 'inbox', description: null, wipLimit: null })
})

describe('criação e leitura', () => {
  it('cria com entregas novas e existentes, ligadas por key e por código, na ordem dada', async () => {
    await seedTask('APP-2')
    const created = await run('create_epic', {
      title: 'Épico · Campanhas',
      projectId,
      children: [{ key: 'tela', title: 'Tela', dependsOn: ['api', 'APP-2'] }, { key: 'api', title: 'API' }, { ref: 'o/app#2' }],
    })
    expect(created).toMatchObject({ status: 'done' })
    const epic = await run('get_epic', { epic: created.epic })
    const children = epic.children as { title: string; blocked: boolean; blockedBy?: { label: string }[] }[]
    expect(epic).toMatchObject({ columnName: 'Campanhas', progress: { total: 3, concluded: 0 } })
    expect(children.map((child) => [child.title, child.blocked])).toEqual([['Tela', true], ['API', false], ['Tarefa APP-2', false]])
    expect(children[0]!.blockedBy).toHaveLength(2)
    expect((await run('list_epics', {})).epics).toMatchObject([{ code: created.epic }])
  })

  it('disponíveis: sem a central do projeto, diz o que falta em vez de omitir a tarefa', async () => {
    mocks.models.central!.docs.length = 0
    const epic = await seedEpic()
    expect(await run('list_epic_available_tasks', { epic })).toEqual({ tasks: [], withoutCentral: [{ code: 'APP-2', reason: 'O projeto não tem central de desenvolvimento' }] })
  })

  it('disponíveis: só as filhas sem pré-requisito pendente, com o merge comprovado liberando a próxima', async () => {
    const epic = await seedEpic()
    const available = async () => ((await run('list_epic_available_tasks', { epic })).tasks as { code: string }[]).map((task) => task.code)
    expect(await available()).toEqual(['APP-2'])
    expect(((await run('list_epic_available_tasks', {})).tasks as { code: string }[]).map((task) => task.code)).toEqual(['APP-2'])
    // Concluir a tarefa sem PR mergeado não libera.
    byCode('APP-2').columnId = 'done'
    expect(await available()).toEqual([])
    mocks.github.addPr(REPO, { number: 50, closes: [2] })
    await run('sync_epic', { epic })
    expect(await available()).toEqual(['APP-3'])
  })

  it('operação que parou no meio continua com a operationKey', async () => {
    mocks.github.failWhen((path) => path === `/repos/${REPO}/issues`)
    const failed = await run('create_epic', { title: 'Campanhas', projectId, children: [{ title: 'Primeira' }] })
    expect(failed).toMatchObject({ status: 'failed', next: expect.stringContaining('resume_epic_operation') })
    mocks.github.failWhen(null)
    expect(await run('resume_epic_operation', { operationKey: failed.operationKey })).toMatchObject({ status: 'done' })
    expect(tasks()).toHaveLength(2)
  })
})

describe('vínculos e dependências', () => {
  it('vincular recusa a tarefa de outro épico; transferir leva', async () => {
    const first = await seedEpic()
    const second = String((await run('create_epic', { title: 'Outro', projectId })).epic)
    await expect(run('link_epic_tasks', { epic: second, tasks: ['APP-2'] })).rejects.toMatchObject({ code: 'EPIC_CHILD_OTHER_EPIC' })
    expect(await run('transfer_epic_tasks', { epic: second, tasks: ['APP-2'] })).toMatchObject({ transferred: ['APP-2'], progress: { total: 1 } })
    expect(await run('unlink_epic_tasks', { epic: first, tasks: ['APP-3', 'APP-2'] })).toMatchObject({ unlinked: ['APP-3'], notInEpic: ['APP-2'] })
  })

  it('update_task vincula a avulsa, mas não troca nem tira do épico', async () => {
    const epic = await seedEpic()
    await seedTask('APP-4')
    await run('update_task', { task: 'APP-4', epic, blockedBy: ['APP-3'] })
    expect(byCode('APP-4').epicId).toBe(byCode('APP-2').epicId)
    expect(await run('get_task', { task: 'APP-4' })).toMatchObject({ dependencies: { enforced: true, blocked: true, blockedBy: [{ label: 'APP-3', satisfied: false }] } })
    await expect(run('update_task', { task: 'APP-4', epic: null })).rejects.toThrow('unlink_epic_tasks')
  })

  it('grava a lista completa e recusa ciclo', async () => {
    await seedEpic()
    await expect(run('set_task_dependencies', { task: 'APP-2', blockedBy: ['APP-3'] })).rejects.toMatchObject({ code: 'DEPENDENCY_INVALID' })
    expect(await run('set_task_dependencies', { task: 'APP-3', blockedBy: [] })).toMatchObject({ blocked: false, blockers: [] })
    expect(mocks.github.blockersOf(`${REPO}#3`)).toEqual([])
  })

  it('ferramentas de issues gravam no Opex quando a issue tem tarefa', async () => {
    const epic = await seedEpic()
    await seedTask('APP-4')
    expect(await run('add_issue_dependency', { repo: REPO, number: 4, blockedBy: 2 })).toMatchObject({ savedInOpex: true, githubSync: 'synced' })
    expect(mocks.github.blockersOf(`${REPO}#4`)).toEqual([`${REPO}#2`])
    const root = Number(String(mocks.github.parentOf(`${REPO}#2`)).split('#')[1])
    expect(await run('add_sub_issue', { repo: REPO, parent: root, subIssue: 4 })).toMatchObject({ savedInOpex: true })
    expect(await run('get_epic', { epic })).toMatchObject({ progress: { total: 3 }, divergences: [] })
    // O ciclo que o GitHub aceitaria é recusado pelas regras do Opex.
    await expect(run('add_issue_dependency', { repo: REPO, number: 2, blockedBy: 4 })).rejects.toMatchObject({ code: 'DEPENDENCY_INVALID' })
    await run('remove_issue_dependency', { repo: REPO, number: 4, blockedBy: 2 })
    await run('remove_sub_issue', { repo: REPO, parent: root, subIssue: 4 })
    expect([mocks.github.blockersOf(`${REPO}#4`), mocks.github.parentOf(`${REPO}#4`), byCode('APP-4').epicId]).toEqual([[], null, null])
  })
})

describe('conversão', () => {
  const seedRoot = async () => {
    await seedTask('APP-10', { title: 'Épico · Preparação', description: ['| Etapa | Opex | Depende de |', '|---|---|---|', '| P01 | [APP-11](https://github.com/o/app/issues/11) | — |', '| P02 | [APP-12](https://github.com/o/app/issues/12) | P01 |'].join('\n') })
    for (const code of ['APP-11', 'APP-12', 'APP-13']) await seedTask(code)
  }

  it('a prévia só lê e a conversão usa as sugestões', async () => {
    await seedRoot()
    const preview = await run('preview_epic_conversion', { task: 'APP-10' })
    expect(preview).toMatchObject({ problems: [], willBeBlocked: [{ task: 'APP-12' }] })
    expect(byCode('APP-10').kind).toBe('task')
    expect(await run('convert_to_epic', { task: 'APP-10' })).toMatchObject({ status: 'done', epic: 'APP-10' })
    expect(await run('list_epic_available_tasks', { epic: 'APP-10' })).toMatchObject({ tasks: [{ code: 'APP-11' }] })
  })

  it('aceita a lista de filhas e os bloqueios escolhidos', async () => {
    await seedRoot()
    await run('convert_to_epic', { task: 'APP-10', tasks: ['APP-12', 'APP-13'], dependencies: [{ task: 'APP-13', blockedBy: ['o/app#12'] }] })
    const { children } = (await run('get_epic', { epic: 'APP-10' })) as { children: { code: string; blockedBy?: { label: string }[] }[] }
    expect(children.map((child) => [child.code, child.blockedBy?.map((item) => item.label)])).toEqual([['APP-12', ['APP-11']], ['APP-13', ['APP-12']]])
  })

  it('tarefa de outro épico exige transfer', async () => {
    await seedRoot()
    await run('create_epic', { title: 'Outro', projectId, children: [{ ref: 'APP-12' }] })
    await expect(run('convert_to_epic', { task: 'APP-10' , tasks: ['APP-12'] })).rejects.toThrow('transfer=true')
    expect(byCode('APP-10').kind).toBe('task')
  })
})

it('o que muda a estrutura do épico pede confirmação, e a exceção manual não existe para os agentes', () => {
  expect(epicTools.filter((tool) => needsConfirmation(tool)).map((tool) => tool.name).sort()).toEqual(['archive_epic', 'conclude_epic', 'convert_to_epic', 'reopen_epic', 'resume_epic_execution', 'start_epic_execution', 'start_epic_tasks', 'transfer_epic_tasks', 'unlink_epic_tasks'])
  expect(epicTools.some((tool) => /exception|excecao/.test(tool.name))).toBe(false)
})
