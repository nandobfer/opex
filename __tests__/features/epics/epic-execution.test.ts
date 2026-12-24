import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemoryModel } from '../../helpers/memory-model'

/** Execução dos épicos (OPE-274) com a fila, o portão e as entregas reais; só a abertura da mesa é simulada. */

const mocks = vi.hoisted(() => ({
  models: {} as Record<string, MemoryModel>,
  pending: [] as Promise<unknown>[],
  audit: vi.fn(),
  publish: vi.fn(),
  start: vi.fn<(centralId: string, taskId: string) => Promise<void>>(),
  resume: vi.fn<(id: string) => Promise<string>>(),
}))

vi.unmock('@/features/epics/server/gate')
vi.unmock('@/features/epics/server/deliveries')
vi.unmock('@/features/epics/server/execution/reconcile')
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.audit, recordAuditStrict: vi.fn(), AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', MOVER: 'MOVER', EXCLUIR: 'EXCLUIR' } }))
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: mocks.publish }))
vi.mock('@/lib/after-response', () => ({ runAfterResponse: (_: string, task: () => Promise<unknown>) => void mocks.pending.push(task()) }))
vi.mock('@/features/agentic/server/settings', () => ({ loadAgenticSettings: async () => ({ settings: { columns: { queue: 'todo', onStart: 'doing', onPr: null, onDone: 'done' } } }) }))
vi.mock('@/features/agentic/server/workflow', () => ({ startWorkbenchFromQueue: mocks.start, startPendingTurn: mocks.resume }))
vi.mock('@/features/github/client', async () => (await import('../../helpers/fake-github')).fakeGithub().clientMock())
vi.mock('@/features/tasks/server/service', () => ({
  TASK_AUDIT_ENTITY: 'Tarefa',
  publishTasksUpdated: vi.fn(),
  moveTask: async (id: string, input: { targetColumn: string }) => {
    mocks.models.task!.docs.find((doc) => String(doc._id) === id)!.columnId = input.targetColumn
    mocks.pending.push(import('@/features/agentic/server/queue').then((queue) => queue.notifyTasksColumnChanged([id])))
  },
}))
vi.mock('@/lib/db/models/EpicExecution', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  const dispatch = memoryModel()
  const create = dispatch.create
  // Índice único parcial: um encaminhamento na fila por tarefa.
  dispatch.create = async (doc) => {
    if (dispatch.docs.some((item) => item.taskId === doc.taskId && item.status === 'queued')) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
    return create(doc)
  }
  mocks.models.dispatch = dispatch
  mocks.models.metric = memoryModel()
  return { EpicDispatch: dispatch, EpicExecutionMetric: mocks.models.metric }
})
vi.mock('@/lib/db/models/DevTask', async () => {
  mocks.models.task = (await import('../../helpers/memory-model')).memoryModel()
  return { DevTask: mocks.models.task }
})
vi.mock('@/lib/db/models/Project', async () => {
  mocks.models.project = (await import('../../helpers/memory-model')).memoryModel()
  return { Project: mocks.models.project }
})
vi.mock('@/lib/db/models/Github', async () => {
  mocks.models.link = (await import('../../helpers/memory-model')).memoryModel()
  return { GithubIssueLink: mocks.models.link }
})
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.central = memoryModel()
  mocks.models.workbench = memoryModel()
  return { AgenticCentral: mocks.models.central, AgenticWorkbench: mocks.models.workbench }
})

import { DomainError } from '@/lib/api/route'
import { Epic, EpicLock, TaskDelivery, TaskDependency, TaskRelationSync } from '@/lib/db/models/Epic'
import { listCentralQueue, notifyTasksColumnChanged, pumpAllCentralQueues } from '@/features/agentic/server/queue'
import { recordWorkbenchMerge } from '@/features/epics/server/deliveries'
import { withStartableTask } from '@/features/epics/server/gate'
import { changeTaskExecution, configureEpicExecution, pauseEpicExecution, resumeEpicExecution, startEpicExecution, startEpicTasks } from '@/features/epics/server/execution/commands'
import { reconcileEpicExecution, reconcileRunningEpics, reconcileTaskEpic } from '@/features/epics/server/execution/reconcile'
import { getEpicExecution } from '@/features/epics/server/execution/view'

const epicModels = [Epic, EpicLock, TaskDelivery, TaskDependency, TaskRelationSync] as unknown as MemoryModel[]
const REPO = 'o/app'
const ACTOR = 'local'
let projectId = ''
let centralId = ''
let epicId = ''

const settle = async () => {
  while (mocks.pending.length) await Promise.all(mocks.pending.splice(0))
}
const taskDoc = (id: string) => mocks.models.task!.docs.find((doc) => String(doc._id) === id)!
const benches = () => mocks.models.workbench!.docs
const benchOf = (id: string) => benches().find((doc) => doc.taskId === id)
const opened = () => benches().map((doc) => String(taskDoc(String(doc.taskId)).code))
const dispatchesOf = (id: string) => mocks.models.dispatch!.docs.filter((doc) => doc.taskId === id)
const kinds = () => mocks.publish.mock.calls.filter(([event]) => event === 'epic-execution-updated').map(([, payload]) => (payload as { kind: string }).kind)

const task = async (code: string, fields: Record<string, unknown> = {}) => {
  const doc = (await mocks.models.task!.create({ code, title: `Tarefa ${code}`, projectId, columnId: 'backlog', order: Number(code.split('-')[1]), kind: 'task', epicId, epicOrder: Number(code.split('-')[1]), archived: false, priority: 'medium', taskType: 'feature', description: null, estimate: null, ...fields })) as unknown as { _id: string }
  return String(doc._id)
}
const depends = (taskId: string, ...blockers: string[]) => Promise.all(blockers.map((id) => (TaskDependency as unknown as MemoryModel).create({ taskId, blockerKey: `task:${id}`, blockerTaskId: id, blockerRepo: null, blockerNumber: null, exception: null })))

/** Mesa criada à mão ou pela fila, sob o portão real. */
const openBench = (taskId: string, origin: 'manual' | 'queue', fields: Record<string, unknown> = {}) =>
  withStartableTask(
    taskId,
    async () => {
      taskDoc(taskId).columnId = 'doing'
      return mocks.models.workbench!.create({ centralId, taskId, taskCode: taskDoc(taskId).code, stage: 'planning', runState: 'running', pendingTurn: null, restart: null, ...fields })
    },
    origin,
  )

/** Mesa em outra etapa, avisando o épico e a fila como o motor faz. */
const stage = async (taskId: string, change: Record<string, unknown>) => {
  Object.assign(benchOf(taskId)!, change)
  await reconcileTaskEpic(taskId)
  await pumpAllCentralQueues()
  await settle()
}

/** Merge comprovado e tarefa na coluna de conclusão. */
const deliver = async (taskId: string, baseRef = 'main') => {
  Object.assign(benchOf(taskId)!, { stage: 'done', runState: 'idle' })
  taskDoc(taskId).columnId = 'done'
  const number = 100 + Number(String(taskDoc(taskId).code).split('-')[1])
  await recordWorkbenchMerge(taskId, { url: `https://github.com/${REPO}/pull/${number}`, number, mergedAt: new Date(), mergeCommitSha: `sha${number}`, baseRef })
  await reconcileTaskEpic(taskId)
  await pumpAllCentralQueues()
  await settle()
}

const automatic = async (maxParallel: number | null = null) => {
  await configureEpicExecution(epicId, { mode: 'automatic', maxParallel }, ACTOR)
  await settle()
  await startEpicExecution(epicId, ACTOR)
  await settle()
}
const setCentral = (config: Record<string, unknown>) => {
  mocks.models.central!.docs[0]!.config = { enabled: true, maxConcurrent: 5, git: { prTargetBranch: 'main' }, columns: { inheritQueue: true, inheritMovement: true, queue: null, onStart: null, onPr: null, onDone: null }, ...config }
}

beforeEach(async () => {
  vi.clearAllMocks()
  mocks.pending.length = 0
  for (const model of [...Object.values(mocks.models), ...epicModels]) model.docs.length = 0
  const project = (await mocks.models.project!.create({ name: 'app', repo: REPO, sigla: 'APP', closedColumnKey: 'done', entryColumnKey: 'backlog' })) as unknown as { _id: string }
  projectId = String(project._id)
  const central = (await mocks.models.central!.create({ projectId, config: {} })) as unknown as { _id: string }
  centralId = String(central._id)
  setCentral({})
  epicId = await task('APP-1', { kind: 'epic', epicId: null, columnId: 'col-epico' })
  taskDoc(epicId).epicId = null
  await (Epic as unknown as MemoryModel).create({ taskId: epicId, color: 'info', icon: 'target', columnKey: 'col-epico', columnName: 'Épico', status: 'active', concludedAt: null })
  mocks.start.mockImplementation(async (_central, taskId) => void (await openBench(taskId, 'queue')))
  mocks.resume.mockImplementation(async (id) => {
    Object.assign(benches().find((doc) => String(doc._id) === id)!, { pendingTurn: null, stage: 'implementing', runState: 'running' })
    return 'started'
  })
})

describe('nada começa sem o gesto do dono', () => {
  it('criar, trocar o modo e ganhar filha nova não abrem mesa nem mexem em cards', async () => {
    const first = await task('APP-2')
    await reconcileEpicExecution(epicId)
    await configureEpicExecution(epicId, { mode: 'automatic', maxParallel: 2 }, ACTOR)
    await settle()
    await task('APP-3')
    await reconcileRunningEpics()
    await settle()
    expect(benches()).toHaveLength(0)
    expect(taskDoc(first).columnId).toBe('backlog')
    expect(await getEpicExecution(epicId)).toMatchObject({ mode: 'automatic', maxParallel: 2, state: 'idle', running: 0, queued: 0 })
  })

  it('iniciar exige o modo Automático e entregas pendentes, e só vale uma vez', async () => {
    await expect(startEpicExecution(epicId, ACTOR)).rejects.toMatchObject({ status: 409 })
    await configureEpicExecution(epicId, { mode: 'automatic' }, ACTOR)
    await expect(startEpicExecution(epicId, ACTOR)).rejects.toThrow('não tem entregas pendentes')
    await task('APP-2')
    await startEpicExecution(epicId, ACTOR)
    await expect(startEpicExecution(epicId, ACTOR)).rejects.toThrow('já está em execução')
  })

  it('no Assistido a entrega liberada só vira aviso', async () => {
    const first = await task('APP-2')
    const second = await task('APP-3')
    await depends(second, first)
    await reconcileEpicExecution(epicId)
    expect(kinds()).toEqual([])
    await openBench(first, 'manual')
    await deliver(first)
    expect(kinds()).toContain('released')
    expect(benchOf(second)).toBeUndefined()
    expect((await getEpicExecution(epicId)).eligible).toEqual([second])
  })
})

describe('execução automática', () => {
  it('dois ramos andam juntos, e a sucessora espera os dois merges na branch de destino', async () => {
    const [a, b, c] = [await task('APP-2'), await task('APP-3'), await task('APP-4')]
    await depends(c, a, b)
    await automatic()
    expect(opened()).toEqual(['APP-2', 'APP-3'])
    await deliver(a)
    expect(benchOf(c)).toBeUndefined()
    // Merge em outra branch não comprova a entrega.
    await deliver(b, 'develop')
    expect(benchOf(c)).toBeUndefined()
    await deliver(b)
    expect(opened()).toEqual(['APP-2', 'APP-3', 'APP-4'])
    await deliver(c)
    expect(await getEpicExecution(epicId)).toMatchObject({ state: 'idle', reason: 'Todas as entregas terminaram' })
    expect(kinds()).toContain('completed')
  })

  it('o limite do épico segura a próxima até uma mesa parar de executar', async () => {
    const [a, b, c] = [await task('APP-2'), await task('APP-3'), await task('APP-4')]
    await automatic(1)
    expect(opened()).toEqual(['APP-2'])
    expect(taskDoc(b).columnId).toBe('backlog')
    // Plano esperando o dono não ocupa posição.
    await stage(a, { stage: 'plan_review', runState: 'idle' })
    expect(opened()).toEqual(['APP-2', 'APP-3'])
    expect(benchOf(c)).toBeUndefined()
  })

  it('a mesa que falhou libera a posição: um ramo não para o outro nem com limite 1', async () => {
    const [a, b, c] = [await task('APP-2'), await task('APP-3'), await task('APP-4')]
    await depends(c, a)
    await automatic(1)
    await stage(a, { runState: 'failed' })
    expect(benchOf(b)).toBeDefined()
    expect(benchOf(c)).toBeUndefined()
  })

  it('a vaga da central continua valendo, e a retomada passa na frente do card do épico', async () => {
    setCentral({ maxConcurrent: 1 })
    const other = await task('APP-90', { epicId: null })
    await openBench(other, 'manual')
    const first = await task('APP-2')
    await automatic(3)
    expect(benchOf(first)).toBeUndefined()
    expect(await listCentralQueue(centralId)).toMatchObject([{ taskId: first, position: 1, hold: null }])
    const waiting = benchOf(other)!
    Object.assign(waiting, { stage: 'plan_review', runState: 'idle', pendingTurn: { kind: 'approve', queuedAt: new Date() } })
    await pumpAllCentralQueues()
    await settle()
    expect(waiting.stage).toBe('implementing')
    expect(benchOf(first)).toBeUndefined()
  })

  it('a mesa aberta à mão conta no limite, mas nunca é recusada por ele nem pela pausa', async () => {
    const [a, b, c] = [await task('APP-2'), await task('APP-3'), await task('APP-4')]
    await automatic(1)
    expect(opened()).toEqual(['APP-2'])
    await openBench(b, 'manual')
    expect(await getEpicExecution(epicId)).toMatchObject({ running: 2 })
    await pauseEpicExecution(epicId, null, ACTOR)
    await openBench(c, 'manual')
    expect(opened()).toEqual(['APP-2', 'APP-3', 'APP-4'])
    expect(a).toBeTruthy()
  })

  it('trocar para outro modo em execução pausa', async () => {
    await task('APP-2')
    await automatic(1)
    expect(await configureEpicExecution(epicId, { mode: 'assisted' }, ACTOR)).toMatchObject({ mode: 'assisted', state: 'paused' })
    await expect(resumeEpicExecution(epicId, ACTOR)).rejects.toThrow('não está no modo Automático')
  })
})

describe('pausa, reinício e concorrência', () => {
  /** Épico com um card encaminhado esperando a vaga da central. */
  const waitingCard = async () => {
    setCentral({ maxConcurrent: 1 })
    const other = await task('APP-90', { epicId: null })
    await openBench(other, 'manual')
    const card = await task('APP-2')
    await automatic()
    return { other, card }
  }

  it('a pausa segura o que já está na fila, sobrevive ao reinício e a retomada solta', async () => {
    const { other, card } = await waitingCard()
    await pauseEpicExecution(epicId, 'revisar o plano', ACTOR)
    benches().splice(benches().findIndex((doc) => doc.taskId === other), 1)
    // Reinício: só o banco sobrevive, e a rotina conferindo tudo não abre nada.
    await reconcileRunningEpics()
    await pumpAllCentralQueues()
    await settle()
    expect(benches()).toHaveLength(0)
    expect(await listCentralQueue(centralId)).toMatchObject([{ taskId: card, position: null, hold: { reason: 'epic_paused' } }])
    await resumeEpicExecution(epicId, ACTOR)
    await settle()
    expect(benchOf(card)).toBeDefined()
    expect(dispatchesOf(card)).toHaveLength(1)
  })

  it('o card segurado não trava os outros da fila, e o que o dono arrastou não obedece ao épico', async () => {
    const { other, card } = await waitingCard()
    await pauseEpicExecution(epicId, null, ACTOR)
    const dragged = await task('APP-5', { columnId: 'todo' })
    benches().splice(benches().findIndex((doc) => doc.taskId === other), 1)
    await pumpAllCentralQueues()
    await settle()
    expect(benchOf(dragged)).toBeDefined()
    expect(benchOf(card)).toBeUndefined()
  })

  it('a pausa que chega antes da criação da mesa vence, mesmo com a fila já no card', async () => {
    const { other, card } = await waitingCard()
    mocks.start.mockImplementationOnce(async (_central, taskId) => {
      await pauseEpicExecution(epicId, null, ACTOR)
      await openBench(taskId, 'queue')
    })
    benches().splice(benches().findIndex((doc) => doc.taskId === other), 1)
    await pumpAllCentralQueues()
    await settle()
    expect(benchOf(card)).toBeUndefined()
    // A recusa esperada não conta como tentativa.
    expect(dispatchesOf(card)).toMatchObject([{ status: 'queued', attempts: 0 }])
  })

  it('evento repetido e reconciliações simultâneas não duplicam encaminhamento nem mesa', async () => {
    const [a, b] = [await task('APP-2'), await task('APP-3')]
    await automatic(2)
    await Promise.all([reconcileEpicExecution(epicId), reconcileEpicExecution(epicId), reconcileRunningEpics(), pumpAllCentralQueues(), pumpAllCentralQueues()])
    await settle()
    expect(opened()).toEqual(['APP-2', 'APP-3'])
    expect([dispatchesOf(a), dispatchesOf(b)].map((list) => list.length)).toEqual([1, 1])
  })

  it('registro gravado sem o card movido (queda no meio) é concluído pela rotina', async () => {
    const card = await task('APP-2')
    await automatic()
    benches().length = 0
    taskDoc(card).columnId = 'backlog'
    Object.assign(dispatchesOf(card)[0]!, { status: 'queued', placedAt: null, placingUntil: null, endedAt: null, workbenchId: null })
    await reconcileRunningEpics()
    await settle()
    expect(benchOf(card)).toBeDefined()
    expect(dispatchesOf(card)).toHaveLength(1)
  })
})

describe('decisões do dono', () => {
  it('o card retirado da fila não volta sozinho; devolver à automação encaminha de novo', async () => {
    setCentral({ maxConcurrent: 1 })
    await openBench(await task('APP-90', { epicId: null }), 'manual')
    const card = await task('APP-2')
    await automatic()
    taskDoc(card).columnId = 'backlog'
    await notifyTasksColumnChanged([card])
    await settle()
    expect(taskDoc(card).columnId).toBe('backlog')
    expect((await getEpicExecution(epicId)).tasks).toMatchObject([{ taskId: card, ineligible: 'withdrawn', dispatch: { status: 'withdrawn' } }])
    await changeTaskExecution(epicId, card, 'return', ACTOR)
    await settle()
    expect(taskDoc(card).columnId).toBe('todo')
  })

  it('"Iniciar disponíveis" vale com o épico parado e recusa a seleção inteira se uma está bloqueada', async () => {
    const [a, b, c] = [await task('APP-2'), await task('APP-3'), await task('APP-4')]
    await depends(c, a)
    await expect(startEpicTasks(epicId, [a, c], ACTOR)).rejects.toMatchObject({ status: 409 })
    expect(mocks.models.dispatch!.docs).toHaveLength(0)
    await startEpicTasks(epicId, [a, b], ACTOR)
    await settle()
    expect(opened()).toEqual(['APP-2', 'APP-3'])
    expect(dispatchesOf(a)).toMatchObject([{ origin: 'selection', status: 'started', runId: null }])
  })

  it('a abertura que falha três vezes para, avisa e volta com "Tentar de novo"', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const card = await task('APP-2')
      mocks.start.mockRejectedValue(new Error('Falha ao criar a mesa'))
      await automatic()
      for (let attempt = 0; attempt < 4; attempt++) {
        vi.setSystemTime(Date.now() + 3_600_000)
        await pumpAllCentralQueues()
        await settle()
      }
      expect(mocks.start).toHaveBeenCalledTimes(3)
      expect(kinds()).toContain('failed')
      expect((await getEpicExecution(epicId)).tasks).toMatchObject([{ ineligible: 'failed', dispatch: { status: 'failed', hold: 'attempts' } }])
      mocks.start.mockImplementation(async (_central, taskId) => void (await openBench(taskId, 'queue')))
      await changeTaskExecution(epicId, card, 'retry', ACTOR)
      await settle()
      expect(benchOf(card)).toBeDefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('indisponibilidade geral da central não gasta as tentativas do card', async () => {
    const card = await task('APP-2')
    mocks.start.mockRejectedValue(new DomainError(503, 'OpenCode indisponível', 'OPENCODE_UNAVAILABLE'))
    await automatic()
    expect(dispatchesOf(card)).toMatchObject([{ status: 'queued', attempts: 0 }])
  })

  it('projeto sem central habilitada não encaminha e mostra o motivo', async () => {
    setCentral({ enabled: false })
    const card = await task('APP-2')
    await automatic()
    expect(taskDoc(card).columnId).toBe('backlog')
    expect((await getEpicExecution(epicId)).tasks).toMatchObject([{ ineligible: 'central_disabled' }])
  })

  it('a telemetria não leva id de tarefa, épico nem commit, e a auditoria registra quem decidiu', async () => {
    const card = await task('APP-2')
    await automatic(2)
    const stored = JSON.stringify(mocks.models.metric!.docs)
    expect(mocks.models.metric!.docs.length).toBeGreaterThan(0)
    for (const secret of [card, epicId, 'APP-2']) expect(stored).not.toContain(secret)
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ userId: ACTOR, entidadeId: epicId, depois: expect.objectContaining({ execucao: 'iniciada', limiteEmParalelo: 2 }) }))
  })
})
