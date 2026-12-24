import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeGithub } from '../../helpers/fake-github'
import type { MemoryModel } from '../../helpers/memory-model'

const mocks = vi.hoisted(() => ({
  github: null as unknown as FakeGithub,
  models: {} as Record<string, MemoryModel>,
  pending: [] as Promise<unknown>[],
  audit: vi.fn(),
  auditStrict: vi.fn<(entry: { id?: string; antes: { excecao: string | null }; depois: { excecao: string | null; situacao: string } }) => Promise<void>>(async () => undefined),
  publish: vi.fn(),
  tasksUpdated: vi.fn(),
  queue: vi.fn(),
}))

vi.unmock('@/features/epics/server/gate')
vi.unmock('@/features/epics/server/deliveries')
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.audit, recordAuditStrict: mocks.auditStrict, AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', MOVER: 'MOVER', EXCLUIR: 'EXCLUIR' } }))
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: mocks.publish }))
vi.mock('@/lib/after-response', () => ({ runAfterResponse: (_: string, task: () => Promise<unknown>) => void mocks.pending.push(task()) }))
vi.mock('@/features/tasks/server/service', () => ({ TASK_AUDIT_ENTITY: 'Tarefa', publishTasksUpdated: mocks.tasksUpdated }))
vi.mock('@/features/agentic/server/queue', () => ({ notifyTasksColumnChanged: mocks.queue }))
vi.mock('@/features/agentic/server/settings', () => ({ loadAgenticSettings: async () => ({ settings: { columns: { queue: 'todo', onStart: 'doing', onPr: null, onDone: 'done' } } }) }))
vi.mock('@/features/github/client', async () => {
  const { fakeGithub } = await import('../../helpers/fake-github')
  mocks.github = fakeGithub()
  return mocks.github.clientMock()
})
vi.mock('@/lib/db/models/DevTask', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.task = memoryModel()
  return { DevTask: mocks.models.task }
})
vi.mock('@/lib/db/models/Project', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.project = memoryModel()
  return { Project: mocks.models.project }
})
vi.mock('@/lib/db/models/Github', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.link = memoryModel()
  return { GithubIssueLink: mocks.models.link }
})
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.central = memoryModel()
  mocks.models.workbench = memoryModel()
  return { AgenticCentral: mocks.models.central, AgenticWorkbench: mocks.models.workbench }
})

import { Epic, EpicLock, TaskDelivery, TaskDependency, TaskRelationSync } from '@/lib/db/models/Epic'
import { linkChildren, reorderChildren, unlinkChildren } from '@/features/epics/server/children'
import { deliverPendingExceptionAudits, getTaskDependencies, releaseDeletedTask, setDependencyException } from '@/features/epics/server/dependencies'
import { recordWorkbenchMerge, refreshDeliveries } from '@/features/epics/server/deliveries'
import { assertTaskStartable, withStartableTask } from '@/features/epics/server/gate'
import { pushRelations } from '@/features/epics/server/relation-sync'
import { applyTaskLinks, assertNewTaskLinks, prepareNewTaskLinks } from '@/features/epics/server/task-links'

const epicModels = [Epic, EpicLock, TaskDelivery, TaskDependency, TaskRelationSync] as unknown as MemoryModel[]
const REPO = 'o/app'
const ACTOR = 'local'

/** Roda o que ficou para depois da resposta (e o que isso agendar). */
const settle = async () => {
  while (mocks.pending.length) await Promise.all(mocks.pending.splice(0))
}

let projectId = ''

const task = async (code: string, fields: Record<string, unknown> = {}, issue: number | null = Number(code.split('-')[1])) => {
  const doc = await mocks.models.task!.create({ code, title: `Tarefa ${code}`, projectId, columnId: 'todo', kind: 'task', epicId: null, epicOrder: 0, archived: false, taskType: 'feature', description: null, ...fields })
  const id = String((doc as unknown as { _id: string })._id)
  if (issue !== null) {
    mocks.github.addIssue(REPO, issue, { title: `Tarefa ${code}` })
    await mocks.models.link!.create({ repo: REPO, number: issue, url: `https://github.com/${REPO}/issues/${issue}`, taskId: id, taskCode: code, issueState: 'open', issueStateReason: null })
  }
  return id
}

const epic = async (code: string, status = 'active') => {
  const id = await task(code, { kind: 'epic', columnId: `col-${code}` })
  await (Epic as unknown as MemoryModel).create({ taskId: id, color: 'info', icon: 'target', columnKey: `col-${code}`, columnName: code, status, concludedAt: null })
  return id
}

const taskDoc = (id: string) => mocks.models.task!.docs.find((doc) => String(doc._id) === id)!

const relation = (kind: string, taskId: string) => (TaskRelationSync as unknown as MemoryModel).docs.filter((doc) => doc.kind === kind && doc.taskId === taskId)

beforeEach(async () => {
  vi.clearAllMocks()
  mocks.pending.length = 0
  for (const model of [...Object.values(mocks.models), ...epicModels]) model.docs.length = 0
  mocks.github.reset()
  const project = await mocks.models.project!.create({ name: 'app', repo: REPO, sigla: 'APP', closedColumnKey: 'done', entryColumnKey: 'todo' })
  projectId = String((project as unknown as { _id: string })._id)
})

describe('portão de início', () => {
  it('a tarefa principal nunca inicia', async () => {
    const root = await epic('APP-1')
    await expect(assertTaskStartable(root)).rejects.toMatchObject({ code: 'EPIC_ROOT_NOT_EXECUTABLE', status: 409 })
  })

  it('a filha só inicia com o merge na branch de destino: issue fechada e coluna de conclusão não liberam', async () => {
    const root = await epic('APP-1')
    const first = await task('APP-2', { epicId: root, columnId: 'done' })
    const second = await task('APP-3', { epicId: root })
    mocks.models.link!.docs.find((doc) => doc.taskId === first)!.issueState = 'closed'
    await applyTaskLinks(second, { blockers: [`task:${first}`] }, ACTOR)
    await settle()
    await expect(assertTaskStartable(second)).rejects.toMatchObject({ code: 'TASK_BLOCKED' })

    mocks.github.addPr(REPO, { number: 50, closes: [2], baseRef: 'main' })
    await refreshDeliveries([`task:${first}`])
    await settle()
    await expect(assertTaskStartable(second)).resolves.toBeUndefined()
    expect(mocks.queue).toHaveBeenCalledWith([second])
  })

  it('merge em outra branch não libera; trocar o destino da central reavalia sem nova consulta', async () => {
    const root = await epic('APP-1')
    const first = await task('APP-2', { epicId: root })
    const second = await task('APP-3', { epicId: root })
    await mocks.models.central!.create({ projectId, config: { git: { prTargetBranch: 'develop' } } })
    await applyTaskLinks(second, { blockers: [`task:${first}`] }, ACTOR)
    await settle()
    await recordWorkbenchMerge(first, { url: `https://github.com/${REPO}/pull/50`, number: 50, mergedAt: new Date(), mergeCommitSha: 'abc', baseRef: 'main' })
    await expect(assertTaskStartable(second)).rejects.toThrow(/entrou em main, e o destino é develop/)
    mocks.models.central!.docs[0]!.config = { git: { prTargetBranch: 'main' } }
    await expect(assertTaskStartable(second)).resolves.toBeUndefined()
  })

  it('título parecido não comprova a entrega; o código da tarefa no título do PR comprova', async () => {
    const root = await epic('APP-1')
    const first = await task('APP-2', { epicId: root })
    const second = await task('APP-3', { epicId: root })
    await applyTaskLinks(second, { blockers: [`task:${first}`] }, ACTOR)
    await settle()
    mocks.github.addPr(REPO, { number: 50, title: 'Tarefa parecida', mentions: [2] })
    await refreshDeliveries([`task:${first}`])
    await expect(assertTaskStartable(second)).rejects.toMatchObject({ code: 'TASK_BLOCKED' })
    mocks.github.addPr(REPO, { number: 51, title: 'feat: entrega (APP-2)', mentions: [2] })
    await refreshDeliveries([`task:${first}`])
    await expect(assertTaskStartable(second)).resolves.toBeUndefined()
  })

  it('GitHub fora do ar mantém o bloqueio, mas não desfaz uma prova já gravada', async () => {
    const root = await epic('APP-1')
    const first = await task('APP-2', { epicId: root })
    const second = await task('APP-3', { epicId: root })
    await applyTaskLinks(second, { blockers: [`task:${first}`] }, ACTOR)
    mocks.github.fail('GitHub indisponível')
    await settle()
    await expect(assertTaskStartable(second)).rejects.toThrow(/GitHub indisponível/)
    await recordWorkbenchMerge(first, { url: `https://github.com/${REPO}/pull/50`, number: 50, mergedAt: new Date(), mergeCommitSha: 'abc', baseRef: null })
    await settle()
    mocks.github.fail(null)
    await recordWorkbenchMerge(first, { url: `https://github.com/${REPO}/pull/50`, number: 50, mergedAt: new Date(), mergeCommitSha: 'abc', baseRef: 'main' })
    await refreshDeliveries([`task:${first}`])
    mocks.github.fail('GitHub indisponível')
    await refreshDeliveries([`task:${first}`])
    await expect(assertTaskStartable(second)).resolves.toBeUndefined()
  })

  it('tarefa avulsa não é travada: as dependências só informam', async () => {
    const first = await task('APP-2')
    const second = await task('APP-3')
    await applyTaskLinks(second, { blockers: [`task:${first}`] }, ACTOR)
    await settle()
    await expect(assertTaskStartable(second)).resolves.toBeUndefined()
    expect(await getTaskDependencies(second)).toMatchObject({ enforced: false, blocked: false, blockers: [{ satisfied: false }] })
  })

  it('a exceção libera só aquela dependência e pode ser retirada', async () => {
    const root = await epic('APP-1')
    const [a, b, c] = [await task('APP-2', { epicId: root }), await task('APP-3', { epicId: root }), await task('APP-4', { epicId: root })]
    await applyTaskLinks(c, { blockers: [`task:${a}`, `task:${b}`] }, ACTOR)
    const { blockers } = await getTaskDependencies(c)
    const partial = await setDependencyException(c, blockers[0]!.id, 'Entregue fora do repositório', { id: ACTOR, name: 'Dono' })
    expect(partial.blockers.map((item) => item.via)).toEqual(['exception', null])
    expect(partial.blocked).toBe(true)
    expect((await setDependencyException(c, blockers[1]!.id, 'Também entregue', { id: ACTOR, name: 'Dono' })).blocked).toBe(false)
    expect((await setDependencyException(c, blockers[1]!.id, null, { id: ACTOR, name: 'Dono' })).blocked).toBe(true)
    await settle()
  })

  it('issue fechada como não planejada continua bloqueando, com o motivo', async () => {
    const root = await epic('APP-1')
    const first = await task('APP-2', { epicId: root, columnId: 'done' })
    const second = await task('APP-3', { epicId: root })
    Object.assign(mocks.models.link!.docs.find((doc) => doc.taskId === first)!, { issueState: 'closed', issueStateReason: 'not_planned' })
    await applyTaskLinks(second, { blockers: [`task:${first}`] }, ACTOR)
    await settle()
    await expect(assertTaskStartable(second)).rejects.toThrow(/cancelado/)
  })
})

describe('troca de dependências durante um início', () => {
  const seed = async () => {
    const root = await epic('APP-1')
    const [a, b, child] = [await task('APP-2', { epicId: root }), await task('APP-3', { epicId: root }), await task('APP-4', { epicId: root })]
    await applyTaskLinks(child, { blockers: [`task:${a}`] }, ACTOR)
    await settle()
    return { b, child }
  }

  it('trocar A por B nunca deixa a filha sem bloqueio entre as gravações', async () => {
    const { b, child } = await seed()
    const remove = TaskDependency.deleteMany
    let during: unknown = null
    TaskDependency.deleteMany = (async (filter: Record<string, unknown>) => {
      during = await assertTaskStartable(child).then(() => 'livre', (error: { code: string }) => error.code)
      return (remove as unknown as (filter: unknown) => Promise<unknown>)(filter)
    }) as never
    try {
      await applyTaskLinks(child, { blockers: [`task:${b}`] }, ACTOR)
    } finally {
      TaskDependency.deleteMany = remove
    }
    await settle()
    expect(during).toBe('TASK_BLOCKED')
    expect((await getTaskDependencies(child)).blockers.map((item) => item.blockerKey)).toEqual([`task:${b}`])
  })

  it('a dependência nova espera a mesa que está sendo criada', async () => {
    const root = await epic('APP-1')
    const [first, child] = [await task('APP-2', { epicId: root }), await task('APP-3', { epicId: root })]
    const order: string[] = []
    let release = () => {}
    const creating = new Promise<void>((resolve) => (release = resolve))
    const opening = withStartableTask(child, async () => {
      await creating
      order.push('mesa')
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const linking = applyTaskLinks(child, { blockers: [`task:${first}`] }, ACTOR).then(() => order.push('dependência'))
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect((TaskDependency as unknown as MemoryModel).docs).toHaveLength(0)
    release()
    await Promise.all([opening, linking])
    await settle()
    expect(order).toEqual(['mesa', 'dependência'])
    // Com a dependência gravada, uma nova abertura não chega a criar a mesa.
    const create = vi.fn(async () => undefined)
    await expect(withStartableTask(child, create)).rejects.toMatchObject({ code: 'TASK_BLOCKED' })
    expect(create).not.toHaveBeenCalled()
  })
})

describe('exceção manual e auditoria', () => {
  const owner = { id: ACTOR, name: 'Dono' }
  const dependencies = TaskDependency as unknown as MemoryModel
  const seed = async () => {
    const root = await epic('APP-1')
    const [first, child] = [await task('APP-2', { epicId: root }), await task('APP-3', { epicId: root })]
    await applyTaskLinks(child, { blockers: [`task:${first}`] }, ACTOR)
    await settle()
    mocks.queue.mockClear()
    return { child, dependency: (await getTaskDependencies(child)).blockers[0]!.id }
  }

  const outcomes = () => mocks.auditStrict.mock.calls.map(([entry]) => entry.depois.situacao)

  it('sem o registro da decisão, a filha continua bloqueada e a fila não acorda', async () => {
    const { child, dependency } = await seed()
    mocks.auditStrict.mockRejectedValueOnce(new Error('banco fora'))
    await expect(setDependencyException(child, dependency, 'Entregue por fora', owner)).rejects.toMatchObject({ code: 'EPIC_AUDIT_FAILED', status: 503 })
    await expect(assertTaskStartable(child)).rejects.toMatchObject({ code: 'TASK_BLOCKED' })
    expect(mocks.queue).not.toHaveBeenCalled()
  })

  it('a falha ao gravar a exceção não deixa registro de decisão aplicada', async () => {
    const { child, dependency } = await seed()
    const update = TaskDependency.updateOne
    TaskDependency.updateOne = (async () => {
      throw new Error('queda')
    }) as never
    try {
      await expect(setDependencyException(child, dependency, 'Entregue por fora', owner)).rejects.toThrow('queda')
    } finally {
      TaskDependency.updateOne = update
    }
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ entidadeId: child, depois: expect.objectContaining({ situacao: expect.stringContaining('sem confirmação') }) }))
    expect(outcomes()).toEqual(['pedida'])
    await expect(assertTaskStartable(child)).rejects.toMatchObject({ code: 'TASK_BLOCKED' })
  })

  it('decisões simultâneas são registradas uma por vez, na ordem em que valem', async () => {
    const { child, dependency } = await seed()
    await Promise.all([setDependencyException(child, dependency, 'Primeiro motivo', owner), setDependencyException(child, dependency, 'Segundo motivo', owner)])
    expect(outcomes()).toEqual(['pedida', 'aplicada', 'pedida', 'aplicada'])
    const [one, two] = mocks.auditStrict.mock.calls.map(([entry]) => entry).filter((entry) => entry.depois.situacao === 'aplicada')
    expect(one!.antes.excecao).toBeNull()
    expect(two!.antes.excecao).toBe(one!.depois.excecao)
    const current = (await getTaskDependencies(child)).blockers[0]!
    expect(`${current.label}: ${current.exception!.reason}`).toBe(two!.depois.excecao)
  })

  it('dependência apagada durante a decisão: recusa, e a trilha diz que não foi aplicada', async () => {
    const { child, dependency } = await seed()
    mocks.auditStrict.mockImplementationOnce(async () => {
      dependencies.docs.length = 0
    })
    await expect(setDependencyException(child, dependency, 'Entregue por fora', owner)).rejects.toMatchObject({ status: 409 })
    expect(outcomes()).toEqual(['pedida'])
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ depois: expect.objectContaining({ situacao: expect.stringContaining('não aplicada') }) }))
    expect(mocks.queue).not.toHaveBeenCalled()
  })

  it('excluir a bloqueadora espera a decisão em andamento', async () => {
    const { child, dependency } = await seed()
    const first = String(dependencies.docs[0]!.blockerTaskId)
    let release: Promise<void> | null = null
    mocks.auditStrict.mockImplementationOnce(async () => {
      release = releaseDeletedTask(taskDoc(first) as never)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(dependencies.docs[0]!.blockerTaskId).toBe(first)
    })
    await setDependencyException(child, dependency, 'Entregue por fora', owner)
    await release
    await settle()
    expect(outcomes()).toEqual(['pedida', 'aplicada'])
    expect(dependencies.docs[0]).toMatchObject({ blockerKey: 'issue:o/app#2', exception: { reason: 'Entregue por fora' } })
  })

  it('o registro final que falhou é entregue depois pela rotina, com o mesmo id', async () => {
    const { child, dependency } = await seed()
    mocks.auditStrict.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('banco fora'))
    await setDependencyException(child, dependency, 'Entregue por fora', owner)
    await expect(assertTaskStartable(child)).resolves.toBeUndefined()
    // Já gravado numa entrega cuja resposta se perdeu: a chave repetida conta como entregue.
    mocks.auditStrict.mockRejectedValueOnce(Object.assign(new Error('E11000'), { code: 11000 }))
    expect(await deliverPendingExceptionAudits()).toBe(1)
    expect(await deliverPendingExceptionAudits()).toBe(0)
    const [first, second] = mocks.auditStrict.mock.calls.map(([entry]) => entry).filter((entry) => entry.depois.situacao === 'aplicada')
    expect(first!.id).toBeTruthy()
    expect(second!.id).toBe(first!.id)
  })

  it('remover a dependência entrega antes o registro pendente dela', async () => {
    const { child, dependency } = await seed()
    mocks.auditStrict.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('banco fora'))
    await setDependencyException(child, dependency, 'Entregue por fora', owner)
    await applyTaskLinks(child, { blockers: [] }, ACTOR)
    await settle()
    expect(outcomes()).toEqual(['pedida', 'aplicada', 'aplicada'])
    expect(dependencies.docs).toHaveLength(0)
  })

  it('trocar a bloqueadora com a auditoria fora não grava nada, e repetir gera todos os efeitos', async () => {
    const { child, dependency } = await seed()
    const other = await task('APP-4', { epicId: taskDoc(child).epicId })
    const before = String(dependencies.docs[0]!.blockerKey)
    mocks.auditStrict.mockResolvedValueOnce(undefined).mockRejectedValue(new Error('banco fora'))
    try {
      await setDependencyException(child, dependency, 'Entregue por fora', owner)
      await expect(applyTaskLinks(child, { blockers: [`task:${other}`] }, ACTOR)).rejects.toThrow()
      expect(dependencies.docs.map((doc) => doc.blockerKey)).toEqual([before])
      await expect(assertTaskStartable(child)).resolves.toBeUndefined()
    } finally {
      mocks.auditStrict.mockReset().mockResolvedValue(undefined)
    }
    mocks.audit.mockClear()
    await applyTaskLinks(child, { blockers: [`task:${other}`] }, ACTOR)
    await settle()
    expect(dependencies.docs.map((doc) => doc.blockerKey)).toEqual([`task:${other}`])
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ entidadeId: child }))
    expect(mocks.github.blockersOf(`${REPO}#3`)).toEqual([`${REPO}#4`])
  })
})

describe('entrega de um épico', () => {
  it('filha cancelada sem merge mantém o dependente bloqueado até uma decisão', async () => {
    const [done, next] = [await epic('APP-1', 'concluded'), await epic('APP-9')]
    const delivered = await task('APP-2', { epicId: done, columnId: 'done' })
    const cancelled = await task('APP-3', { epicId: done, columnId: 'done' })
    Object.assign(mocks.models.link!.docs.find((doc) => doc.taskId === cancelled)!, { issueState: 'closed', issueStateReason: 'not_planned' })
    const child = await task('APP-4', { epicId: next })
    await applyTaskLinks(child, { blockers: [`task:${done}`] }, ACTOR)
    await recordWorkbenchMerge(delivered, { url: `https://github.com/${REPO}/pull/50`, number: 50, mergedAt: new Date(), mergeCommitSha: 'abc', baseRef: 'main' })
    await settle()
    const [blocker] = (await getTaskDependencies(child)).blockers
    expect(blocker).toMatchObject({ satisfied: false, reason: 'epic_unproven' })
    await expect(assertTaskStartable(child)).rejects.toMatchObject({ code: 'TASK_BLOCKED' })

    await setDependencyException(child, blocker!.id, 'A entrega cancelada não faz falta', { id: ACTOR, name: 'Dono' })
    await expect(assertTaskStartable(child)).resolves.toBeUndefined()
    await settle()
  })
})

describe('filiação e dependências', () => {
  it('trocar o épico pela edição exige a confirmação do épico de origem atual', async () => {
    const [one, two, three] = [await epic('APP-1'), await epic('APP-8'), await epic('APP-9')]
    const child = await task('APP-2')
    await applyTaskLinks(child, { epicId: one }, ACTOR)
    await expect(applyTaskLinks(child, { epicId: two }, ACTOR)).rejects.toMatchObject({ code: 'EPIC_CHILD_OTHER_EPIC', status: 409 })
    // Confirmação de uma tela antiga: a origem mostrada já não é a atual.
    await expect(applyTaskLinks(child, { epicId: two, transferFrom: three }, ACTOR)).rejects.toMatchObject({ code: 'EPIC_CHILD_OTHER_EPIC' })
    expect(taskDoc(child).epicId).toBe(one)
    await applyTaskLinks(child, { epicId: two, transferFrom: one }, ACTOR)
    await settle()
    expect(taskDoc(child).epicId).toBe(two)
    await applyTaskLinks(child, { epicId: null }, ACTOR)
    await settle()
    expect(taskDoc(child).epicId).toBeNull()
  })

  it('vincula, envia a sub-issue uma vez só e não muda coluna nem a data da tarefa', async () => {
    const root = await epic('APP-1')
    const child = await task('APP-2', { columnId: 'doing' })
    const before = taskDoc(child).updatedAt
    expect(await linkChildren(root, [child], ACTOR)).toMatchObject({ linked: [child], transferred: [] })
    await settle()
    expect(taskDoc(child)).toMatchObject({ epicId: root, columnId: 'doing', updatedAt: before })
    expect(mocks.github.parentOf(`${REPO}#2`)).toBe(`${REPO}#1`)
    expect(relation('sub_issue', child)[0]).toMatchObject({ status: 'synced', desired: 'present' })
    const writes = mocks.github.writes().length
    await linkChildren(root, [child], ACTOR)
    await settle()
    expect(mocks.github.writes()).toHaveLength(writes)
  })

  it('tarefa de outro épico só entra com a transferência confirmada, e o pai muda no GitHub', async () => {
    const [one, two] = [await epic('APP-1'), await epic('APP-9')]
    const child = await task('APP-2')
    await linkChildren(one, [child], ACTOR)
    await settle()
    await expect(linkChildren(two, [child], ACTOR)).rejects.toMatchObject({ code: 'EPIC_CHILD_OTHER_EPIC' })
    expect(await linkChildren(two, [child], ACTOR, { transfer: true })).toMatchObject({ transferred: [child] })
    await settle()
    expect(taskDoc(child).epicId).toBe(two)
    expect(mocks.github.parentOf(`${REPO}#2`)).toBe(`${REPO}#9`)
  })

  it('desvincular mantém a tarefa e tira o pai no GitHub', async () => {
    const root = await epic('APP-1')
    const child = await task('APP-2')
    await linkChildren(root, [child], ACTOR)
    await settle()
    await unlinkChildren(root, [child], ACTOR)
    await settle()
    expect(taskDoc(child).epicId).toBeNull()
    expect(mocks.github.parentOf(`${REPO}#2`)).toBeNull()
    expect(relation('sub_issue', child)).toHaveLength(0)
  })

  it('épico não entra em épico e épico concluído não recebe tarefas', async () => {
    const [one, two, closed] = [await epic('APP-1'), await epic('APP-2'), await epic('APP-3', 'concluded')]
    await expect(linkChildren(one, [two], ACTOR)).rejects.toMatchObject({ code: 'EPIC_CHILD_INVALID' })
    await expect(linkChildren(closed, [await task('APP-4')], ACTOR)).rejects.toMatchObject({ code: 'EPIC_NOT_ACTIVE' })
  })

  it('reordena as filhas', async () => {
    const root = await epic('APP-1')
    const [a, b, c] = [await task('APP-2'), await task('APP-3'), await task('APP-4')]
    await linkChildren(root, [a, b, c], ACTOR)
    await reorderChildren(root, [c, a], ACTOR)
    await settle()
    expect([c, a, b].map((id) => taskDoc(id).epicOrder)).toEqual([0, 1, 2])
  })

  it('recusa ciclo indireto com o caminho em códigos e não grava nada', async () => {
    const [a, b, c] = [await task('APP-2'), await task('APP-3'), await task('APP-4')]
    await applyTaskLinks(b, { blockers: [`task:${a}`] }, ACTOR)
    await applyTaskLinks(c, { blockers: [`task:${b}`] }, ACTOR)
    await expect(applyTaskLinks(a, { blockers: [`task:${c}`] }, ACTOR)).rejects.toThrow('APP-2 → APP-4 → APP-3 → APP-2')
    expect((TaskDependency as unknown as MemoryModel).docs).toHaveLength(2)
    await settle()
  })

  it('a filha não pode esperar o próprio épico nem por um caminho indireto', async () => {
    const root = await epic('APP-1')
    const child = await task('APP-2')
    const middle = await task('APP-3')
    await applyTaskLinks(middle, { blockers: [`task:${root}`] }, ACTOR)
    await applyTaskLinks(child, { blockers: [`task:${middle}`] }, ACTOR)
    await expect(linkChildren(root, [child], ACTOR)).rejects.toMatchObject({ code: 'DEPENDENCY_INVALID' })
    await expect(applyTaskLinks(child, { epicId: root, blockers: [`task:${root}`] }, ACTOR)).rejects.toMatchObject({ code: 'DEPENDENCY_INVALID' })
    expect(taskDoc(child).epicId).toBeNull()
    await settle()
  })

  it('issue externa é conferida no GitHub; a que já tem tarefa vira a própria tarefa', async () => {
    const [a, b] = [await task('APP-2'), await task('APP-3')]
    mocks.github.addIssue('x/lib', 7, { title: 'Na lib' })
    await expect(applyTaskLinks(b, { blockers: ['issue:x/lib#99'] }, ACTOR)).rejects.toMatchObject({ code: 'DEPENDENCY_INVALID' })
    await applyTaskLinks(b, { blockers: ['issue:x/lib#7', 'issue:O/App#2'] }, ACTOR)
    await settle()
    expect((await getTaskDependencies(b)).blockers.map((item) => item.blockerKey)).toEqual(['issue:x/lib#7', `task:${a}`])
    expect(mocks.github.blockersOf(`${REPO}#3`).sort()).toEqual(['o/app#2', 'x/lib#7'])
  })

  it('falha no envio fica registrada e a nova tentativa conclui sem duplicar', async () => {
    const [a, b] = [await task('APP-2'), await task('APP-3')]
    mocks.github.failWhen((path) => path.includes('blocked_by'))
    await applyTaskLinks(b, { blockers: [`task:${a}`] }, ACTOR)
    await settle()
    const [doc] = relation('blocked_by', b)
    expect(doc).toMatchObject({ status: 'error', attempts: 1 })
    mocks.github.failWhen(null)
    // A relação chegou a ser criada no GitHub antes da falha: a leitura evita a segunda escrita.
    mocks.github.block(`${REPO}#3`, `${REPO}#2`)
    const writes = mocks.github.writes().length
    expect(await pushRelations([String(doc!.key)])).toEqual({ sent: 1, failed: 0 })
    expect(mocks.github.writes()).toHaveLength(writes)
    expect(relation('blocked_by', b)[0]).toMatchObject({ status: 'synced', error: null })
  })
})

describe('criação e exclusão de tarefa', () => {
  it('as dependências existem antes da tarefa e o rollback as remove', async () => {
    const root = await epic('APP-1')
    const first = await task('APP-2', { epicId: root })
    const id = 'f'.repeat(24)
    await assertNewTaskLinks({ epicId: root, blockers: [`task:${first}`] })
    const links = await prepareNewTaskLinks(id, { epicId: root, blockers: [`task:${first}`] }, ACTOR)
    expect(links).toMatchObject({ epicId: root, epicOrder: 1 })
    expect((TaskDependency as unknown as MemoryModel).docs).toHaveLength(1)
    await links.rollback()
    expect((TaskDependency as unknown as MemoryModel).docs).toHaveLength(0)
    await settle()
  })

  it('épico concluído entre a conferência e a gravação: a tarefa nova não entra nele', async () => {
    const root = await epic('APP-1')
    const links = await prepareNewTaskLinks('e'.repeat(24), { epicId: root, blockers: [] }, ACTOR)
    ;(Epic as unknown as MemoryModel).docs[0]!.status = 'concluded'
    const create = vi.fn(async () => null as never)
    await expect(links.save(create)).rejects.toMatchObject({ code: 'EPIC_NOT_ACTIVE' })
    expect(create).not.toHaveBeenCalled()
  })

  it('excluir a bloqueadora não libera a dependente: passa a esperar pela issue', async () => {
    const root = await epic('APP-1')
    const first = await task('APP-2', { epicId: root })
    const second = await task('APP-3', { epicId: root })
    await applyTaskLinks(second, { blockers: [`task:${first}`] }, ACTOR)
    await settle()
    await releaseDeletedTask(taskDoc(first) as never)
    await settle()
    mocks.models.task!.docs.splice(mocks.models.task!.docs.indexOf(taskDoc(first)), 1)
    await expect(assertTaskStartable(second)).rejects.toMatchObject({ code: 'TASK_BLOCKED' })
    expect((await getTaskDependencies(second)).blockers[0]).toMatchObject({ blockerKey: 'issue:o/app#2', satisfied: false })
  })

  it('sem issue, a bloqueadora excluída fica marcada e continua travando', async () => {
    const root = await epic('APP-1')
    const first = await task('APP-2', { epicId: root }, null)
    const second = await task('APP-3', { epicId: root })
    await applyTaskLinks(second, { blockers: [`task:${first}`] }, ACTOR)
    await releaseDeletedTask(taskDoc(first) as never)
    await settle()
    expect((await getTaskDependencies(second)).blockers[0]).toMatchObject({ blockerKey: `deleted:${first}`, reason: 'deleted', satisfied: false })
  })
})
