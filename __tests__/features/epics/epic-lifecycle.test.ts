import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeGithub } from '../../helpers/fake-github'
import type { MemoryModel } from '../../helpers/memory-model'

/** Criação, conversão, ciclo de vida e reconciliação, com os serviços de tarefas, colunas e issues reais. */

const mocks = vi.hoisted(() => ({
  github: null as unknown as FakeGithub,
  models: {} as Record<string, MemoryModel>,
  pending: [] as Promise<unknown>[],
  audit: vi.fn(),
  strictAudit: vi.fn(),
  publish: vi.fn(),
  queue: vi.fn(),
}))

vi.unmock('@/features/epics/server/gate')
vi.unmock('@/features/epics/server/deliveries')
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.audit, recordAuditStrict: mocks.strictAudit, AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', MOVER: 'MOVER', EXCLUIR: 'EXCLUIR' } }))
vi.mock('@/lib/logger', () => {
  const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
  return { logger, loggerFor: () => logger }
})
vi.mock('@/lib/pusher/channels', () => ({ appChannel: () => 'private-app', publishAppEvent: mocks.publish, publishToChannels: vi.fn() }))
vi.mock('@/lib/after-response', () => ({ runAfterResponse: (_: string, task: () => Promise<unknown>) => void mocks.pending.push(task()) }))
vi.mock('@/features/observability/server/registry', () => ({ observedProjectOf: async () => null }))
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: async () => ({}) }))
vi.mock('@/lib/integrations/server', () => ({ integrationDebug: vi.fn() }))
vi.mock('@/features/agentic/server/queue', () => ({ notifyTasksColumnChanged: mocks.queue, queuePlacements: async () => new Map() }))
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
  const link = memoryModel()
  const create = link.create
  // Índice único de repositório + número: é ele que decide entre dois importadores.
  link.create = async (doc) => {
    if (link.docs.some((item) => item.repo === doc.repo && item.number === doc.number)) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
    return create(doc)
  }
  mocks.models.link = link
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
import { conversionPlan } from '@/features/epics/conversion'
import { linkVersion } from '@/features/epics/keys'
import { convertEpicSchema, createEpicSchema, saveStructureSchema, type CreateEpicInput } from '@/features/epics/schemas'
import { linkChildren } from '@/features/epics/server/children'
import { recordWorkbenchMerge } from '@/features/epics/server/deliveries'
import { getEpicGraph } from '@/features/epics/server/graph-view'
import { previewConversion } from '@/features/epics/server/conversion-preview'
import { resumeOperation, startOperation } from '@/features/epics/server/operations'
import { archiveEpic, concludeEpic, getEpic, listEpics, reopenEpic } from '@/features/epics/server/service'
import { reconcileEpic, runEpicsSync, syncEpic } from '@/features/epics/server/sync'
import { importIssue } from '@/features/epics/server/import'
import { discoverSubIssues } from '@/features/epics/server/sub-issues'
import { applyTaskLinks } from '@/features/epics/server/task-links'
import { issueTaskMarker, NO_TASK_MARKER, reservedTaskOfIssue, toIssueLite } from '@/features/github/logic'
import { processIssue } from '@/features/github/server/sync'
import { deleteTask, moveTask } from '@/features/tasks/server/service'
import { proposalContentSchema } from '@/features/prognostic-agent/schemas'
import { approveProposals } from '@/features/prognostic-agent/server/conversion'
import { loadEvolution } from '@/features/prognostic-agent/server/evolution'
import { discardProposal, editProposal, getProposal, reopenProposal } from '@/features/prognostic-agent/server/proposals'
import { delivery, fact, finding, objectId, prognosticDb, monitorDb, proposalInput, report, resetPrognostic } from '../../helpers/prognostic'

const epicModels = [Epic, EpicLock, EpicOperation, TaskDelivery, TaskDependency, TaskRelationSync] as unknown as MemoryModel[]
const model = (value: unknown) => value as MemoryModel
const REPO = 'o/app'
const ACTOR = 'local'
let projectId = ''

const settle = async () => {
  while (mocks.pending.length) await Promise.all(mocks.pending.splice(0))
}
const tasks = () => mocks.models.task!.docs
const byCode = (code: string) => tasks().find((doc) => doc.code === code)!
const idOf = (code: string) => String(byCode(code)._id)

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

/** A rotina do GitHub lendo uma issue. */
const syncIssue = async (number: number, project = mocks.models.project!.docs[0]!) => {
  const result = { created: 0, linked: 0, updated: 0 }
  const issue = toIssueLite(await mocks.github.request(`/repos/${project.repo}/issues/${number}`))!
  await processIssue(project as never, issue, { typeRules: [], priorityRules: [] } as never, result)
  return result
}

const createInput = (fields: Partial<Record<keyof CreateEpicInput, unknown>> = {}) =>
  createEpicSchema.parse({
    key: 'op-create-1',
    title: 'Campanhas',
    projectId,
    color: '#8000FF',
    icon: 'target',
    columnName: 'Campanhas',
    children: [
      { kind: 'new', key: 'b', title: 'Segunda' },
      { kind: 'new', key: 'a', title: 'Primeira' },
    ],
    dependencies: [{ blocked: 'b', blocker: 'item:a' }],
    ...fields,
  })

const createEpic = async (fields: Partial<Record<keyof CreateEpicInput, unknown>> = {}) => {
  const operation = await startOperation({ kind: 'create', input: createInput(fields) }, ACTOR, { wait: true })
  await settle()
  return operation
}

beforeEach(async () => {
  vi.clearAllMocks()
  mocks.strictAudit.mockReset().mockResolvedValue(undefined)
  mocks.pending.length = 0
  for (const item of [...Object.values(mocks.models), ...epicModels]) item.docs.length = 0
  mocks.github.reset()
  const project = await mocks.models.project!.create({ name: 'app', repo: REPO, sigla: 'APP', closedColumnKey: 'done', entryColumnKey: 'todo', enabled: true, taskSeq: 100 })
  projectId = String((project as unknown as { _id: string })._id)
  for (const key of ['backlog', 'todo', 'doing', 'done']) await mocks.models.column!.create({ key, name: key, color: '#808080', icon: 'inbox', description: null, wipLimit: null })
})

describe('criação do épico', () => {
  it('cria coluna, tarefa principal e filhas com issue, filiação e bloqueios nos dois lados', async () => {
    const operation = await createEpic()
    expect(operation).toMatchObject({ status: 'done', running: false })
    expect(operation.items.map((item) => item.status)).toEqual(['done', 'done', 'done'])
    const epicId = operation.epicTaskId!
    const detail = await getEpic(epicId)
    expect(detail).toMatchObject({ title: 'Campanhas', status: 'active', progress: { total: 2, concluded: 0 } })
    expect(detail.columnKey).toBeTruthy()
    expect(tasks().every((doc) => doc.columnId === detail.columnKey)).toBe(true)
    // A ordem é a da revisão, e não a da criação (que segue os pré-requisitos).
    expect(detail.children.map((child) => child.task.title)).toEqual(['Segunda', 'Primeira'])
    expect(detail.children.map((child) => child.blocked)).toEqual([true, false])
    const [second, first] = detail.children
    expect(mocks.github.parentOf(`${REPO}#${second!.issue!.number}`)).toBe(`${REPO}#${detail.issue!.number}`)
    expect(mocks.github.blockersOf(`${REPO}#${second!.issue!.number}`)).toEqual([`${REPO}#${first!.issue!.number}`])
  })

  it('repetir o envio com a mesma chave não duplica nada', async () => {
    await createEpic()
    const [count, writes] = [tasks().length, mocks.github.writes().length]
    expect(await createEpic()).toMatchObject({ status: 'done' })
    expect(tasks()).toHaveLength(count)
    expect(mocks.github.writes()).toHaveLength(writes)
  })

  it('falha no meio guarda o que deu certo e a retomada conclui o resto', async () => {
    let posts = 0
    // A terceira issue (a "Segunda") falha.
    mocks.github.failWhen((path) => path === `/repos/${REPO}/issues` && ++posts === 3)
    const failed = await createEpic()
    expect(failed.status).toBe('failed')
    expect(failed.items.map((item) => [item.label, item.status])).toEqual([
      ['Campanhas', 'done'],
      ['Segunda', 'failed'],
      ['Primeira', 'done'],
    ])
    mocks.github.failWhen(null)
    expect(await resumeOperation('op-create-1', { wait: true })).toMatchObject({ status: 'done' })
    await settle()
    expect(tasks()).toHaveLength(3)
    expect(mocks.github.issues.size).toBe(3)
  })

  it('issue criada sem registro (queda no meio) é reaproveitada na retomada', async () => {
    const create = mocks.models.link!.create
    let links = 0
    mocks.models.link!.create = async (doc) => {
      if (++links === 3) throw new Error('queda')
      return create(doc)
    }
    const failed = await createEpic()
    mocks.models.link!.create = create
    expect(failed.status).toBe('failed')
    expect(mocks.github.issues.size).toBe(3)
    const resumed = await resumeOperation('op-create-1', { wait: true })
    await settle()
    expect(resumed).toMatchObject({ status: 'done' })
    expect(mocks.github.issues.size).toBe(3)
    expect(tasks()).toHaveLength(3)
    expect((await getEpic(resumed.epicTaskId!)).children.map((child) => [child.task.title, child.blocked])).toEqual([['Segunda', true], ['Primeira', false]])
  })

  it('resposta perdida: a retomada usa a issue da própria operação, e não uma homônima criada por outra pessoa', async () => {
    let posts = 0
    mocks.github.loseResponseWhen(() => ++posts === 3)
    expect((await createEpic()).status).toBe('failed')
    mocks.github.loseResponseWhen(null)
    // A mais recente com o mesmo título, no mesmo intervalo.
    mocks.github.addIssue(REPO, 9500, { title: 'Segunda' })
    // A rotina do GitHub não importa a issue de uma operação em aberto.
    const own = [...mocks.github.issues.values()].find((issue) => issue.title === 'Segunda' && issue.number !== 9500)!
    expect(await syncIssue(own.number)).toEqual({ created: 0, linked: 0, updated: 0 })

    const resumed = await resumeOperation('op-create-1', { wait: true })
    await settle()
    expect(resumed.status).toBe('done')
    const second = (await getEpic(resumed.epicTaskId!)).children.find((child) => child.task.title === 'Segunda')!
    expect(second.issue!.number).toBe(own.number)
    expect(mocks.models.link!.docs.some((doc) => doc.number === 9500)).toBe(false)
    expect(mocks.github.issues.size).toBe(4)
    expect(tasks()).toHaveLength(3)
  })

  /** A issue da "Segunda" nasce, mas a resposta se perde e a operação para. */
  const lostIssue = async () => {
    let posts = 0
    mocks.github.loseResponseWhen(() => ++posts === 3)
    expect((await createEpic()).status).toBe('failed')
    mocks.github.loseResponseWhen(null)
    const issue = [...mocks.github.issues.values()].find((item) => item.title === 'Segunda')!
    return { number: issue.number, key: `${REPO}#${issue.number}`, taskId: reservedTaskOfIssue(issue.body)! }
  }

  it('descrição editada na issue antes da retomada: ela é reconhecida pelo histórico e o texto da pessoa vale', async () => {
    const { number, key, taskId } = await lostIssue()
    mocks.github.editBody(key, 'Texto da pessoa')
    expect(await syncIssue(number)).toEqual({ created: 0, linked: 0, updated: 0 })
    const resumed = await resumeOperation('op-create-1', { wait: true })
    await settle()
    expect(resumed.status).toBe('done')
    expect(mocks.github.issues.size).toBe(3)
    expect(mocks.models.link!.docs.find((doc) => doc.number === number)).toMatchObject({ taskId })
    expect(tasks().find((doc) => String(doc._id) === taskId)).toMatchObject({ description: 'Texto da pessoa' })
  })

  it.each([['a mesma conta', false], ['o token já de outra conta', true]])('sem a versão original no histórico e com %s, não cria outra issue até a pessoa dizer se aquela é a do item', async (_, switched) => {
    const { number, key, taskId } = await lostIssue()
    mocks.github.editBody(key, 'Texto da pessoa', { erase: true })
    if (switched) mocks.github.switchAccount()
    expect((await syncIssue(number)).created).toBe(0)
    const stuck = await resumeOperation('op-create-1', { wait: true })
    expect(stuck.status).toBe('failed')
    expect(JSON.stringify(stuck.items)).toContain(`#${number}`)
    expect(mocks.github.issues.size).toBe(3)

    mocks.github.editBody(key, `Texto da pessoa\n\n${issueTaskMarker(taskId)}`)
    expect((await resumeOperation('op-create-1', { wait: true })).status).toBe('done')
    await settle()
    expect(mocks.github.issues.size).toBe(3)
    expect(tasks()).toHaveLength(3)
  })

  it('a pessoa diz que a issue não é do item: ela é importada à parte e a operação segue com uma nova', async () => {
    const { number, key, taskId } = await lostIssue()
    mocks.github.editBody(key, `Outra coisa\n\n${NO_TASK_MARKER}`, { erase: true })
    expect((await syncIssue(number)).created).toBe(1)
    expect((await resumeOperation('op-create-1', { wait: true })).status).toBe('done')
    await settle()
    expect(mocks.github.issues.size).toBe(4)
    expect(mocks.models.link!.docs.find((doc) => doc.taskId === taskId)!.number).not.toBe(number)
  })

  it('operação em aberto não segura a issue sem histórico de outro repositório', async () => {
    await lostIssue()
    const other = await mocks.models.project!.create({ name: 'site', repo: 'o/site', sigla: 'SIT', closedColumnKey: 'done', entryColumnKey: 'todo', enabled: true, taskSeq: 0 })
    mocks.github.addIssue('o/site', 60, { title: 'De outro repositório' })
    mocks.github.editBody('o/site#60', 'Texto novo', { erase: true })
    expect((await syncIssue(60, other as never)).created).toBe(1)
  })

  it('homônima importada pela rotina não é adotada no lugar da entrega', async () => {
    let posts = 0
    mocks.github.failWhen((path) => path === `/repos/${REPO}/issues` && ++posts === 3)
    expect((await createEpic()).status).toBe('failed')
    mocks.github.failWhen(null)
    mocks.github.addIssue(REPO, 500, { title: 'Segunda' })
    expect((await syncIssue(500)).created).toBe(1)
    const resumed = await resumeOperation('op-create-1', { wait: true })
    await settle()
    const imported = mocks.models.link!.docs.find((doc) => doc.number === 500)!.taskId
    expect((await getEpic(resumed.epicTaskId!)).children.map((child) => child.task.id)).not.toContain(imported)
    expect(tasks().find((doc) => String(doc._id) === imported)!.epicId ?? null).toBeNull()
    expect(tasks()).toHaveLength(4)
  })

  it('entregas com o mesmo título continuam distintas quando as duas respostas se perdem', async () => {
    let posts = 0
    mocks.github.loseResponseWhen(() => ++posts > 1)
    const children = [{ kind: 'new', key: 'x', title: 'Igual' }, { kind: 'new', key: 'y', title: 'Igual' }]
    expect((await createEpic({ children, dependencies: [] })).status).toBe('failed')
    mocks.github.loseResponseWhen(null)
    const resumed = await resumeOperation('op-create-1', { wait: true })
    await settle()
    expect(resumed.status).toBe('done')
    expect(mocks.github.issues.size).toBe(3)
    const detail = await getEpic(resumed.epicTaskId!)
    expect(new Set(detail.children.map((child) => child.issue!.number)).size).toBe(2)
    for (const child of detail.children) expect(reservedTaskOfIssue(mocks.github.issues.get(`${REPO}#${child.issue!.number}`)!.body)).toBe(child.task.id)
  })

  it('sem a tarefa principal não sobra coluna nem épico', async () => {
    mocks.github.failWhen((path) => path === `/repos/${REPO}/issues`)
    expect(await createEpic()).toMatchObject({ status: 'failed', epicTaskId: null })
    expect(model(Epic).docs).toHaveLength(0)
    expect(tasks()).toHaveLength(0)
    expect(mocks.models.column!.docs).toHaveLength(4)
  })

  it('ciclo na lista é recusado antes de criar qualquer coisa', async () => {
    await expect(createEpic({ dependencies: [{ blocked: 'b', blocker: 'item:a' }, { blocked: 'a', blocker: 'item:b' }] })).rejects.toMatchObject({ code: 'DEPENDENCY_INVALID' })
    expect(tasks()).toHaveLength(0)
    expect(mocks.github.writes()).toHaveLength(0)
  })
})

describe('importação de issues', () => {
  const linkOf = (number: number) => mocks.models.link!.docs.filter((doc) => doc.number === number)

  it('importação do épico e rotina do GitHub ao mesmo tempo geram uma tarefa só', async () => {
    mocks.github.addIssue(REPO, 30, { title: 'Só no GitHub' })
    const [imported, routine] = await Promise.all([importIssue({ repo: REPO, number: 30 }, { openColumnId: 'backlog' }, ACTOR), syncIssue(30)])
    await settle()
    expect(tasks()).toHaveLength(1)
    expect(Number(imported.created) + routine.created).toBe(1)
    expect(linkOf(30)).toHaveLength(1)
    expect(linkOf(30)[0]).toMatchObject({ taskId: String(tasks()[0]!._id), taskCode: tasks()[0]!.code, reservedAt: null })
    expect(imported.taskId).toBe(String(tasks()[0]!._id))
  })

  it('queda entre a tarefa e o vínculo: a próxima leitura conclui, sem uma segunda tarefa', async () => {
    mocks.github.addIssue(REPO, 30, { title: 'Só no GitHub' })
    const update = mocks.models.link!.updateOne
    // A renovação da reserva passa; só a conclusão do vínculo falha.
    mocks.models.link!.updateOne = async (...args) => {
      if ((args[1] as { $set?: { reservedAt?: unknown } }).$set?.reservedAt === null) throw new Error('queda')
      return update(...args)
    }
    try {
      // A tarefa já existe com o id reservado: ela vale, e só o vínculo fica para depois.
      expect((await syncIssue(30)).created).toBe(1)
    } finally {
      mocks.models.link!.updateOne = update
    }
    expect(tasks()).toHaveLength(1)
    expect(linkOf(30)[0]!.reservedAt).not.toBeNull()
    linkOf(30)[0]!.reservedAt = new Date(0)
    expect(await importIssue({ repo: REPO, number: 30 }, { openColumnId: 'backlog' }, ACTOR)).toEqual({ taskId: String(tasks()[0]!._id), created: false })
    await settle()
    expect(tasks()).toHaveLength(1)
    expect(linkOf(30)[0]).toMatchObject({ taskCode: tasks()[0]!.code, reservedAt: null })
  })

  const importHere = () => importIssue({ repo: REPO, number: 30 }, { openColumnId: 'backlog' }, ACTOR)

  it('importação lenta que falha não apaga a reserva de quem a assumiu', async () => {
    mocks.github.addIssue(REPO, 30, { title: 'Só no GitHub' })
    const { create } = mocks.models.task!
    let finish = () => {}
    const paused = new Promise<void>((resolve) => (finish = resolve))
    let second: ReturnType<typeof importHere> | null = null
    try {
      mocks.models.task!.create = async () => {
        // A primeira passou do prazo: a segunda assume a reserva e para no meio da gravação.
        linkOf(30)[0]!.reservedAt = new Date(0)
        await new Promise<void>((reached) => {
          mocks.models.task!.create = async (doc) => {
            reached()
            await paused
            return create(doc)
          }
          second = importHere()
        })
        throw new Error('queda')
      }
      await expect(syncIssue(30)).rejects.toThrow('queda')
      expect(linkOf(30)).toHaveLength(1)
      expect((await syncIssue(30)).created).toBe(0)
      finish()
      expect(await second!).toMatchObject({ created: true })
    } finally {
      mocks.models.task!.create = create
    }
    await settle()
    expect(tasks()).toHaveLength(1)
    expect(linkOf(30)[0]).toMatchObject({ taskId: String(tasks()[0]!._id), reservedAt: null, reservedBy: null })
  })

  it('importação lenta que volta depois de outra concluir não grava a tarefa de novo', async () => {
    mocks.github.addIssue(REPO, 30, { title: 'Só no GitHub' })
    const link = mocks.models.link!
    const { updateOne } = link
    link.updateOne = async (...args) => {
      link.updateOne = updateOne
      linkOf(30)[0]!.reservedAt = new Date(0)
      expect((await importHere()).created).toBe(true)
      return updateOne(...args)
    }
    expect((await syncIssue(30)).created).toBe(0)
    await settle()
    expect(tasks()).toHaveLength(1)
    expect(linkOf(30)[0]).toMatchObject({ taskId: String(tasks()[0]!._id), reservedAt: null })
  })

  it('três importadores: o que volta por último não duplica nem apaga a tarefa já publicada', async () => {
    mocks.github.addIssue(REPO, 30, { title: 'Só no GitHub' })
    const model = mocks.models.task!
    const { create, deleteOne } = model
    // O `_id` é único, como no Mongo.
    const insert: typeof create = async (doc) => {
      if (tasks().some((item) => String(item._id) === String(doc._id))) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
      return create(doc)
    }
    const removed = vi.fn(deleteOne)
    model.deleteOne = removed
    model.create = async (doc) => {
      // A já conferiu a reserva e parou antes de gravar; B a assume e falha; C a assume e conclui.
      linkOf(30)[0]!.reservedAt = new Date(0)
      model.create = async () => {
        throw new Error('queda')
      }
      await expect(importHere()).rejects.toThrow('queda')
      model.create = insert
      expect(await importHere()).toEqual({ taskId: String(doc._id), created: true })
      tasks()[0]!.comments = [{ text: 'Comentário já feito' }]
      return insert(doc)
    }
    try {
      expect((await syncIssue(30)).created).toBe(0)
    } finally {
      Object.assign(model, { create, deleteOne })
    }
    await settle()
    expect(tasks()).toHaveLength(1)
    expect(tasks()[0]).toMatchObject({ comments: [{ text: 'Comentário já feito' }] })
    expect(removed).not.toHaveBeenCalled()
    expect(linkOf(30)[0]).toMatchObject({ taskId: String(tasks()[0]!._id), taskCode: tasks()[0]!.code, reservedAt: null })
  })

  it('a issue passou a outra tarefa durante a gravação: a nova sai sem ter sido publicada', async () => {
    mocks.github.addIssue(REPO, 30, { title: 'Só no GitHub' })
    const { create } = mocks.models.task!
    mocks.models.task!.create = async (doc) => {
      Object.assign(linkOf(30)[0]!, { taskId: 'outra', reservedAt: null, reservedBy: null })
      return create(doc)
    }
    mocks.audit.mockClear()
    mocks.queue.mockClear()
    try {
      expect((await syncIssue(30)).created).toBe(0)
    } finally {
      mocks.models.task!.create = create
    }
    await settle()
    expect(tasks()).toHaveLength(0)
    expect(mocks.audit).not.toHaveBeenCalled()
    expect(mocks.queue).not.toHaveBeenCalled()
    expect(linkOf(30)[0]).toMatchObject({ taskId: 'outra' })
  })
})

describe('sub-issues na criação', () => {
  it('traz a tarefa de cada uma, o épico atual, os bloqueios e o que impede a escolha', async () => {
    const other = (await createEpic()).epicTaskId!
    mocks.github.addIssue(REPO, 40, { title: 'Organizador' })
    await seedTask('APP-41')
    const taken = await seedTask('APP-42')
    await linkChildren(other, [taken], ACTOR)
    await settle()
    mocks.github.addIssue(REPO, 43, { title: 'Só no GitHub' })
    mocks.github.addIssue('x/fora', 5, { title: 'Repositório sem projeto' })
    for (const key of [`${REPO}#41`, `${REPO}#42`, `${REPO}#43`, 'x/fora#5']) mocks.github.setParent(key, `${REPO}#40`)
    mocks.github.block(`${REPO}#43`, `${REPO}#41`)
    const [count, writes] = [tasks().length, mocks.github.writes().length]

    const { issue, candidates, warnings } = await discoverSubIssues({ repo: REPO, number: 40 })
    const of = (number: number) => candidates.find((item) => item.issue!.number === number)!
    expect(issue).toMatchObject({ number: 40, title: 'Organizador' })
    expect(of(41)).toMatchObject({ task: { code: 'APP-41' }, selected: true, conflict: null, githubParent: `${REPO}#40` })
    expect(of(42)).toMatchObject({ selected: false, currentEpic: { id: other } })
    expect(of(43)).toMatchObject({ task: null, selected: true, dependencies: [{ blocker: `item:${of(41).key}`, label: 'APP-41', sources: ['github'] }] })
    expect(of(5)).toMatchObject({ selected: false, conflict: expect.stringContaining('não está vinculado') })
    expect(warnings).toEqual([])
    expect(tasks()).toHaveLength(count)
    expect(mocks.github.writes()).toHaveLength(writes)
  })

  it('avisa quando a lista ou os bloqueios vieram incompletos e recusa a issue sem acesso', async () => {
    mocks.github.addIssue(REPO, 40, { title: 'Organizador' })
    mocks.github.addIssue(REPO, 41, { title: 'Uma' })
    mocks.github.setParent(`${REPO}#41`, `${REPO}#40`)
    mocks.github.breakList(`${REPO}#41`, 'blockedBy')
    expect((await discoverSubIssues({ repo: REPO, number: 40 })).warnings.join(' ')).toContain(`bloqueios de ${REPO}#41`)
    mocks.github.breakList(`${REPO}#40`, 'subIssues')
    expect((await discoverSubIssues({ repo: REPO, number: 40 })).warnings.join(' ')).toContain('incompleta')
    mocks.github.hide(`${REPO}#40`)
    await expect(discoverSubIssues({ repo: REPO, number: 40 })).rejects.toMatchObject({ status: 404 })
  })
})

describe('ciclo de vida', () => {
  it('card que entra na coluna durante a conclusão: nada é concluído e a mesma ação pode ser repetida', async () => {
    const epicId = (await createEpic()).epicTaskId!
    for (const child of (await getEpic(epicId)).children) await moveTask(child.task.id, { targetColumn: 'done' }, ACTOR)
    const { columnKey, issue, code } = await getEpic(epicId)
    const column = mocks.models.column!
    const remove = column.deleteOne
    column.deleteOne = async (filter) => {
      column.deleteOne = remove
      await seedTask('APP-70', { columnId: columnKey })
      return remove(filter)
    }
    mocks.audit.mockClear()
    await expect(concludeEpic(epicId, { removeColumn: true }, ACTOR)).rejects.toMatchObject({ code: 'COLUMN_NOT_EMPTY' })
    await settle()
    expect(await getEpic(epicId)).toMatchObject({ status: 'active', columnKey })
    expect(byCode(code).columnId).toBe(columnKey)
    expect(column.docs.some((item) => item.key === columnKey)).toBe(true)
    expect(mocks.github.issues.get(`${REPO}#${issue!.number}`)!.state).toBe('OPEN')
    expect(mocks.audit.mock.calls.some(([entry]) => entry.depois?.situacao === 'concluído')).toBe(false)

    expect(await concludeEpic(epicId, { removeColumn: true, moveRemainingTo: 'backlog' }, ACTOR)).toMatchObject({ status: 'concluded', columnKey: null })
    await settle()
    expect(byCode('APP-70').columnId).toBe('backlog')
    expect(mocks.github.issues.get(`${REPO}#${issue!.number}`)!.state).toBe('CLOSED')
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ depois: expect.objectContaining({ situacao: 'concluído', colunaRemovida: true }) }))
  })

  it('tarefa pendente vinculada durante a conclusão: o épico segue ativo, na coluna dele', async () => {
    const epicId = (await createEpic()).epicTaskId!
    for (const child of (await getEpic(epicId)).children) await moveTask(child.task.id, { targetColumn: 'done' }, ACTOR)
    const column = mocks.models.column!
    const remove = column.deleteOne
    column.deleteOne = async (filter) => {
      column.deleteOne = remove
      const removed = await remove(filter)
      await linkChildren(epicId, [await seedTask('APP-71')], ACTOR)
      return removed
    }
    await expect(concludeEpic(epicId, { removeColumn: true }, ACTOR)).rejects.toMatchObject({ code: 'EPIC_NOT_COMPLETE' })
    await settle()
    const epic = await getEpic(epicId)
    expect(epic).toMatchObject({ status: 'active', progress: { total: 3, concluded: 2 } })
    expect(column.docs.some((item) => item.key === epic.columnKey)).toBe(true)
    expect(byCode(epic.code).columnId).toBe(epic.columnKey)
    expect(mocks.github.issues.get(`${REPO}#${epic.issue!.number}`)!.state).toBe('OPEN')

    await moveTask(idOf('APP-71'), { targetColumn: 'done' }, ACTOR)
    expect(await concludeEpic(epicId, { removeColumn: true }, ACTOR)).toMatchObject({ status: 'concluded' })
    await expect(linkChildren(epicId, [await seedTask('APP-72')], ACTOR)).rejects.toMatchObject({ code: 'EPIC_NOT_ACTIVE' })
  })

  it('só conclui com todas as filhas concluídas; a coluna sai e as filhas mantêm o vínculo', async () => {
    const epicId = (await createEpic()).epicTaskId!
    await expect(concludeEpic(epicId, { removeColumn: true }, ACTOR)).rejects.toMatchObject({ code: 'EPIC_NOT_COMPLETE' })
    for (const child of (await getEpic(epicId)).children) await moveTask(child.task.id, { targetColumn: 'done' }, ACTOR)
    const { columnKey } = await getEpic(epicId)
    const done = await concludeEpic(epicId, { removeColumn: true }, ACTOR)
    await settle()
    expect(done).toMatchObject({ status: 'concluded', columnKey: null, progress: { total: 2, concluded: 2, complete: true } })
    expect(mocks.models.column!.docs.some((column) => column.key === columnKey)).toBe(false)
    expect(tasks().every((doc) => doc.columnId === 'done')).toBe(true)
    expect(mocks.github.issues.get(`${REPO}#${done.issue!.number}`)!.state).toBe('CLOSED')

    const reopened = await reopenEpic(epicId, ACTOR)
    await settle()
    expect(reopened.status).toBe('active')
    expect(byCode(reopened.code).columnId).toBe(reopened.columnKey)
    expect(mocks.github.issues.get(`${REPO}#${done.issue!.number}`)!.state).toBe('OPEN')
  })

  it('retomar abre um ciclo novo com a execução desligada, preserva o anterior e não inicia a filha nova', async () => {
    const epicId = (await createEpic({ execution: { mode: 'automatic', maxParallel: 2, flow: 'auto_pr' } })).epicTaskId!
    const doc = () => model(Epic).docs.find((item) => item.taskId === epicId)! as { execution: Record<string, unknown>; cycles: unknown[] }
    // Criar com o modo Automático não inicia nada.
    expect(doc().execution).toMatchObject({ mode: 'automatic', maxParallel: 2, flow: 'auto_pr', state: 'idle' })
    doc().execution = { ...doc().execution, state: 'running', runId: 'execucao-1' }
    const children = (await getEpic(epicId)).children.map((child) => child.task.id)
    // Só uma tem merge comprovado: a outra foi concluída à mão e não entra no registro do ciclo.
    const delivered = [children[0]!]
    await recordWorkbenchMerge(children[0]!, { url: `https://github.com/${REPO}/pull/900`, number: 900, mergedAt: new Date(), mergeCommitSha: 'sha900', baseRef: 'main' })
    for (const id of children) await moveTask(id, { targetColumn: 'done' }, ACTOR)
    await concludeEpic(epicId, { removeColumn: true }, ACTOR)
    expect(doc().execution).toMatchObject({ mode: 'automatic', state: 'idle', runId: null, reason: 'Épico concluído' })
    expect(doc().cycles).toMatchObject([{ number: 1, endedAt: expect.any(Date), deliveredTaskIds: delivered }])

    const reopened = await reopenEpic(epicId, ACTOR, 'segunda fase')
    const added = await seedTask('APP-80')
    await linkChildren(epicId, [added], ACTOR)
    await settle()
    expect(reopened.columnKey).toBeTruthy()
    expect(doc().execution).toMatchObject({ mode: 'automatic', maxParallel: 2, state: 'idle', runId: null, reason: null })
    expect(doc().cycles).toMatchObject([{ number: 1, deliveredTaskIds: delivered }, { number: 2, reason: 'segunda fase', by: ACTOR, endedAt: null, deliveredTaskIds: [] }])
    expect(byCode('APP-80').columnId).not.toBe('todo')
    expect(mocks.models.workbench!.docs).toHaveLength(0)
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ depois: expect.objectContaining({ situacao: 'ativo', ciclo: 2, motivo: 'segunda fase' }) }))
  })

  it('acompanhamento: concluir mantém ou desativa, arquivar desativa e cancela a análise automática, retomar não reativa (OPE-279)', async () => {
    resetPrognostic()
    const epicId = (await createEpic()).epicTaskId!
    const monitor = () => monitorDb.monitors.docs[0]!
    monitorDb.monitors.docs.push({ _id: epicId, state: 'active', revision: 1, wait: null, checkedAt: new Date(), nextAt: new Date(), attempt: { key: 'a' }, publication: null })
    expect(await getEpic(epicId)).toMatchObject({ development: 'planned', monitoring: 'monitoring' })
    for (const child of (await getEpic(epicId)).children) await moveTask(child.task.id, { targetColumn: 'done' }, ACTOR)
    expect(await concludeEpic(epicId, { removeColumn: true }, ACTOR)).toMatchObject({ development: 'delivered', monitoring: 'monitoring' })
    await reopenEpic(epicId, ACTOR)
    expect(await concludeEpic(epicId, { removeColumn: true, keepMonitoring: false }, ACTOR)).toMatchObject({ status: 'concluded', monitoring: 'disabled' })
    expect(monitor()).toMatchObject({ state: 'disabled', nextAt: null, attempt: null, revision: 2 })
    expect(await reopenEpic(epicId, ACTOR)).toMatchObject({ development: 'evolving', monitoring: 'disabled' })

    Object.assign(monitor(), { state: 'active' })
    const run = { _id: objectId(71), activationId: 'r', epicId, activeEpicId: epicId, status: 'collecting', stage: 'collecting', trigger: { kind: 'schedule' }, createdAt: new Date(), startedAt: new Date(), stages: [], proposals: [] }
    prognosticDb.runs.docs.push(run)
    expect(await getEpic(epicId)).toMatchObject({ monitoring: 'analyzing' })
    expect(await archiveEpic(epicId, { removeColumn: false }, ACTOR)).toMatchObject({ development: 'archived', monitoring: 'disabled' })
    expect(prognosticDb.runs.docs[0]).toMatchObject({ status: 'cancelled' })
    resetPrognostic()
  })

  it('arquivar removendo a coluna exige destino para as tarefas que restam', async () => {
    const epicId = (await createEpic()).epicTaskId!
    await expect(archiveEpic(epicId, { removeColumn: true }, ACTOR)).rejects.toMatchObject({ code: 'EPIC_COLUMN_DESTINATION' })
    expect((await getEpic(epicId)).status).toBe('active')
    const archived = await archiveEpic(epicId, { removeColumn: true, moveRemainingTo: 'backlog' }, ACTOR)
    await settle()
    expect(archived).toMatchObject({ status: 'archived', columnKey: null })
    expect(archived.children.every((child) => child.task.columnId === 'backlog')).toBe(true)
  })

  it('a tarefa principal não muda de coluna nem é excluída com filhas', async () => {
    const epicId = (await createEpic()).epicTaskId!
    await expect(moveTask(epicId, { targetColumn: 'todo' }, ACTOR)).rejects.toMatchObject({ code: 'EPIC_ROOT_COLUMN' })
    await expect(deleteTask(epicId, ACTOR)).rejects.toMatchObject({ code: 'EPIC_HAS_CHILDREN' })
  })

  it('a lista traz o progresso de cada épico e os bloqueios das filhas', async () => {
    const epicId = (await createEpic()).epicTaskId!
    const list = await listEpics()
    expect(list.epics).toMatchObject([{ id: epicId, progress: { total: 2 } }])
    expect(Object.keys(list.blocks)).toEqual([String(tasks().find((doc) => doc.title === 'Segunda')!._id)])
  })
})

describe('conversão', () => {
  /** Índice no formato do DND-123: apelidos na dependência, duas filhas concluídas. */
  const INDEX = [
    '**Épico de acompanhamento · 3 entregas · coluna Preparação.** Manter fora da fila de desenvolvimento. Evolução de [APP-90](https://github.com/o/app/issues/90).',
    '',
    '| Etapa | Opex | Entrega no GitHub | Depende de |',
    '|---|---|---|---|',
    '| P01 | [APP-11](https://opex.dev/tarefas/app-11) | [Central](https://github.com/o/app/issues/11) | VTT e diário |',
    '| P02 | [APP-12](https://opex.dev/tarefas/app-12) | [Menções](https://github.com/o/app/issues/12) | P01 |',
    '| P03 | [APP-13](https://opex.dev/tarefas/app-13) | [Linha do tempo](https://github.com/o/app/issues/13) | P01, P02 |',
  ].join('\n')

  const seedIndex = async () => {
    const root = await seedTask('APP-10', { title: '[Épico Preparação] Preparação de campanhas', description: INDEX })
    await seedTask('APP-90', { title: 'Campanhas VTT', columnId: 'doing' })
    await seedTask('APP-11', { columnId: 'done' }, { state: 'CLOSED' })
    await seedTask('APP-12', { columnId: 'doing' })
    await seedTask('APP-13')
    mocks.github.addPr(REPO, { number: 50, closes: [11] })
    return root
  }

  const convert = async (taskId: string, fields: Record<string, unknown> = {}) => {
    const preview = await previewConversion(taskId)
    const { color, icon, columnName, column, concluded } = preview.suggestion
    const input = convertEpicSchema.parse({ key: 'op-convert-1', taskId, color, icon, columnName, column, concluded, ...conversionPlan(preview), ...fields })
    const operation = await startOperation({ kind: 'convert', input }, ACTOR, { wait: true })
    await settle()
    return operation
  }

  it('a prévia lê filhas e apelidos do índice, sem mudar nada', async () => {
    const root = await seedIndex()
    const before = structuredClone(tasks())
    const preview = await previewConversion(root)
    const candidate = (code: string) => preview.candidates.find((item) => item.task?.code === code)!
    expect(preview.problems).toEqual([])
    expect(['APP-11', 'APP-12', 'APP-13'].map((code) => [candidate(code).alias, candidate(code).selected])).toEqual([['P01', true], ['P02', true], ['P03', true]])
    expect(candidate('APP-13').dependencies.map((item) => [item.label, item.sources])).toEqual([['APP-11', ['index']], ['APP-12', ['index']]])
    expect(candidate('APP-11').unresolved).toEqual(['VTT e diário'])
    // Só citada no texto: aparece, sem entrar sozinha.
    expect(candidate('APP-90')).toMatchObject({ selected: false, origins: ['mention'] })
    expect(preview.blockers[`task:${idOf('APP-11')}`]).toEqual({ satisfied: true, message: null })
    expect(preview.blockers[`task:${idOf('APP-12')}`]!.satisfied).toBe(false)
    expect(tasks()).toEqual(before)
    expect(mocks.github.writes()).toHaveLength(0)
  })

  it('converte mantendo a coluna de cada filha e grava filiação e bloqueios no GitHub', async () => {
    const root = await seedIndex()
    expect(await convert(root)).toMatchObject({ status: 'done' })
    expect(byCode('APP-10').kind).toBe('epic')
    expect(['APP-11', 'APP-12', 'APP-13'].map((code) => [byCode(code).epicId, byCode(code).columnId])).toEqual([[root, 'done'], [root, 'doing'], [root, 'backlog']])
    expect(byCode('APP-90').epicId).toBeNull()
    expect([11, 12, 13].map((number) => mocks.github.parentOf(`${REPO}#${number}`))).toEqual(Array(3).fill(`${REPO}#10`))
    expect(mocks.github.blockersOf(`${REPO}#13`).sort()).toEqual(['o/app#11', 'o/app#12'])
    expect(await getEpic(root)).toMatchObject({ progress: { total: 3, concluded: 1 }, sync: expect.stringMatching(/synced|stale/) })
    expect((await convert(root).catch((error: Error) => error)) as unknown).toBeTruthy()
    expect(tasks()).toHaveLength(5)
  })

  it('mesa aberta na tarefa principal impede; a de uma filha não', async () => {
    const root = await seedIndex()
    await mocks.models.workbench!.create({ taskId: idOf('APP-12'), stage: 'implementing', runState: 'running' })
    expect((await previewConversion(root)).problems).toEqual([])
    await mocks.models.workbench!.create({ taskId: root, stage: 'preview', runState: 'idle' })
    expect((await previewConversion(root)).problems).toHaveLength(1)
    await expect(convert(root)).rejects.toMatchObject({ code: 'EPIC_CONVERSION_BLOCKED' })
    expect(byCode('APP-10').kind).toBe('task')
  })

  it('todas concluídas: o épico nasce concluído, sem coluna', async () => {
    const root = await seedTask('APP-10', { title: 'Épico · Antigo', columnId: 'done', description: INDEX }, { state: 'CLOSED' })
    for (const code of ['APP-11', 'APP-12', 'APP-13']) await seedTask(code, { columnId: 'done' }, { state: 'CLOSED' })
    const columns = mocks.models.column!.docs.length
    expect(await convert(root)).toMatchObject({ status: 'done' })
    expect(await getEpic(root)).toMatchObject({ status: 'concluded', columnKey: null, progress: { total: 3, concluded: 3 } })
    expect(mocks.models.column!.docs).toHaveLength(columns)
  })

  it('não aceita coluna de fila nem concluir com tarefa aberta', async () => {
    const root = await seedIndex()
    await expect(convert(root, { column: { mode: 'existing', key: 'todo' } })).rejects.toMatchObject({ code: 'EPIC_ROOT_COLUMN' })
    await expect(convert(root, { concluded: true, column: { mode: 'none' } })).rejects.toMatchObject({ code: 'EPIC_NOT_COMPLETE' })
  })

  it('sub-issue sem tarefa entra como issue e é importada na conversão', async () => {
    const root = await seedTask('APP-10', { title: 'Épico · Novo' })
    mocks.github.addIssue(REPO, 30, { title: 'Só no GitHub' })
    mocks.github.setParent(`${REPO}#30`, `${REPO}#10`)
    const preview = await previewConversion(root)
    expect(preview.candidates).toMatchObject([{ task: null, issue: { number: 30 }, selected: true, origins: ['sub_issue'] }])
    expect(await convert(root)).toMatchObject({ status: 'done' })
    const [child] = (await getEpic(root)).children
    expect(child).toMatchObject({ task: { title: 'Só no GitHub' }, issue: { number: 30 } })
  })

  it('GitHub fora do ar: a prévia avisa e continua com o que há no Opex', async () => {
    const root = await seedIndex()
    mocks.github.fail('GitHub indisponível')
    const preview = await previewConversion(root)
    expect(preview.warnings.join(' ')).toContain('O GitHub não respondeu')
    expect(preview.candidates.filter((item) => item.selected)).toHaveLength(3)
  })
})

describe('sincronização e reconciliação', () => {
  const setup = async () => {
    const epicId = (await createEpic()).epicTaskId!
    const { children, issue } = await getEpic(epicId)
    return { epicId, rootIssue: `${REPO}#${issue!.number}`, second: children[0]!, first: children[1]! }
  }
  const ref = (child: { issue: { number: number } | null }) => `${REPO}#${child.issue!.number}`

  it('relação apagada no GitHub vira divergência, sem recriar; cada lado decide', async () => {
    const { epicId, rootIssue, second } = await setup()
    mocks.github.setParent(ref(second), null)
    const writes = mocks.github.writes().length
    const detail = await syncEpic(epicId)
    expect(detail).toMatchObject({ sync: 'divergent', divergences: [{ kind: 'sub_issue', divergence: 'missing_on_github' }] })
    await runEpicsSync()
    expect(mocks.github.writes()).toHaveLength(writes)

    expect((await reconcileEpic(epicId, { key: detail.divergences[0]!.key, side: 'opex' }, ACTOR)).divergences).toEqual([])
    expect(mocks.github.parentOf(ref(second))).toBe(rootIssue)

    mocks.github.setParent(ref(second), null)
    const again = await syncEpic(epicId)
    const kept = await reconcileEpic(epicId, { key: again.divergences[0]!.key, side: 'github' }, ACTOR)
    await settle()
    expect(kept.children.map((child) => child.task.id)).not.toContain(second.task.id)
  })

  it('sub-issue criada direto no GitHub vira divergência e pode ser trazida', async () => {
    const { epicId, rootIssue } = await setup()
    mocks.github.addIssue(REPO, 70, { title: 'Feita no GitHub' })
    mocks.github.setParent(`${REPO}#70`, rootIssue)
    const { divergences, children } = await syncEpic(epicId)
    expect(divergences).toMatchObject([{ kind: 'sub_issue', divergence: 'extra_on_github', label: `${REPO}#70` }])
    expect(children).toHaveLength(2)
    const after = await reconcileEpic(epicId, { key: divergences[0]!.key, side: 'github' }, ACTOR)
    await settle()
    expect(after.children.map((child) => child.task.title)).toContain('Feita no GitHub')
    expect((await syncEpic(epicId)).divergences).toEqual([])
  })

  it('bloqueio a mais no GitHub: aplicar o Opex remove só aquele', async () => {
    const { epicId, first, second } = await setup()
    mocks.github.addIssue(REPO, 71, { title: 'Outra' })
    mocks.github.block(ref(second), `${REPO}#71`)
    const { divergences } = await syncEpic(epicId)
    expect(divergences).toMatchObject([{ kind: 'blocked_by', divergence: 'extra_on_github' }])
    expect((await reconcileEpic(epicId, { key: divergences[0]!.key, side: 'opex' }, ACTOR)).divergences).toEqual([])
    expect(mocks.github.blockersOf(ref(second))).toEqual([ref(first)])
  })

  it('issue da tarefa principal fechada no GitHub não conclui o épico', async () => {
    const { epicId, rootIssue } = await setup()
    mocks.models.link!.docs.find((doc) => doc.taskId === epicId)!.issueState = 'closed'
    mocks.github.issues.get(rootIssue)!.state = 'CLOSED'
    expect(await getEpic(epicId)).toMatchObject({ status: 'active', divergences: [{ key: 'root_state', divergence: 'closed_on_github' }] })
    await expect(reconcileEpic(epicId, { key: 'root_state', side: 'github' }, ACTOR)).rejects.toMatchObject({ code: 'EPIC_NOT_COMPLETE' })
    expect((await reconcileEpic(epicId, { key: 'root_state', side: 'opex' }, ACTOR)).divergences).toEqual([])
    expect(mocks.github.issues.get(rootIssue)!.state).toBe('OPEN')
  })

  it('a rotina reenvia a falha e comprova a entrega que faltava', async () => {
    const { epicId, first, second } = await setup()
    const extra = await seedTask('APP-60')
    mocks.github.failWhen((path) => path.includes('sub_issues'))
    await linkChildren(epicId, [extra], ACTOR)
    await settle()
    expect((await getEpic(epicId)).sync).toBe('error')
    mocks.github.failWhen(null)
    for (const doc of model(TaskRelationSync).docs) if (doc.status === 'error') doc.nextAttemptAt = new Date(0)
    mocks.github.addPr(REPO, { number: 80, closes: [first.issue!.number] })
    for (const doc of model(TaskDelivery).docs) doc.checkedAt = new Date(0)
    await runEpicsSync()
    await settle()
    const detail = await getEpic(epicId)
    expect(detail.sync).toBe('synced')
    expect(detail.children.find((child) => child.task.id === second.task.id)!.blocked).toBe(false)
    expect(mocks.queue).toHaveBeenCalledWith([second.task.id])
  })

  it('issue sem acesso: só o épico dela fica sem conferência nova, com o motivo', async () => {
    const { epicId, second } = await setup()
    const otherId = (await createEpic({ key: 'op-create-2', title: 'Outro', columnName: 'Outro' })).epicTaskId!
    const doc = (id: string) => model(Epic).docs.find((item) => item.taskId === id)!
    await runEpicsSync()
    const old = new Date('2026-12-01T10:00:00Z')
    for (const id of [epicId, otherId]) doc(id).checkedAt = old
    mocks.github.hide(ref(second))
    expect(await runEpicsSync()).toContain('leitura incompleta')
    expect(doc(epicId)).toMatchObject({ checkedAt: old, checkError: expect.stringContaining(ref(second)) })
    expect(doc(otherId).checkError).toBeNull()
    expect(new Date(doc(otherId).checkedAt as Date).getTime()).toBeGreaterThan(old.getTime())
    expect((await getEpic(epicId)).divergences).toEqual([])

    mocks.github.hide(ref(second), false)
    expect((await syncEpic(epicId)).checkError).toBeNull()
  })

  it('lista de bloqueios não lida não vira relação apagada', async () => {
    const { epicId, second } = await setup()
    mocks.github.breakList(ref(second), 'blockedBy')
    const detail = await syncEpic(epicId)
    expect(detail.divergences).toEqual([])
    expect(detail.checkError).toContain(ref(second))
    mocks.github.breakList(ref(second), null)
    expect((await syncEpic(epicId))).toMatchObject({ checkError: null, sync: 'synced' })
  })

  it('GitHub fora do ar não apaga nem inventa divergência', async () => {
    const { epicId } = await setup()
    await applyTaskLinks((await getEpic(epicId)).children[1]!.task.id, { blockers: [] }, ACTOR)
    await settle()
    mocks.github.fail('GitHub indisponível')
    const detail = await syncEpic(epicId)
    expect(detail.divergences).toEqual([])
    expect(detail.checkError).toContain('GitHub indisponível')
    expect(detail.children).toHaveLength(2)
  })
})

describe('edição estrutural do grafo', () => {
  const setup = async () => {
    const epicId = await seedTask('OPE-1', { kind: 'epic' })
    await model(Epic).create({ taskId: epicId, color: '#8000FF', icon: 'target', columnKey: 'todo', columnName: 'Campanhas', status: 'active', concludedAt: null, archivedAt: null, checkedAt: null, checkError: null })
    const [a, b, c] = [await seedTask('OPE-2', { epicId }), await seedTask('OPE-3', { epicId, epicOrder: 1 }), await seedTask('OPE-4', { epicId, epicOrder: 2 })]
    await model(TaskDependency).create({ taskId: b, blockerKey: `task:${a}`, blockerTaskId: a, blockerIssue: null, blockerLabel: 'OPE-2', exception: { reason: 'Combinado', by: ACTOR, at: new Date() } })
    mocks.github.block(`${REPO}#3`, `${REPO}#2`)
    return { epicId, a: a!, b: b!, c: c! }
  }
  /** Dependência como a pessoa a vê no grafo. */
  const seen = (taskId: string, blocker: string) => {
    const doc = model(TaskDependency).docs.find((item) => item.taskId === taskId && item.blockerKey === `task:${blocker}`)!
    return { blocker: `task:${blocker}`, version: linkVersion(String(doc._id), (doc.exception as { at: Date } | null)?.at ?? null) }
  }
  /** O processo cai logo antes de tirar uma dependência. */
  const failRemoval = () => {
    const update = model(TaskDependency).updateOne
    let failed = false
    return vi.spyOn(model(TaskDependency), 'updateOne').mockImplementation(async (...args) => {
      if (!failed && (args[1] as { $set?: { parked?: string | null } }).$set?.parked) {
        failed = true
        throw new Error('queda')
      }
      return update(...args)
    })
  }
  const parked = () => model(TaskDependency).docs.filter((doc) => doc.parked)
  const blockersOf = (taskId: string) => model(TaskDependency).docs.filter((doc) => doc.taskId === taskId).map((doc) => String(doc.blockerKey)).sort()
  const revisionOf = async (epicId: string) => (await getEpicGraph(epicId)).structureRevision
  const save = async (epicId: string, fields: Record<string, unknown>, revision?: string) => {
    const input = saveStructureSchema.parse({ key: 'op-grafo-1', revision: revision ?? (await revisionOf(epicId)), children: [], dependencies: [], changes: [], ...fields })
    const result = await startOperation({ kind: 'structure', epicId, input }, ACTOR, { wait: true })
    await settle()
    return result
  }

  it('grava várias dependências de uma vez e preserva a exceção do que não mudou', async () => {
    const { epicId, a, b, c } = await setup()
    const result = await save(epicId, { changes: [{ taskId: c, added: [`task:${b}`], removed: [] }, { taskId: b, added: [], removed: [] }] })
    expect(result.status).toBe('done')
    expect(blockersOf(c)).toEqual([`task:${b}`])
    expect(blockersOf(b)).toEqual([`task:${a}`])
    expect(model(TaskDependency).docs.find((doc) => doc.taskId === b)?.exception).toMatchObject({ reason: 'Combinado' })
  })

  it('inverter uma ligação é conferido pelo resultado final, não passo a passo', async () => {
    const { epicId, a, b } = await setup()
    await save(epicId, { changes: [{ taskId: a, added: [`task:${b}`], removed: [] }, { taskId: b, added: [], removed: [seen(b, a)] }] })
    expect(blockersOf(a)).toEqual([`task:${b}`])
    expect(blockersOf(b)).toEqual([])
  })

  it('cria a tarefa já bloqueada e usa o id dela como pré-requisito de outra', async () => {
    const { epicId, b, c } = await setup()
    const result = await save(epicId, { children: [{ kind: 'new', key: 'n1', title: 'Nova entrega' }], dependencies: [{ blocked: 'n1', blocker: `task:${b}` }], changes: [{ taskId: c, added: ['item:n1'], removed: [] }] })
    expect(result.status).toBe('done')
    const created = tasks().find((doc) => doc.title === 'Nova entrega')!
    expect(created.epicId).toBe(epicId)
    expect(blockersOf(String(created._id))).toEqual([`task:${b}`])
    expect(blockersOf(c)).toEqual([`task:${String(created._id)}`])
    // As que já existiam não mudam de lugar.
    expect([byCode('OPE-2').epicOrder, byCode('OPE-3').epicOrder, byCode('OPE-4').epicOrder]).toEqual([0, 1, 2])
  })

  it('repetir o envio com a mesma chave não duplica nada', async () => {
    const { epicId, a } = await setup()
    const revision = await revisionOf(epicId)
    const fields = { children: [{ kind: 'new', key: 'n1', title: 'Nova entrega' }], dependencies: [{ blocked: 'n1', blocker: `task:${a}` }] }
    await save(epicId, fields, revision)
    await save(epicId, fields, revision)
    expect(tasks().filter((doc) => doc.title === 'Nova entrega')).toHaveLength(1)
  })

  it('recusa sobre estrutura que mudou, sem gravar', async () => {
    const { epicId, a, b, c } = await setup()
    const revision = await revisionOf(epicId)
    await applyTaskLinks(c, { blockers: [`task:${a}`] }, ACTOR)
    await expect(save(epicId, { changes: [{ taskId: c, added: [`task:${b}`], removed: [] }] }, revision)).rejects.toMatchObject({ code: 'EPIC_STRUCTURE_CHANGED' })
    expect(blockersOf(c)).toEqual([`task:${a}`])
    expect(model(EpicOperation).docs).toHaveLength(0)
  })

  it('recusa ciclo que passa por outro épico', async () => {
    const { epicId, a, c } = await setup()
    const outside = await seedTask('OPE-9')
    await applyTaskLinks(outside, { blockers: [`task:${c}`] }, ACTOR)
    await expect(save(epicId, { changes: [{ taskId: c, added: [`task:${a}`], removed: [] }, { taskId: a, added: [`task:${outside}`], removed: [] }] })).rejects.toThrow(/ciclo/)
    expect(blockersOf(a)).toEqual([])
  })

  it('não edita tarefa de fora do épico', async () => {
    const { epicId, a } = await setup()
    const outside = await seedTask('OPE-9')
    const result = await save(epicId, { changes: [{ taskId: outside, added: [`task:${a}`], removed: [] }] })
    expect(result.items.find((item) => item.key === 'links')?.status).toBe('failed')
    expect(blockersOf(outside)).toEqual([])
  })

  it('retoma depois de a criação falhar no GitHub: a dependência alterada só entra no fim', async () => {
    const { epicId, c } = await setup()
    mocks.github.fail('GitHub fora do ar')
    const first = await save(epicId, { children: [{ kind: 'new', key: 'n1', title: 'Nova entrega' }], changes: [{ taskId: c, added: ['item:n1'], removed: [] }] })
    expect(first.status).toBe('failed')
    mocks.github.fail(null)
    expect(blockersOf(c)).toEqual([])
    const resumed = await resumeOperation('op-grafo-1', { wait: true })
    await settle()
    expect(resumed.status).toBe('done')
    expect(blockersOf(c)).toHaveLength(1)
  })

  const dependency = (taskId: string, blocker: string) => model(TaskDependency).docs.find((doc) => doc.taskId === taskId && doc.blockerKey === `task:${blocker}`)
  const relation = (taskId: string, blocker: string) => model(TaskRelationSync).docs.find((doc) => doc.key === `blocked_by:${taskId}->task:${blocker}`)
  /** Bloqueios da issue da tarefa no GitHub. */
  const onGithub = (taskId: string) => mocks.github.blockersOf(`${REPO}#${mocks.models.link!.docs.find((doc) => doc.taskId === taskId)!.number}`)
  const recreate = async (taskId: string, blocker: string) => {
    await applyTaskLinks(taskId, { blockers: [] }, ACTOR)
    await applyTaskLinks(taskId, { blockers: [`task:${blocker}`] }, ACTOR)
    Object.assign(dependency(taskId, blocker)!, { exception: { reason: 'Nova decisão', by: ACTOR, at: new Date() } })
  }

  it('nova tentativa depois de um conflito não apaga a dependência que outra pessoa recriou', async () => {
    const { epicId, a, b } = await setup()
    // A estrutura muda entre a conferência da raiz e a gravação das ligações.
    const create = model(EpicOperation).updateOne
    let raced = false
    const spy = vi.spyOn(model(EpicOperation), 'updateOne').mockImplementation(async (...args) => {
      const items = (args[1] as { $set?: { items?: { key: string; startedAt: Date | null }[] } }).$set?.items
      if (!raced && items?.some((item) => item.key === 'links' && item.startedAt)) {
        raced = true
        await recreate(b, a)
      }
      return create(...args)
    })
    const first = await save(epicId, { changes: [{ taskId: b, added: [], removed: [seen(b, a)] }] })
    spy.mockRestore()
    expect(raced).toBe(true)
    expect(first.status).toBe('failed')
    const resumed = await resumeOperation('op-grafo-1', { wait: true })
    expect(resumed).toMatchObject({ status: 'failed', error: expect.stringContaining('mudou enquanto você editava') })
    expect(dependency(b, a)).toMatchObject({ exception: { reason: 'Nova decisão' } })
  })

  it('com tarefa nova no pedido a revisão continua valendo para o resto do épico', async () => {
    const { epicId, a, b } = await setup()
    mocks.github.fail('GitHub fora do ar')
    await save(epicId, { children: [{ kind: 'new', key: 'n1', title: 'Nova entrega' }], changes: [{ taskId: b, added: [], removed: [seen(b, a)] }] })
    mocks.github.fail(null)
    // Uma filha que falhou segura as mudanças: nada fica pela metade.
    expect(blockersOf(b)).toEqual([`task:${a}`])
    await recreate(b, a)
    expect((await resumeOperation('op-grafo-1', { wait: true })).status).toBe('failed')
    expect(dependency(b, a)).toMatchObject({ exception: { reason: 'Nova decisão' } })
    expect(tasks().filter((doc) => doc.title === 'Nova entrega')).toHaveLength(0)
  })

  it('queda depois de gravar: a retomada ainda envia ao GitHub e audita, uma única vez', async () => {
    const { epicId, a, b } = await setup()
    mocks.strictAudit.mockClear()
    const fail = vi.spyOn(model(TaskRelationSync), 'updateOne').mockRejectedValueOnce(new Error('queda'))
    const first = await save(epicId, { changes: [{ taskId: b, added: [], removed: [seen(b, a)] }] })
    fail.mockRestore()
    expect(first.status).toBe('failed')
    expect(blockersOf(b)).toEqual([])
    await settle()
    expect(onGithub(b)).toHaveLength(1)
    expect(mocks.strictAudit).not.toHaveBeenCalled()
    expect((await resumeOperation('op-grafo-1', { wait: true })).status).toBe('done')
    await settle()
    expect(onGithub(b)).toEqual([])
    expect(mocks.strictAudit).toHaveBeenCalledTimes(1)
    expect(mocks.strictAudit.mock.calls[0]![0]).toMatchObject({ entidadeId: b, antes: { dependencias: 'OPE-2' }, depois: { dependencias: null } })
  })

  it('queda no meio do lote continua do ponto em que parou', async () => {
    const { epicId, a, b, c } = await setup()
    const fail = failRemoval()
    await save(epicId, { changes: [{ taskId: c, added: [`task:${a}`], removed: [] }, { taskId: b, added: [], removed: [seen(b, a)] }] })
    fail.mockRestore()
    expect([blockersOf(c), blockersOf(b)]).toEqual([[`task:${a}`], [`task:${a}`]])
    expect(onGithub(b)).toHaveLength(1)
    expect((await resumeOperation('op-grafo-1', { wait: true })).status).toBe('done')
    await settle()
    expect([blockersOf(c), blockersOf(b)]).toEqual([[`task:${a}`], []])
    expect([onGithub(c), onGithub(b)].map((list) => list.length)).toEqual([1, 0])
  })

  it('queda antes de remover e troca feita por outra pessoa: a retomada recusa sem atribuir a remoção à operação', async () => {
    const { epicId, a, b, c } = await setup()
    const fail = failRemoval()
    expect((await save(epicId, { changes: [{ taskId: b, added: [], removed: [seen(b, a)] }] })).status).toBe('failed')
    fail.mockRestore()
    await applyTaskLinks(b, { blockers: [`task:${c}`] }, ACTOR)
    await settle()
    mocks.strictAudit.mockClear()
    const resumed = await resumeOperation('op-grafo-1', { wait: true })
    expect(resumed.status).toBe('failed')
    expect(resumed.items.find((item) => item.key === 'links')?.error).toContain('mudou enquanto você editava')
    await settle()
    expect(mocks.strictAudit).not.toHaveBeenCalled()
    expect(blockersOf(b)).toEqual([`task:${c}`])
    expect(onGithub(b)).toHaveLength(1)
    expect(parked()).toEqual([])
  })

  it('o que a operação gravou é auditado mesmo desfeito por outra pessoa, e não volta na retomada', async () => {
    const { epicId, a, b, c } = await setup()
    const fail = failRemoval()
    await save(epicId, { changes: [{ taskId: c, added: [`task:${a}`], removed: [] }, { taskId: b, added: [], removed: [seen(b, a)] }] })
    fail.mockRestore()
    expect(blockersOf(c)).toEqual([`task:${a}`])
    await applyTaskLinks(c, { blockers: [] }, ACTOR)
    mocks.strictAudit.mockClear()
    expect((await resumeOperation('op-grafo-1', { wait: true })).status).toBe('failed')
    expect(mocks.strictAudit.mock.calls.map(([entry]) => [entry.entidadeId, entry.depois])).toEqual([[c, expect.objectContaining({ dependencias: 'OPE-2' })]])
    expect([blockersOf(c), blockersOf(b)]).toEqual([[], [`task:${a}`]])
    expect(parked()).toEqual([])
  })

  it.each([
    ['antes de apagar as dependências', () => vi.spyOn(model(TaskDependency), 'deleteMany')],
    ['antes de soltar as tarefas vinculadas', () => vi.spyOn(mocks.models.task!, 'updateMany')],
  ])('conflito com queda %s: a retomada só termina a limpeza', async (_, spyCleanup) => {
    const { epicId, a, b, c } = await setup()
    const x = await seedTask('OPE-9')
    await applyTaskLinks(c, { blockers: [`task:${b}`] }, ACTOR)
    const update = model(TaskDependency).updateOne
    let removals = 0
    // A primeira remoção entra; o processo cai na segunda.
    const crash = vi.spyOn(model(TaskDependency), 'updateOne').mockImplementation(async (...args) => {
      if ((args[1] as { $set?: { parked?: string | null } }).$set?.parked && ++removals === 2) throw new Error('queda')
      return update(...args)
    })
    await save(epicId, { children: [{ kind: 'task', key: 'x', taskId: x, fromEpicId: null }], changes: [{ taskId: b, added: [], removed: [seen(b, a)] }, { taskId: c, added: [], removed: [seen(c, b)] }] })
    crash.mockRestore()
    expect([parked().length, byCode('OPE-9').structurePlans?.length]).toEqual([1, 1])
    await recreate(c, b)

    const cleanup = spyCleanup().mockRejectedValueOnce(new Error('queda na limpeza'))
    expect((await resumeOperation('op-grafo-1', { wait: true })).status).toBe('failed')
    cleanup.mockRestore()
    expect(byCode('OPE-9').structurePlans).toHaveLength(1)
    expect(model(EpicOperation).docs.find((doc) => doc.key === 'op-grafo-1')?.structure).toMatchObject({ stage: 'conflict' })
    await settle()

    mocks.strictAudit.mockClear()
    const github = vi.spyOn(model(TaskRelationSync), 'updateOne')
    const resumed = await resumeOperation('op-grafo-1', { wait: true })
    expect(resumed.items.find((item) => item.key === 'links')?.error).toContain('mudou enquanto você editava')
    expect([parked(), byCode('OPE-9').structurePlans]).toEqual([[], []])
    expect(model(EpicOperation).docs.find((doc) => doc.key === 'op-grafo-1')?.structure).toBeNull()
    // Nada do lote é entregue de novo nem retomado.
    expect(mocks.strictAudit).not.toHaveBeenCalled()
    expect(github).not.toHaveBeenCalled()
    github.mockRestore()
    expect([byCode('OPE-9').epicId, blockersOf(b), blockersOf(c)]).toEqual([epicId, [], [`task:${b}`]])
  })

  it('conflito por épico de origem arquivado: a limpeza retomada devolve o motivo original', async () => {
    const { epicId } = await setup()
    const from = await seedTask('OPE-20', { kind: 'epic' })
    await model(Epic).create({ taskId: from, color: '#8000FF', icon: 'target', columnKey: 'todo', columnName: 'Beta', status: 'active', concludedAt: null, archivedAt: null })
    const x = await seedTask('OPE-9', { epicId: from })
    const task = mocks.models.task!
    const update = task.updateOne
    const crash = vi.spyOn(task, 'updateOne').mockImplementation(async (...args) => {
      if ((args[1] as { $addToSet?: unknown }).$addToSet) throw new Error('queda')
      return update(...args)
    })
    await save(epicId, { transfer: true, children: [{ kind: 'task', key: 'x', taskId: x, fromEpicId: from }] })
    expect(crash.mock.calls.some(([, change]) => (change as { $addToSet?: unknown }).$addToSet)).toBe(true)
    crash.mockRestore()
    await model(Epic).updateOne({ taskId: from }, { $set: { status: 'archived' } })

    const cleanup = vi.spyOn(model(TaskDependency), 'deleteMany').mockRejectedValueOnce(new Error('queda na limpeza'))
    await resumeOperation('op-grafo-1', { wait: true })
    cleanup.mockRestore()
    const stored = () => model(EpicOperation).docs.find((doc) => doc.key === 'op-grafo-1')?.structure
    expect(stored()).toMatchObject({ stage: 'conflict', refusal: { status: 409, code: 'EPIC_NOT_ACTIVE' } })

    const resumed = await resumeOperation('op-grafo-1', { wait: true })
    expect(resumed.items.find((item) => item.key === 'links')?.error).toBe('O épico OPE-20 está arquivado: reabra-o para mudar as tarefas dele')
    expect(stored()).toBeNull()
    expect(byCode('OPE-9').epicId).toBe(from)
  })

  it('vínculo feito por outra pessoa depois da queda não é atribuído à operação', async () => {
    const { epicId } = await setup()
    const x = await seedTask('OPE-9')
    const task = mocks.models.task!
    const update = task.updateOne
    let failed = false
    const fail = vi.spyOn(task, 'updateOne').mockImplementation(async (...args) => {
      if (!failed && (args[1] as { $addToSet?: unknown }).$addToSet) {
        failed = true
        throw new Error('queda')
      }
      return update(...args)
    })
    await save(epicId, { children: [{ kind: 'task', key: 'x', taskId: x, fromEpicId: null }] })
    fail.mockRestore()
    expect(failed).toBe(true)
    await linkChildren(epicId, [x], ACTOR)
    mocks.strictAudit.mockClear()
    expect((await resumeOperation('op-grafo-1', { wait: true })).status).toBe('failed')
    expect(mocks.strictAudit).not.toHaveBeenCalled()
    expect(byCode('OPE-9').epicId).toBe(epicId)
  })

  it('dependência recriada na tarefa que entra no épico: nem a transferência nem a remoção acontecem', async () => {
    const { epicId, a } = await setup()
    const from = await seedTask('OPE-20', { kind: 'epic' })
    await model(Epic).create({ taskId: from, color: '#8000FF', icon: 'target', columnKey: 'todo', columnName: 'Beta', status: 'active', concludedAt: null, archivedAt: null })
    const x = await seedTask('OPE-9', { epicId: from })
    await applyTaskLinks(x, { blockers: [`task:${a}`] }, ACTOR)
    // O grafo mostra a mesma versão que o servidor confere.
    expect((await getEpicGraph(epicId)).edges.find((edge) => edge.target === `task:${x}`)?.version).toBe(seen(x, a).version)
    const request = () => ({ transfer: true, children: [{ kind: 'task', key: 'x', taskId: x, fromEpicId: from }], changes: [{ taskId: x, added: [], removed: [seen(x, a)] }] })
    const [stale, revision] = [request(), await revisionOf(epicId)]
    await recreate(x, a)
    // A revisão cobre só as filhas e não percebe a troca.
    expect(await revisionOf(epicId)).toBe(revision)
    await expect(save(epicId, stale, revision)).rejects.toMatchObject({ code: 'EPIC_STRUCTURE_CHANGED' })

    // O mesmo quando a troca acontece entre a conferência e a gravação, já com a operação em andamento.
    const create = model(EpicOperation).updateOne
    let raced = false
    const spy = vi.spyOn(model(EpicOperation), 'updateOne').mockImplementation(async (...args) => {
      const items = (args[1] as { $set?: { items?: { key: string; startedAt: Date | null }[] } }).$set?.items
      if (!raced && items?.some((item) => item.key === 'links' && item.startedAt)) {
        raced = true
        await recreate(x, a)
      }
      return create(...args)
    })
    expect((await save(epicId, request())).status).toBe('failed')
    spy.mockRestore()
    expect(raced).toBe(true)
    expect(byCode('OPE-9').epicId).toBe(from)
    expect(dependency(x, a)).toMatchObject({ exception: { reason: 'Nova decisão' } })
    expect((await save(epicId, { ...request(), key: 'op-grafo-2' })).status).toBe('done')
    expect([byCode('OPE-9').epicId, blockersOf(x), parked()]).toEqual([epicId, [], []])
    expect(byCode('OPE-9').structurePlans).toEqual([])
  })

  it('auditoria de exceção pendente que falha impede o lote inteiro', async () => {
    const { epicId, a, b } = await setup()
    Object.assign(dependency(b, a)!, { exceptionAudit: { id: 'f'.repeat(24), userId: ACTOR, taskId: b, at: new Date(), antes: {}, depois: {} } })
    mocks.strictAudit.mockRejectedValueOnce(new Error('auditoria fora'))
    const result = await save(epicId, { changes: [{ taskId: a, added: [`task:${b}`], removed: [] }, { taskId: b, added: [], removed: [seen(b, a)] }] })
    expect(result.status).toBe('failed')
    expect(blockersOf(a)).toEqual([])
    expect(blockersOf(b)).toEqual([`task:${a}`])
    expect(mocks.strictAudit).toHaveBeenCalledTimes(1)
  })

  it('vincular a tarefa e inverter a ligação com ela vale pelo resultado final', async () => {
    const { epicId, a } = await setup()
    const x = await seedTask('OPE-9')
    await applyTaskLinks(a, { blockers: [`task:${x}`] }, ACTOR)
    const result = await save(epicId, {
      children: [{ kind: 'task', key: 'x', taskId: x, fromEpicId: null }],
      dependencies: [{ blocked: 'x', blocker: `task:${a}` }],
      changes: [{ taskId: a, added: [], removed: [seen(a, x)] }],
    })
    expect(result.items.map((item) => item.status)).toEqual(['done', 'done', 'done'])
    expect(byCode('OPE-9').epicId).toBe(epicId)
    expect(blockersOf(a)).toEqual([])
    expect(blockersOf(x)).toEqual([`task:${a}`])
    expect(relation(x, a)).toMatchObject({ desired: 'present' })
  })

  it('tarefa nova que espera uma que entra no mesmo rascunho também vale pelo resultado final', async () => {
    const { epicId } = await setup()
    const [x, z] = [await seedTask('OPE-9'), await seedTask('OPE-10')]
    await applyTaskLinks(z, { blockers: [`task:${epicId}`] }, ACTOR)
    await applyTaskLinks(x, { blockers: [`task:${z}`] }, ACTOR)
    const result = await save(epicId, {
      children: [{ kind: 'task', key: 'x', taskId: x, fromEpicId: null }, { kind: 'new', key: 'n1', title: 'Nova entrega' }],
      dependencies: [{ blocked: 'n1', blocker: 'item:x' }],
      changes: [{ taskId: x, added: [], removed: [seen(x, z)] }],
    })
    expect(result.items.map((item) => [item.status, item.error])).toEqual(result.items.map(() => ['done', null]))
    expect(blockersOf(idOf(String(tasks().find((doc) => doc.title === 'Nova entrega')!.code)))).toEqual([`task:${x}`])
  })

  it('a tarefa nova que depende da remoção só nasce depois dela, já bloqueada, mesmo com queda no meio', async () => {
    const { epicId, c } = await setup()
    const [x, z] = [await seedTask('OPE-9'), await seedTask('OPE-10')]
    await applyTaskLinks(z, { blockers: [`task:${epicId}`] }, ACTOR)
    await applyTaskLinks(x, { blockers: [`task:${z}`] }, ACTOR)
    const request = {
      children: [{ kind: 'task', key: 'x', taskId: x, fromEpicId: null }, { kind: 'new', key: 'n1', title: 'Nova entrega' }],
      dependencies: [{ blocked: 'n1', blocker: 'item:x' }],
      changes: [{ taskId: x, added: [], removed: [seen(x, z)] }],
    }
    await expect(save(epicId, { ...request, changes: [...request.changes, { taskId: c, added: ['item:n1'], removed: [] }] })).rejects.toThrow(/Salve primeiro/)
    expect(blockersOf(x)).toEqual([`task:${z}`])

    const fail = failRemoval()
    expect((await save(epicId, request)).status).toBe('failed')
    fail.mockRestore()
    const created = () => tasks().filter((doc) => doc.title === 'Nova entrega')
    expect(created()).toEqual([])
    expect((await resumeOperation('op-grafo-1', { wait: true })).status).toBe('done')
    expect(created()).toHaveLength(1)
    expect(created()[0]!.epicId).toBe(epicId)
    expect(blockersOf(String(created()[0]!._id))).toEqual([`task:${x}`])
  })

  it('a transferência vale só para o épico confirmado', async () => {
    const { epicId } = await setup()
    const other = async (code: string, status = 'active') => {
      const id = await seedTask(code, { kind: 'epic' })
      await model(Epic).create({ taskId: id, color: '#8000FF', icon: 'target', columnKey: 'todo', columnName: code, status, concludedAt: null, archivedAt: null })
      return id
    }
    const [from, moved, closed] = [await other('OPE-20'), await other('OPE-21'), await other('OPE-22', 'concluded')]
    const x = await seedTask('OPE-9', { epicId: moved })
    const request = { transfer: true, children: [{ kind: 'task', key: 'x', taskId: x, fromEpicId: from }] }
    await expect(save(epicId, request)).rejects.toMatchObject({ code: 'EPIC_CHILD_OTHER_EPIC' })
    await expect(linkChildren(epicId, [x], ACTOR, { transfer: true, origins: { [x]: from } })).rejects.toThrow(/mudou depois da confirmação/)
    await expect(linkChildren(epicId, [x], ACTOR, { transfer: true, origins: { [x]: null } })).rejects.toThrow(/mudou depois da confirmação/)
    expect(byCode('OPE-9').epicId).toBe(moved)
    byCode('OPE-9').epicId = closed
    await expect(linkChildren(epicId, [x], ACTOR, { transfer: true, origins: { [x]: closed } })).rejects.toThrow(/reabra-o/)
    byCode('OPE-9').epicId = from
    expect((await save(epicId, request)).status).toBe('done')
    expect(byCode('OPE-9').epicId).toBe(epicId)
  })

  it('o vínculo do grafo exige a origem', () => {
    const base = { key: 'op-grafo-1', revision: 'a'.repeat(24), dependencies: [], changes: [] }
    expect(saveStructureSchema.safeParse({ ...base, children: [{ kind: 'task', key: 'x', taskId: 'b'.repeat(24) }] }).success).toBe(false)
  })
})

describe('aprovação de propostas (OPE-278)', () => {
  const OWNER = { id: ACTOR, name: 'Dono' } as Parameters<typeof approveProposals>[2]
  const [RUN, P1, P2] = [objectId(21), objectId(31), objectId(32)]

  const proposed = async (id: string, change: Record<string, unknown> = {}) => {
    const { findings: _findings, ...content } = proposalInput()
    await prognosticDb.proposals.create({ _id: id, runId: RUN, fingerprint: id, status: 'open', taskId: null, code: null, findings: ['A1'], seenIn: [], latest: null, edit: null, decision: null, operationKey: null, createdTaskId: null, origin: null, releasedAt: null, ...content, title: `Proposta ${id.slice(-2)}`, ...change })
  }
  const stored = (id: string) => prognosticDb.proposals.docs.find((doc) => doc._id === id)!
  const choose = async (...ids: string[]) => Promise.all(ids.map(async (id) => ({ id, version: (await getProposal(id)).version, dependencies: [] as string[] })))
  const approve = async (epicId: string, key: string, items: Awaited<ReturnType<typeof choose>>) => {
    await approveProposals(epicId, { key, items }, OWNER)
    await settle()
    return stored(items[0]!.id)
  }

  const setup = async () => {
    resetPrognostic()
    const epicId = (await createEpic()).epicTaskId!
    const [examined, other] = (await getEpic(epicId)).children.map((child) => child.task)
    await prognosticDb.runs.create({ _id: RUN, epicId, status: 'completed', stage: 'validating', message: null, config: { settings: { engine: 'opex' }, modelLabel: 'Modelo' }, checks: [], proposals: [], createdAt: new Date('2026-12-24T03:00:00Z'), finishedAt: null, appVersion: '1.0.0', window: { from: new Date('2026-12-17T03:00:00Z'), to: new Date('2026-12-24T03:00:00Z') }, scope: { whole: false, deliveries: [delivery({ taskId: examined!.id, code: examined!.code })] }, report: report([finding({ taskId: examined!.id })]) })
    await prognosticDb.evidence.create({ ...fact(), layer: 'operation', runId: RUN, seq: 1, collectedAt: new Date() })
    await proposed(P1, { epicId, taskId: examined!.id, code: examined!.code })
    await proposed(P2, { epicId, taskId: examined!.id, code: examined!.code })
    return { epicId, examined: examined!, other: other!, before: tasks().length }
  }

  it('cria a tarefa com issue no épico, retida, com a descrição que o dono viu e sem dependência da origem', async () => {
    const { epicId, before, other } = await setup()
    const seen = await getProposal(P1, [other.id])
    const saved = await approve(epicId, 'op-aprovar-1', [{ id: P1, version: seen.version, dependencies: [other.id] }])
    expect(saved).toMatchObject({ status: 'accepted', releasedAt: null, origin: { runId: RUN, findings: ['A1'], releases: ['1.0.0'] } })
    expect(tasks()).toHaveLength(before + 1)
    const child = (await getEpic(epicId)).children.find(({ task }) => task.id === saved.createdTaskId)!
    expect(child.issue).toBeTruthy()
    expect(tasks().find((doc) => String(doc._id) === saved.createdTaskId)).toMatchObject({ title: seen.title, description: seen.description, epicId })
    expect((TaskDependency as unknown as MemoryModel).docs.filter((doc) => doc.taskId === saved.createdTaskId).map((doc) => doc.blockerTaskId)).toEqual([other.id])
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ entidadeId: P1, depois: expect.objectContaining({ situacao: 'Aprovada' }) }))
  })

  it('dois pedidos ao mesmo tempo, com chaves diferentes, criam uma tarefa e uma issue', async () => {
    const { epicId, before } = await setup()
    const items = await choose(P1)
    const issues = mocks.github.issues.size
    await Promise.allSettled([approveProposals(epicId, { key: 'op-aprovar-1', items }, OWNER), approveProposals(epicId, { key: 'op-aprovar-2', items }, OWNER)])
    await settle()
    expect(tasks()).toHaveLength(before + 1)
    expect(mocks.github.issues.size).toBe(issues + 1)
    expect(stored(P1).status).toBe('accepted')
    await expect(approveProposals(epicId, { key: 'op-aprovar-1', items }, OWNER)).resolves.toBeTruthy()
    await settle()
    expect(tasks()).toHaveLength(before + 1)
  })

  it('falha no meio: a que deu certo fica, e a retomada cria só a que faltou, sem duplicar a issue', async () => {
    const { epicId, before } = await setup()
    const issues = mocks.github.issues.size
    let posts = 0
    mocks.github.loseResponseWhen((path) => path === `/repos/${REPO}/issues` && ++posts === 2)
    await approve(epicId, 'op-aprovar-1', await choose(P1, P2))
    mocks.github.loseResponseWhen(null)
    expect([P1, P2].map((id) => stored(id).status).sort()).toEqual(['accepted', 'converting'])
    expect(mocks.github.issues.size).toBe(issues + 2)
    expect((await resumeOperation('op-aprovar-1', { wait: true })).status).toBe('done')
    await settle()
    expect([P1, P2].map((id) => stored(id).status)).toEqual(['accepted', 'accepted'])
    expect(tasks()).toHaveLength(before + 2)
    expect(mocks.github.issues.size).toBe(issues + 2)
  })

  it('a coluna que vira fila entre a aprovação e a retomada não deixa a tarefa nascer como candidata a mesa', async () => {
    const { epicId, before } = await setup()
    mocks.github.failWhen((path) => path === `/repos/${REPO}/issues`)
    await approve(epicId, 'op-aprovar-1', await choose(P1))
    mocks.github.failWhen(null)
    expect(stored(P1).status).toBe('converting')
    expect(tasks()).toHaveLength(before)
    const columnKey = (await getEpic(epicId)).columnKey
    await mocks.models.central!.create({ projectId, archived: false, config: { enabled: true, columns: { inheritQueue: false, inheritMovement: true, queue: columnKey } } })
    const stopped = await resumeOperation('op-aprovar-1', { wait: true })
    expect(JSON.stringify(stopped)).toContain('é a fila da central')
    expect(tasks()).toHaveLength(before)
    mocks.models.central!.docs.length = 0
    expect((await resumeOperation('op-aprovar-1', { wait: true })).status).toBe('done')
    expect([stored(P1).status, stored(P1).releasedAt, tasks().length]).toEqual(['accepted', null, before + 1])
  })

  it('tarefa gravada e vínculo da issue perdido: o grafo reaberto ainda leva à mesma operação', async () => {
    const { epicId, before } = await setup()
    const lost = vi.spyOn(mocks.models.link!, 'create').mockRejectedValueOnce(new Error('banco fora do ar'))
    await approve(epicId, 'op-aprovar-1', await choose(P1))
    lost.mockRestore()
    expect(stored(P1).status).toBe('converting')
    expect(tasks()).toHaveLength(before + 1)
    const origin = async () => (await loadEvolution(epicId, tasks().map((doc) => String(doc._id)))).origins
    expect(await origin()).toMatchObject([{ taskId: stored(P1).createdTaskId, operationKey: 'op-aprovar-1' }])
    expect((await resumeOperation('op-aprovar-1', { wait: true })).status).toBe('done')
    expect(await origin()).toMatchObject([{ taskId: stored(P1).createdTaskId, operationKey: null }])
    expect(tasks()).toHaveLength(before + 1)
  })

  it('texto alterado depois da conferência: nada é gravado, nem no envio nem na reserva', async () => {
    const { epicId, before } = await setup()
    const { findings: _findings, ...content } = proposalInput({ title: 'Texto do dono' })
    const edited = proposalContentSchema.parse(content)
    const items = await choose(P1, P2)
    await editProposal(P2, { version: items[1]!.version, content: edited }, OWNER)
    await expect(approveProposals(epicId, { key: 'op-aprovar-1', items }, OWNER)).rejects.toMatchObject({ status: 409, code: 'PROPOSAL_CHANGED' })

    // A edição grava depois da conferência do servidor e antes da reserva: nenhuma das duas fica presa.
    const { startOperation: start } = await import('@/features/epics/server/operations')
    const by = { id: ACTOR, name: 'Dono' }
    const reservation = (id: string, editedAt: Date | null) => ({ id, editedAt, latestAt: null, origin: null as never })
    const operation = await start({ kind: 'proposals', epicId, input: { key: 'op-aprovar-2', children: [P1, P2].map((id) => ({ kind: 'new' as const, key: id, title: id, description: '', projectId, taskType: 'feature' as const, priority: 'medium' as const })), dependencies: [], reservations: [reservation(P1, null), reservation(P2, null)], by } } as never, ACTOR, { wait: true })
    expect(operation).toMatchObject({ status: 'failed', error: expect.stringContaining('Nada foi criado') })
    expect([P1, P2].map((id) => [stored(id).status, stored(id).createdTaskId])).toEqual([['open', null], ['open', null]])
    expect(tasks()).toHaveLength(before)
  })

  it('descartar guarda autor, data e motivo, tira da fila de aprovação e pode ser desfeito', async () => {
    const { epicId, before } = await setup()
    const [item] = await choose(P1)
    const discarded = await discardProposal(P1, { version: item!.version, reason: 'Já resolvido' }, OWNER)
    expect(discarded).toMatchObject({ status: 'discarded', decision: { by: 'Dono', reason: 'Já resolvido', at: expect.any(String) } })
    await expect(approveProposals(epicId, { key: 'op-aprovar-1', items: [item!] }, OWNER)).rejects.toMatchObject({ code: 'PROPOSAL_STATUS' })
    expect((await reopenProposal(P1, { version: discarded.version }, OWNER)).status).toBe('open')
    expect(tasks()).toHaveLength(before)
  })

  it('sem o conteúdo da tarefa, na coluna da fila ou com o épico concluído, não aprova e diz o que fazer', async () => {
    const { epicId, before } = await setup()
    await proposed(objectId(33), { epicId, brief: null })
    await expect(approveProposals(epicId, { key: 'op-aprovar-1', items: await choose(objectId(33)) }, OWNER)).rejects.toMatchObject({ code: 'PROPOSAL_INCOMPLETE' })
    const items = await choose(P1)
    const columnKey = (await getEpic(epicId)).columnKey
    await mocks.models.central!.create({ projectId, archived: false, config: { enabled: true, columns: { inheritQueue: false, inheritMovement: true, queue: columnKey } } })
    await expect(approveProposals(epicId, { key: 'op-aprovar-2', items }, OWNER)).rejects.toMatchObject({ code: 'EPIC_COLUMN_IS_QUEUE' })
    mocks.models.central!.docs.length = 0
    epicModels[0]!.docs[0]!.status = 'completed'
    await expect(approveProposals(epicId, { key: 'op-aprovar-3', items }, OWNER)).rejects.toMatchObject({ status: 409 })
    expect(tasks()).toHaveLength(before)
    expect(stored(P1).status).toBe('open')
  })
})
