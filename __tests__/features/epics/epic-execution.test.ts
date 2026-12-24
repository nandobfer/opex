import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemoryModel } from '../../helpers/memory-model'

/** Execução dos épicos (OPE-274) com a fila, o portão e as entregas reais; só a abertura da mesa é simulada. */

const mocks = vi.hoisted(() => ({
  models: {} as Record<string, MemoryModel>,
  pending: [] as Promise<unknown>[],
  audit: vi.fn(),
  publish: vi.fn(),
  start: vi.fn<(centralId: string, taskId: string) => Promise<void>>(),
  resume: vi.fn<(id: string) => Promise<string>>(),
  runners: {} as Record<string, () => Promise<unknown>>,
  moves: vi.fn(),
  columns: [] as string[],
  /** Roda quando o servidor consulta o quadro: o dono agindo no meio de uma decisão. */
  onBoard: null as (() => void) | null,
}))

vi.unmock('@/features/epics/server/gate')
vi.unmock('@/features/epics/server/deliveries')
vi.unmock('@/features/epics/server/execution/reconcile')
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.audit, recordAuditStrict: vi.fn(), AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', MOVER: 'MOVER', EXCLUIR: 'EXCLUIR' } }))
vi.mock('@/lib/logger', () => {
  const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
  return { logger, loggerFor: () => logger }
})
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: mocks.publish, publishAppEventStrict: mocks.publish }))
vi.mock('@/lib/after-response', () => ({ runAfterResponse: (_: string, task: () => Promise<unknown>) => void mocks.pending.push(task()) }))
vi.mock('@/features/agentic/server/settings', () => ({ loadAgenticSettings: async () => ({ settings: { columns: { queue: 'todo', onStart: 'doing', onPr: null, onDone: 'done' } } }) }))
vi.mock('@/features/agentic/server/workflow', () => ({ startWorkbenchFromQueue: mocks.start, startPendingTurn: mocks.resume }))
vi.mock('@/features/github/client', async () => (await import('../../helpers/fake-github')).fakeGithub().clientMock())
vi.mock('@/features/tasks/server/columns', async (original) => ({ ...(await original<object>()), getBoard: async () => {
  mocks.onBoard?.()
  return { columns: mocks.columns.map((key) => ({ key, name: key })), layout: mocks.columns }
} }))
vi.mock('@/features/tasks/server/service', async (original) => ({
  ...(await original<typeof import('@/features/tasks/server/service')>()),
  publishTasksUpdated: vi.fn(),
  moveTask: async (id: string, input: { targetColumn: string }, _actor: string, options: { fromColumn?: string } = {}) => {
    const doc = mocks.models.task!.docs.find((item) => String(item._id) === id)!
    if (options.fromColumn && doc.columnId !== options.fromColumn) return null
    mocks.moves(id, input.targetColumn, options)
    doc.columnId = input.targetColumn
    mocks.pending.push(import('@/features/agentic/server/queue').then((queue) => queue.notifyTasksColumnChanged([id])))
  },
}))
vi.mock('@nandobfer/integracoes/crons/server', async (original) => {
  const actual = await original<typeof import('@nandobfer/integracoes/crons/server')>()
  return {
    ...actual,
    cronsServer: (options: Parameters<typeof actual.cronsServer>[0]) => {
      mocks.runners = options!.jobs as unknown as typeof mocks.runners
      return actual.cronsServer(options)
    },
  }
})
vi.mock('@/features/agentic/server/build-queue', () => ({ pumpBuildQueue: vi.fn() }))
vi.mock('@/features/agentic/server/session-cleanup', () => ({ processPendingSessionDeletions: async () => 0 }))
vi.mock('@/features/pr-review/server/session-cleanup', async (original) => Object.fromEntries(Object.keys(await original<object>()).map((name) => [name, async () => 0])))
vi.mock('@/features/refinement/server/session-cleanup', () => ({ processPendingRefinementSessionDeletions: async () => 0 }))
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
  const ledger = memoryModel()
  const createLedger = ledger.create
  ledger.create = async (doc) => {
    if (ledger.docs.some((item) => item._id === doc._id)) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
    return createLedger(doc)
  }
  mocks.models.ledger = ledger
  return { EpicDispatch: dispatch, EpicExecutionMetric: mocks.models.metric, EpicHoldLedger: ledger }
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

import { PATCH as configureRoute } from '@/app/api/epics/[id]/execution/route'
import { POST as pauseRoute } from '@/app/api/epics/[id]/execution/pause/route'
import { POST as resumeRoute } from '@/app/api/epics/[id]/execution/resume/route'
import { POST as selectionRoute } from '@/app/api/epics/[id]/execution/selection/route'
import { POST as startRoute } from '@/app/api/epics/[id]/execution/start/route'
import { POST as taskRoute } from '@/app/api/epics/[id]/execution/tasks/[taskId]/route'
import { DomainError } from '@/lib/api/route'
import { AGENTIC_QUEUE_JOB_ID } from '@/features/integrations/registry/jobs'
import '@/features/integrations/adapters/crons.server'
import { Epic, EpicLock, TaskDelivery, TaskDependency, TaskRelationSync } from '@/lib/db/models/Epic'
import { clearWorkbenchActive, markWorkbenchActive } from '@/features/agentic/server/hub'
import { listCentralQueue, notifyTasksColumnChanged, pumpAllCentralQueues } from '@/features/agentic/server/queue'
import { linkChildren } from '@/features/epics/server/children'
import { recordWorkbenchMerge } from '@/features/epics/server/deliveries'
import { withStartableTask } from '@/features/epics/server/gate'
import { changeTaskExecution, configureEpicExecution, pauseEpicExecution, resumeEpicExecution, startEpicExecution, startEpicTasks } from '@/features/epics/server/execution/commands'
import { reconcileEpicExecution, reconcileRunningEpics, reconcileTaskEpic } from '@/features/epics/server/execution/reconcile'
import { DRAIN_BUDGET_MS, drainHoldCounts, HOLD_COUNTS_MAX, readHolds, saveHolds } from '@/features/epics/server/execution/holds'
import { executionMetricKey } from '@/features/epics/server/execution/telemetry'
import { getEpicExecution } from '@/features/epics/server/execution/view'
import { epicTools } from '@/features/opex-agent/server/tools/epics'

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
  mocks.columns = ['backlog', 'todo', 'doing', 'done', 'col-epico']
  mocks.onBoard = null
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

describe('vagas por central', () => {
  it('desconta as mesas que ocupam vaga e quem já está na fila', async () => {
    setCentral({ maxConcurrent: 3 })
    await openBench(await task('APP-90', { epicId: null }), 'manual')
    expect((await getEpicExecution(epicId)).centrals).toEqual([])
    await task('APP-2')
    await task('APP-91', { epicId: null, columnId: 'todo' })
    expect((await getEpicExecution(epicId)).centrals).toEqual([{ projectId, limit: 3, free: 1 }])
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

/** PR mesclado fora da mesa: só a prova entra no banco, sem evento (o processo caiu antes do aviso). */
const mergeOutside = (taskId: string, number = 300) =>
  (TaskDelivery as unknown as MemoryModel).create({
    key: `task:${taskId}`,
    prs: [{ repo: REPO, number, url: `https://github.com/${REPO}/pull/${number}`, title: '', state: 'merged', baseRef: 'main', mergeSha: `sha${number}`, mergedAt: new Date(), via: 'closes' }],
    defaultBranch: 'main',
    issueState: null,
    issueStateReason: null,
    checkedAt: new Date(),
    error: null,
  })

describe('encaminhamento que perdeu o sentido', () => {
  /** Vaga ocupada por outra tarefa: o card encaminhado fica esperando na fila. */
  const occupied = async (projectFields: Record<string, unknown> = {}) => {
    setCentral({ maxConcurrent: 1 })
    const other = await task('APP-90', { epicId: null, ...projectFields })
    await openBench(other, 'manual')
    return () => benches().splice(benches().findIndex((doc) => doc.taskId === other), 1)
  }
  it('entrega comprovada enquanto esperava a vaga não abre mesa, e o card sai da fila sem reabrir a issue', async () => {
    const release = await occupied()
    const [card, next] = [await task('APP-2'), await task('APP-3')]
    await automatic(1)
    expect(taskDoc(card).columnId).toBe('todo')
    await mergeOutside(card)
    release()
    // A fila chega antes da reconciliação: a prova é conferida na hora de abrir.
    await expect(openBench(card, 'queue')).rejects.toMatchObject({ status: 409 })
    await pumpAllCentralQueues()
    await settle()
    expect(benchOf(card)).toBeUndefined()
    await reconcileRunningEpics()
    await settle()
    expect(taskDoc(card).columnId).toBe('backlog')
    expect(mocks.moves).toHaveBeenCalledWith(card, 'backlog', { syncIssue: false, fromColumn: 'todo' })
    expect(dispatchesOf(card)).toMatchObject([{ status: 'cancelled', reason: 'finished' }])
    expect(benchOf(next)).toBeDefined()
  })

  it('o card que o dono move durante a devolução fica onde ele deixou, e só o registro termina', async () => {
    await occupied()
    const card = await task('APP-2')
    await automatic()
    await mergeOutside(card)
    mocks.moves.mockClear()
    mocks.onBoard = () => void (taskDoc(card).columnId = 'done')
    await reconcileRunningEpics()
    await settle()
    expect(taskDoc(card).columnId).toBe('done')
    expect(mocks.moves).not.toHaveBeenCalled()
    expect(dispatchesOf(card)).toMatchObject([{ status: 'cancelled', reason: 'finished' }])
  })

  it('sem a coluna de origem o card vai para a de entrada; sem nenhuma, continua retido', async () => {
    await occupied()
    const card = await task('APP-2', { columnId: 'doing' })
    await automatic()
    await mergeOutside(card)
    mocks.columns = ['todo']
    await reconcileEpicExecution(epicId)
    expect(taskDoc(card).columnId).toBe('todo')
    expect(await listCentralQueue(centralId)).toMatchObject([{ taskId: card, position: null, hold: { reason: 'finished' } }])
    mocks.columns = ['todo', 'backlog']
    await reconcileEpicExecution(epicId)
    expect(taskDoc(card).columnId).toBe('backlog')
  })

  it('o card de uma central desativada não reserva o limite do épico', async () => {
    await occupied()
    const card = await task('APP-2')
    const second = (await mocks.models.project!.create({ name: 'outro', repo: 'o/outro', sigla: 'OUT', closedColumnKey: 'done', entryColumnKey: 'backlog' })) as unknown as { _id: string }
    const free = await task('APP-3', { projectId: String(second._id) })
    await mocks.models.central!.create({ projectId: String(second._id), config: { ...(mocks.models.central!.docs[0]!.config as object), maxConcurrent: 5 } })
    await automatic(1)
    expect(taskDoc(card).columnId).toBe('todo')
    expect(taskDoc(free).columnId).toBe('backlog')
    setCentral({ enabled: false })
    await reconcileEpicExecution(epicId)
    expect(taskDoc(free).columnId).toBe('todo')
    expect((await getEpicExecution(epicId)).tasks.find((item) => item.taskId === card)).toMatchObject({ ineligible: 'central_disabled', dispatch: { status: 'queued' } })
  })

  it('pendência de um ciclo encerrado não abre mesa no ciclo novo, nem antes da limpeza', async () => {
    const release = await occupied()
    const card = await task('APP-2')
    await startEpicTasks(epicId, [card], ACTOR)
    await settle()
    expect(dispatchesOf(card)).toMatchObject([{ status: 'queued', cycle: 1 }])
    // Arquivado e retomado com o Opex caindo antes da limpeza.
    const epic = (Epic as unknown as MemoryModel).docs[0]!
    epic.cycles = [
      { number: 1, startedAt: new Date(), endedAt: new Date(), by: ACTOR, reason: null, deliveredTaskIds: [] },
      { number: 2, startedAt: new Date(), endedAt: null, by: ACTOR, reason: null, deliveredTaskIds: [] },
    ]
    release()
    await expect(openBench(card, 'queue')).rejects.toMatchObject({ status: 409 })
    await pumpAllCentralQueues()
    await reconcileRunningEpics()
    await settle()
    expect(benches()).toHaveLength(0)
    expect(taskDoc(card).columnId).toBe('backlog')
    expect(dispatchesOf(card)).toMatchObject([{ status: 'cancelled', reason: 'epic_closed' }])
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
    vi.stubEnv('APP_VERSION', '0.1.0')
    vi.stubEnv('APP_BUILD_ID', '0.1.0-build7')
    vi.stubEnv('OPEX_IMAGE', `opex:${'a'.repeat(40)}`)
    const card = await task('APP-2')
    await automatic(2)
    vi.unstubAllEnvs()
    const stored = JSON.stringify(mocks.models.metric!.docs)
    expect(mocks.models.metric!.docs.length).toBeGreaterThan(0)
    for (const secret of [card, epicId, 'APP-2']) expect(stored).not.toContain(secret)
    expect(mocks.models.metric!.docs.every((doc) => doc.version === '0.1.0-build7')).toBe(true)
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ userId: ACTOR, entidadeId: epicId, depois: expect.objectContaining({ execucao: 'iniciada', limiteEmParalelo: 2 }) }))
  })
})

describe('telemetria das esperas', () => {
  const counted = (event: string, reason: string) => mocks.models.metric!.docs.filter((doc) => doc.event === event && doc.reason === reason).reduce((sum, doc) => ({ count: sum.count + Number(doc.count), totalMs: sum.totalMs + Number(doc.totalMs) }), { count: 0, totalMs: 0 })

  it('cada espera conta uma vez, com a duração quando termina', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const [a, b] = [await task('APP-2'), await task('APP-3')]
      await depends(b, a)
      await automatic()
      await reconcileEpicExecution(epicId)
      await reconcileEpicExecution(epicId)
      await drainHoldCounts()
      expect(counted('held', 'dependency')).toEqual({ count: 1, totalMs: 0 })
      vi.setSystemTime(Date.now() + 120_000)
      await deliver(a)
      await drainHoldCounts()
      expect(counted('unheld', 'dependency').count).toBe(1)
      expect(counted('unheld', 'dependency').totalMs).toBeGreaterThanOrEqual(120_000)
    } finally {
      vi.useRealTimers()
    }
  })

  it('falta de vaga na central e de posição no épico contam separadas, cada uma com a sua duração', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      setCentral({ maxConcurrent: 1 })
      const other = await task('APP-90', { epicId: null })
      await openBench(other, 'manual')
      const [a, b] = [await task('APP-2'), await task('APP-3')]
      await automatic(1)
      await reconcileRunningEpics()
      expect([taskDoc(a).columnId, taskDoc(b).columnId]).toEqual(['todo', 'backlog'])
      await drainHoldCounts()
      expect(counted('held', 'central_slots')).toEqual({ count: 1, totalMs: 0 })
      expect(counted('held', 'epic_limit')).toEqual({ count: 1, totalMs: 0 })
      vi.setSystemTime(Date.now() + 3_600_000)
      benches().splice(benches().findIndex((doc) => doc.taskId === other), 1)
      await pumpAllCentralQueues()
      await reconcileRunningEpics()
      await settle()
      expect(benchOf(a)).toBeDefined()
      await drainHoldCounts()
      expect(counted('unheld', 'central_slots').count).toBe(1)
      expect(counted('unheld', 'central_slots').totalMs).toBeGreaterThanOrEqual(3_600_000)
      // A outra continua esperando a posição do épico, na mesma contagem.
      expect(counted('unheld', 'epic_limit').count).toBe(0)
      vi.setSystemTime(Date.now() + 3_600_000)
      await stage(a, { stage: 'plan_review', runState: 'idle' })
      expect(benchOf(b)).toBeDefined()
      await drainHoldCounts()
      expect(counted('held', 'epic_limit').count).toBe(1)
      expect(counted('unheld', 'epic_limit').count).toBe(1)
      expect(counted('unheld', 'epic_limit').totalMs).toBeGreaterThanOrEqual(7_200_000)
    } finally {
      vi.useRealTimers()
    }
  })

  describe('registro das esperas', () => {
    const MINUTE = 60_000
    const HOUR = 60 * MINUTE
    type Ledger = { _id: string; holds: Record<string, { reason: string }>; counts: { count: number; durationMs: number; sealed: boolean }[] }
    const ledgers = () => mocks.models.ledger!.docs as unknown as Ledger[]
    const ledger = () => ledgers().find((doc) => doc._id === epicId)!
    const state = () => ((Epic as unknown as MemoryModel).docs[0]!.execution as { state: string }).state
    const routine = async () => {
      await mocks.runners[AGENTIC_QUEUE_JOB_ID]!()
      await settle()
    }
    const metricsDown = (only = '') => {
      const write = mocks.models.metric!.updateOne
      return vi.spyOn(mocks.models.metric!, 'updateOne').mockImplementation(async (filter, update, options) => {
        if (String(filter._id).includes(only)) throw new Error('escrita recusada')
        return write(filter, update, options)
      })
    }
    /** Uma entrega sem vaga na central, já observada. */
    const waitForSlot = async () => {
      setCentral({ maxConcurrent: 1 })
      await openBench(await task('APP-90', { epicId: null }), 'manual')
      const id = await task('APP-2')
      await automatic()
      expect(ledger().holds).toMatchObject({ [id]: { reason: 'central_slots' } })
      return id
    }
    /** A mesma entrega espera ora por vaga na central, ora pela central desativada. */
    const alternate = async (times: number, step = MINUTE, after: () => Promise<void> = async () => undefined) => {
      for (let i = 1; i <= times; i += 1) {
        vi.setSystemTime(Date.now() + step)
        setCentral({ maxConcurrent: 1, enabled: i % 2 === 0 })
        await reconcileEpicExecution(epicId)
        await after()
      }
      await settle()
    }
    /** Uma entrega sem vaga na central e outra sem posição no épico; uma hora depois, as duas esperas acabam juntas. */
    const releaseBoth = async () => {
      setCentral({ maxConcurrent: 1 })
      await openBench(await task('APP-90', { epicId: null }), 'manual')
      await task('APP-2')
      await task('APP-3')
      await automatic(1)
      vi.setSystemTime(Date.now() + HOUR)
      setCentral({ maxConcurrent: 5 })
      await configureEpicExecution(epicId, { maxParallel: 2 }, ACTOR)
      await settle()
      expect(ledger().holds).toEqual({})
    }
    const expectOnce = () => {
      for (const reason of ['central_slots', 'epic_limit']) {
        expect(counted('held', reason)).toEqual({ count: 1, totalMs: 0 })
        expect(counted('unheld', reason)).toEqual({ count: 1, totalMs: HOUR })
      }
    }

    beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }))
    afterEach(() => {
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
      vi.useRealTimers()
    })

    it('queda antes dos contadores: a rotina recupera as duas durações, sem esticar nem repetir', async () => {
      await releaseBoth()
      const down = metricsDown()
      await routine()
      expect(counted('unheld', 'central_slots').count + counted('unheld', 'epic_limit').count).toBe(0)
      down.mockRestore()
      vi.setSystemTime(Date.now() + 5_400_000)
      await routine()
      expectOnce()
      expect(ledger().counts).toEqual([])
      await routine()
      expectOnce()
    })

    it('queda depois dos contadores: a repetição não soma de novo, nem em outra hora e com outro deploy', async () => {
      await releaseBoth()
      const write = mocks.models.ledger!.updateOne
      const down = vi.spyOn(mocks.models.ledger!, 'updateOne').mockImplementation(async (filter, update, options) => {
        if (update.$pull) throw new Error('processo encerrado')
        return write(filter, update, options)
      })
      await routine()
      expectOnce()
      expect(ledger().counts).not.toEqual([])
      down.mockRestore()
      vi.setSystemTime(Date.now() + 5_400_000)
      vi.stubEnv('APP_VERSION', '9.9.9')
      await routine()
      expectOnce()
      expect(ledger().counts).toEqual([])
    })

    it('épico já encerrado: a rotina termina e conta a espera que ficou aberta', async () => {
      const [a, b] = [await task('APP-2'), await task('APP-3')]
      await depends(b, a)
      await automatic()
      expect(Object.keys(ledger().holds)).toEqual([b])
      vi.setSystemTime(Date.now() + HOUR)
      // Arquivado, e o processo caiu antes da reconciliação.
      const epic = (Epic as unknown as MemoryModel).docs[0]!
      Object.assign(epic, { status: 'archived', execution: { ...(epic.execution as object), state: 'idle', runId: null } })
      await routine()
      expect(counted('unheld', 'dependency')).toEqual({ count: 1, totalMs: HOUR })
      expect(ledger()).toMatchObject({ holds: {}, counts: [] })
    })

    it('épico excluído: a espera aberta sai da rotina', async () => {
      await waitForSlot()
      ;(Epic as unknown as MemoryModel).docs.length = 0
      await routine()
      expect(ledger()).toMatchObject({ holds: {}, waiting: 0 })
    })

    it('a pausa confirmada com a gravação da espera pendente não é desfeita, e nada abre', async () => {
      const id = await waitForSlot()
      const write = mocks.models.ledger!.updateOne
      let release = () => {}
      let started = () => {}
      const writing = new Promise<void>((resolve) => (started = resolve))
      const slow = vi.spyOn(mocks.models.ledger!, 'updateOne').mockImplementation(async (filter, update, options) => {
        started()
        await new Promise<void>((resolve) => (release = resolve))
        return write(filter, update, options)
      })
      setCentral({ maxConcurrent: 1, enabled: false })
      const reconciling = reconcileEpicExecution(epicId)
      await writing
      // A trava já está livre: a pausa não espera a telemetria, nem quando o prazo da trava teria passado.
      expect(await pauseEpicExecution(epicId, null, ACTOR)).toMatchObject({ state: 'paused' })
      vi.setSystemTime(Date.now() + 30_000)
      slow.mockRestore()
      release()
      await reconciling
      await settle()
      expect(state()).toBe('paused')
      setCentral({ maxConcurrent: 5 })
      await routine()
      expect(benchOf(id)).toBeUndefined()
      expect(state()).toBe('paused')
    })

    it('as filas e as retomadas não esperam a soma, que respeita o prazo e termina nas passadas seguintes', async () => {
      const metric = (reason: 'retry' | 'epic_limit', hour: number) => executionMetricKey({ mode: 'automatic', event: 'held', reason }, new Date(Date.now() + hour * HOUR))
      for (let i = 0; i < 20; i += 1) await saveHolds(`outro-${i}`, await readHolds(`outro-${i}`), {}, [0, 1, 2].map((hour) => ({ metric: metric('retry', hour), count: 1, durationMs: 0 })))
      const other = await task('APP-90', { epicId: null })
      await openBench(other, 'manual', { stage: 'plan_review', runState: 'idle', pendingTurn: { kind: 'implement', queuedAt: new Date() } })
      const order: string[] = []
      mocks.resume.mockImplementation(async (id) => {
        order.push('retomada')
        Object.assign(benches().find((doc) => String(doc._id) === id)!, { pendingTurn: null, stage: 'implementing', runState: 'running' })
        return 'started'
      })
      const write = mocks.models.metric!.updateOne
      vi.spyOn(mocks.models.metric!, 'updateOne').mockImplementation(async (filter, update, options) => {
        order.push('contador')
        vi.setSystemTime(Date.now() + 500)
        return write(filter, update, options)
      })
      await routine()
      expect(order[0]).toBe('retomada')
      const writes = order.filter((item) => item === 'contador').length
      expect(writes).toBeGreaterThan(0)
      // Duas gravações por contagem: a que começou antes do prazo termina.
      expect(writes * 500).toBeLessThanOrEqual(DRAIN_BUDGET_MS + 1_000)
      expect(counted('held', 'retry').count).toBeLessThan(60)
      for (let i = 0; i < 20; i += 1) await routine()
      expect(counted('held', 'retry').count).toBe(60)
    })

    it('passado o prazo, a soma para no meio de um registro e nem mexe nos seguintes', async () => {
      const metric = (hour: number) => executionMetricKey({ mode: 'automatic', event: 'held', reason: 'retry' }, new Date(Date.now() + hour * HOUR))
      for (const id of ['primeiro', 'segundo']) {
        await saveHolds(id, await readHolds(id), {}, Array.from({ length: 30 }, (_, hour) => ({ metric: metric(hour), count: 1, durationMs: 0 })))
        vi.setSystemTime(Date.now() + 1)
      }
      const write = mocks.models.metric!.updateOne
      const writes = vi.spyOn(mocks.models.metric!, 'updateOne').mockImplementation(async (filter, update, options) => {
        vi.setSystemTime(Date.now() + 500)
        return write(filter, update, options)
      })
      await drainHoldCounts()
      expect(writes).toHaveBeenCalledTimes(DRAIN_BUDGET_MS / 500)
      const [first, second] = ['primeiro', 'segundo'].map((id) => ledgers().find((doc) => doc._id === id)!)
      expect(first!.counts).toHaveLength(25)
      expect(second!.counts.some((item) => item.sealed)).toBe(false)
    })

    it('a mudança recusada pelo banco não se perde quando a espera volta ao motivo anterior', async () => {
      const id = await waitForSlot()
      await alternate(198)
      const write = mocks.models.ledger!.updateOne
      const refused = vi.spyOn(mocks.models.ledger!, 'updateOne').mockRejectedValue(new Error('escrita recusada'))
      vi.setSystemTime(Date.now() + MINUTE)
      setCentral({ maxConcurrent: 1, enabled: false })
      await reconcileEpicExecution(epicId)
      expect(refused).toHaveBeenCalled()
      expect(ledger().holds[id]).toMatchObject({ reason: 'central_slots' })
      refused.mockRestore()
      expect(mocks.models.ledger!.updateOne).toBe(write)
      // A central volta, ainda sem vaga: o mesmo motivo que está gravado.
      vi.setSystemTime(Date.now() + 10 * MINUTE)
      setCentral({ maxConcurrent: 1 })
      await reconcileEpicExecution(epicId)
      await drainHoldCounts()
      expect(counted('held', 'central_disabled').count).toBe(100)
      expect(counted('unheld', 'central_disabled')).toEqual({ count: 100, totalMs: 109 * MINUTE })
      expect(counted('held', 'central_slots').count).toBe(101)
      expect(counted('unheld', 'central_slots')).toEqual({ count: 100, totalMs: 100 * MINUTE })
    })

    it('a mudança recusada pelo banco entra na passada seguinte mesmo que a espera continue igual', async () => {
      const id = await waitForSlot()
      const refused = vi.spyOn(mocks.models.ledger!, 'updateOne').mockRejectedValue(new Error('escrita recusada'))
      vi.setSystemTime(Date.now() + MINUTE)
      setCentral({ maxConcurrent: 1, enabled: false })
      await reconcileEpicExecution(epicId)
      refused.mockRestore()
      vi.setSystemTime(Date.now() + 10 * MINUTE)
      await reconcileEpicExecution(epicId)
      expect(ledger().holds[id]).toMatchObject({ reason: 'central_disabled' })
      await drainHoldCounts()
      expect(counted('held', 'central_disabled').count).toBe(1)
      expect(counted('unheld', 'central_slots')).toEqual({ count: 1, totalMs: MINUTE })
    })

    it('sem conseguir ler nem gravar as esperas, os cards andam', async () => {
      await waitForSlot()
      vi.spyOn(mocks.models.ledger!, 'findById').mockImplementation(() => {
        throw new Error('fora do ar')
      })
      vi.spyOn(mocks.models.ledger!, 'distinct').mockRejectedValue(new Error('fora do ar'))
      const next = await task('APP-3')
      setCentral({ maxConcurrent: 5 })
      await routine()
      expect(mocks.moves).toHaveBeenCalledWith(next, 'todo', expect.anything())
      expect(benchOf(next)).toBeDefined()
    })

    it('contadores fora do ar por muitas horas: o registro não cresce sem limite e nada se perde na volta', async () => {
      const down = metricsDown()
      await waitForSlot()
      await alternate(250, HOUR, async () => {
        await drainHoldCounts()
        expect(ledger().counts.length).toBeLessThanOrEqual(HOLD_COUNTS_MAX + 4)
      })
      expect(mocks.models.metric!.docs).toEqual([])
      down.mockRestore()
      for (let i = 0; i < 5; i += 1) await drainHoldCounts()
      expect(ledger().counts).toEqual([])
      expect(counted('held', 'central_slots').count).toBe(126)
      expect(counted('held', 'central_disabled').count).toBe(125)
      expect(counted('unheld', 'central_slots')).toEqual({ count: 125, totalMs: 125 * HOUR })
      expect(counted('unheld', 'central_disabled')).toEqual({ count: 125, totalMs: 125 * HOUR })
    })

    it('um contador que recusa não segura os outros, e o que chega depois não altera o que já foi enviado', async () => {
      const down = metricsDown('|held|central_slots')
      await waitForSlot()
      await alternate(2)
      await drainHoldCounts()
      expect(counted('unheld', 'central_slots').count).toBe(1)
      expect(counted('held', 'central_disabled').count).toBe(1)
      await alternate(2)
      await drainHoldCounts()
      expect(ledger().counts.map(({ count, sealed }) => ({ count, sealed }))).toEqual([{ count: 2, sealed: true }, { count: 1, sealed: false }])
      down.mockRestore()
      await drainHoldCounts()
      await drainHoldCounts()
      expect(counted('held', 'central_slots').count).toBe(3)
      expect(ledger().counts).toEqual([])
    })

    it('dois processos observando a mesma mudança: só a primeira vale', async () => {
      const change = { metric: executionMetricKey({ mode: 'automatic', event: 'held', reason: 'retry' }), count: 1, durationMs: 0 }
      const from = await readHolds(epicId)
      expect(await saveHolds(epicId, from, {}, [change])).toBe(true)
      expect(await saveHolds(epicId, from, {}, [change])).toBe(false)
      const next = await readHolds(epicId)
      expect(next.base).not.toBe(from.base)
      // A soma no meio não invalida a observação.
      await drainHoldCounts()
      expect(await saveHolds(epicId, next, {}, [change])).toBe(true)
      await drainHoldCounts()
      expect(counted('held', 'retry').count).toBe(2)
    })

    it('a soma que entra durante a gravação da espera não é desfeita', async () => {
      const change = { metric: executionMetricKey({ mode: 'automatic', event: 'held', reason: 'retry' }), count: 1, durationMs: 0 }
      await saveHolds(epicId, await readHolds(epicId), {}, [change])
      const from = await readHolds(epicId)
      const write = mocks.models.ledger!.updateOne
      vi.spyOn(mocks.models.ledger!, 'updateOne').mockImplementationOnce(async (filter, update, options) => {
        await drainHoldCounts()
        return write(filter, update, options)
      })
      expect(await saveHolds(epicId, from, {}, [change])).toBe(true)
      expect(ledger().counts).toHaveLength(1)
      await drainHoldCounts()
      expect(counted('held', 'retry').count).toBe(2)
    })
  })

  it('com vaga e posição livres, passar pela fila não conta como espera', async () => {
    await task('APP-2')
    await automatic(2)
    expect(opened()).toEqual(['APP-2'])
    expect(mocks.models.metric!.docs.filter((doc) => doc.event === 'held')).toEqual([])
  })

  it('pausa e central desativada entram com a própria categoria', async () => {
    setCentral({ maxConcurrent: 1 })
    await openBench(await task('APP-90', { epicId: null }), 'manual')
    await task('APP-2')
    await automatic()
    await pauseEpicExecution(epicId, null, ACTOR)
    await settle()
    await reconcileEpicExecution(epicId)
    setCentral({ enabled: false })
    await reconcileEpicExecution(epicId)
    await drainHoldCounts()
    expect(counted('held', 'epic_paused').count).toBe(1)
    expect(counted('unheld', 'epic_paused').count).toBe(1)
    expect(counted('held', 'central_disabled').count).toBe(1)
  })
})

describe('pontos de entrada', () => {
  type Route = (req: NextRequest, context: { params: Promise<never> }) => Promise<Response>
  /** Chamada da tela pela rota real. */
  const call = async (route: unknown, body: unknown = {}, params: Record<string, string> = {}, method = 'POST') => {
    const request = new NextRequest('http://localhost/api/epics', { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
    const response = await (route as Route)(request, { params: Promise.resolve({ id: epicId, ...params }) as Promise<never> })
    await settle()
    return { status: response.status, data: ((await response.json()) as { data?: Record<string, unknown> }).data }
  }
  /** Chamada do agente pela ferramenta real, com o código da tarefa. */
  const run = async (name: string, input: Record<string, unknown> = {}) => {
    const tool = epicTools.find((item) => item.name === name)!
    const result = await tool.execute(tool.input.parse({ epic: 'APP-1', ...input }) as never, { sessionId: 's1', actorId: ACTOR } as never)
    await settle()
    return result
  }

  it('agente: diz o que espera o dono, com o tipo da pendência e o link da ação', async () => {
    const [plan, question, pr] = [await task('APP-2'), await task('APP-3'), await task('APP-4')]
    for (const id of [plan, question, pr]) await openBench(id, 'manual')
    Object.assign(benchOf(plan)!, { stage: 'plan_review', runState: 'idle' })
    // O agente perguntou e o turno continua vivo, à espera da resposta.
    Object.assign(benchOf(question)!, { stage: 'planning', runState: 'running', pendingForms: [{ id: 'r1' }] })
    const turn = new AbortController()
    markWorkbenchActive(String(benchOf(question)!._id), turn)
    Object.assign(benchOf(pr)!, { stage: 'pr_open', runState: 'idle', pr: { url: `https://github.com/${REPO}/pull/9`, number: 9, state: 'open' } })
    const { needsOwner } = (await run('get_epic_execution')) as { needsOwner: { task: string; kind: string; link?: string }[] }
    expect(needsOwner).toMatchObject([
      { task: 'APP-3', kind: 'question', what: 'Pergunta do agente', action: 'Abrir a mesa' },
      { task: 'APP-2', kind: 'plan', what: 'Plano para aprovar', action: 'Abrir a mesa' },
      { task: 'APP-4', kind: 'pr', action: 'Abrir o PR', link: `https://github.com/${REPO}/pull/9` },
    ])
    expect(needsOwner[1]!.link).toContain(plan)
    clearWorkbenchActive(String(benchOf(question)!._id), turn)
  })

  it('tela: configurar, iniciar, pausar e retomar', async () => {
    const [a, b] = [await task('APP-2'), await task('APP-3')]
    expect((await call(configureRoute, { mode: 'automatic', maxParallel: 1 }, {}, 'PATCH')).data).toMatchObject({ state: 'idle', maxParallel: 1 })
    expect((await call(configureRoute, { maxParallel: 0 }, {}, 'PATCH')).status).toBe(400)
    expect(benches()).toHaveLength(0)
    expect((await call(startRoute)).status).toBe(200)
    expect(opened()).toEqual(['APP-2'])
    expect((await call(pauseRoute, { reason: 'revisar' })).data).toMatchObject({ state: 'paused', reason: 'revisar' })
    await stage(a, { stage: 'plan_review', runState: 'idle' })
    expect(benchOf(b)).toBeUndefined()
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ userId: ACTOR, depois: expect.objectContaining({ execucao: 'pausada', motivo: 'revisar', origem: 'tela' }) }))
    expect((await call(resumeRoute)).data).toMatchObject({ state: 'running' })
    expect(opened()).toEqual(['APP-2', 'APP-3'])
  })

  it('tela: iniciar as escolhidas e devolver a retirada à automação', async () => {
    const [a, b] = [await task('APP-2'), await task('APP-3')]
    expect((await call(selectionRoute, { taskIds: [a] })).status).toBe(200)
    expect(opened()).toEqual(['APP-2'])
    setCentral({ maxConcurrent: 1 })
    await automatic()
    taskDoc(b).columnId = 'backlog'
    await notifyTasksColumnChanged([b])
    await settle()
    expect((await getEpicExecution(epicId)).tasks.find((item) => item.taskId === b)).toMatchObject({ ineligible: 'withdrawn' })
    expect((await call(taskRoute, { action: 'return' }, { taskId: b })).status).toBe(200)
    expect(taskDoc(b).columnId).toBe('todo')
  })

  it('agente: as ferramentas usam a mesma elegibilidade, o mesmo limite e a mesma pausa', async () => {
    const [a, b, c] = [await task('APP-2'), await task('APP-3'), await task('APP-4')]
    await depends(c, a)
    await expect(run('start_epic_tasks', { tasks: ['APP-4'] })).rejects.toMatchObject({ status: 409 })
    await run('configure_epic_execution', { mode: 'automatic', maxParallel: 1 })
    expect(benches()).toHaveLength(0)
    await run('start_epic_execution')
    expect(opened()).toEqual(['APP-2'])
    await run('pause_epic_execution', { reason: 'revisar' })
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ userId: ACTOR, depois: expect.objectContaining({ execucao: 'pausada', motivo: 'revisar', origem: 'agente' }) }))
    await stage(a, { stage: 'plan_review', runState: 'idle' })
    expect(benchOf(b)).toBeUndefined()
    await run('resume_epic_execution')
    expect(opened()).toEqual(['APP-2', 'APP-3'])
  })

  it('rotina: depois de um reinício, a verificação de minuto encaminha o que o evento perdido deixou parado', async () => {
    const [a, b] = [await task('APP-2'), await task('APP-3')]
    await automatic(1)
    // A mesa parou de executar, e o processo caiu antes de avisar o épico.
    Object.assign(benchOf(a)!, { stage: 'plan_review', runState: 'idle' })
    expect(benchOf(b)).toBeUndefined()
    await mocks.runners[AGENTIC_QUEUE_JOB_ID]!()
    await settle()
    expect(benchOf(b)).toBeDefined()
  })

  it('rotina: o aviso de entrega liberada no Assistido também se recupera do evento perdido', async () => {
    const [a, b] = [await task('APP-2'), await task('APP-3')]
    await depends(b, a)
    await reconcileEpicExecution(epicId)
    await openBench(a, 'manual')
    await deliver(a)
    // Segunda sucessora: a prova entrou, e o processo caiu antes do aviso.
    const c = await task('APP-4')
    await depends(c, b)
    await reconcileEpicExecution(epicId)
    mocks.publish.mockClear()
    taskDoc(b).columnId = 'done'
    await mergeOutside(b, 301)
    await mocks.runners[AGENTIC_QUEUE_JOB_ID]!()
    await settle()
    expect(kinds()).toEqual(['released'])
    expect((await getEpicExecution(epicId)).eligible).toEqual([c])
  })

  it('rotina: o Opex que cai entre gravar a liberação e avisar repete o aviso, com a mesma chave e uma vez só', async () => {
    const [a, b] = [await task('APP-2'), await task('APP-3')]
    await depends(b, a)
    await reconcileEpicExecution(epicId)
    taskDoc(a).columnId = 'done'
    await mergeOutside(a, 302)
    const released = () => mocks.publish.mock.calls.filter(([, payload]) => (payload as { kind?: string }).kind === 'released').map(([, payload]) => (payload as { key: string }).key)
    const stored = () => (Epic as unknown as MemoryModel).docs[0]!.execution as { suggestedTaskIds: string[]; releaseNotice: unknown }
    mocks.publish.mockRejectedValueOnce(new Error('processo encerrado'))
    await reconcileEpicExecution(epicId)
    expect(stored()).toMatchObject({ suggestedTaskIds: [b], releaseNotice: { taskIds: [b] } })
    await mocks.runners[AGENTIC_QUEUE_JOB_ID]!()
    await settle()
    expect(released()).toHaveLength(2)
    expect(new Set(released()).size).toBe(1)
    expect(stored().releaseNotice).toBeNull()
    await mocks.runners[AGENTIC_QUEUE_JOB_ID]!()
    await settle()
    expect(released()).toHaveLength(2)
    expect(mocks.models.metric!.docs.filter((doc) => doc.event === 'released')).toMatchObject([{ count: 1 }])
  })

  it('rotina: o aviso pendente perde o sentido se a entrega já foi iniciada', async () => {
    const [a, b] = [await task('APP-2'), await task('APP-3')]
    await depends(b, a)
    await reconcileEpicExecution(epicId)
    taskDoc(a).columnId = 'done'
    await mergeOutside(a, 303)
    mocks.publish.mockRejectedValueOnce(new Error('processo encerrado'))
    await reconcileEpicExecution(epicId)
    await openBench(b, 'manual')
    mocks.publish.mockClear()
    await mocks.runners[AGENTIC_QUEUE_JOB_ID]!()
    await settle()
    expect(kinds()).not.toContain('released')
  })

  it('evento: vincular uma tarefa ao épico em execução já a encaminha', async () => {
    await task('APP-2')
    await automatic()
    const added = await task('APP-9', { epicId: null, epicOrder: null })
    await linkChildren(epicId, [added], ACTOR)
    await settle()
    expect(benchOf(added)).toBeDefined()
  })

  it('evento: o merge comprovado sozinho libera a sucessora', async () => {
    const [a, b] = [await task('APP-2'), await task('APP-3')]
    await depends(b, a)
    await automatic()
    Object.assign(benchOf(a)!, { stage: 'done', runState: 'idle' })
    taskDoc(a).columnId = 'done'
    await recordWorkbenchMerge(a, { url: `https://github.com/${REPO}/pull/102`, number: 102, mergedAt: new Date(), mergeCommitSha: 'sha102', baseRef: 'main' })
    await settle()
    expect(benchOf(b)).toBeDefined()
  })
})
