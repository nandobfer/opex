import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeGithub } from '../../helpers/fake-github'
import type { MemoryModel } from '../../helpers/memory-model'

/** Criação, conversão, ciclo de vida e reconciliação, com os serviços de tarefas, colunas e issues reais. */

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
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.audit, AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', MOVER: 'MOVER', EXCLUIR: 'EXCLUIR' } }))
vi.mock('@/lib/logger', () => {
  const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
  return { logger, loggerFor: () => logger }
})
vi.mock('@/lib/pusher/channels', () => ({ appChannel: () => 'private-app', publishAppEvent: mocks.publish, publishToChannels: vi.fn() }))
vi.mock('@/lib/after-response', () => ({ runAfterResponse: (_: string, task: () => Promise<unknown>) => void mocks.pending.push(task()) }))
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: async () => ({}) }))
vi.mock('@/lib/integrations/server', () => ({ integrationDebug: vi.fn() }))
vi.mock('@/features/agentic/server/queue', () => ({ notifyTasksColumnChanged: mocks.queue }))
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
import { conversionPlan } from '@/features/epics/conversion'
import { convertEpicSchema, createEpicSchema, type CreateEpicInput } from '@/features/epics/schemas'
import { linkChildren } from '@/features/epics/server/children'
import { previewConversion } from '@/features/epics/server/conversion-preview'
import { resumeOperation, startOperation } from '@/features/epics/server/operations'
import { archiveEpic, concludeEpic, getEpic, listEpics, reopenEpic } from '@/features/epics/server/service'
import { reconcileEpic, runEpicsSync, syncEpic } from '@/features/epics/server/sync'
import { applyTaskLinks } from '@/features/epics/server/task-links'
import { deleteTask, moveTask } from '@/features/tasks/server/service'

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

describe('ciclo de vida', () => {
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
