import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemoryModel } from '../../helpers/memory-model'

/** Leitura do grafo e da galeria: projeção dos dados reais, em lote e só do banco local. */

const mocks = vi.hoisted(() => ({
  models: {} as Record<string, MemoryModel>,
  active: new Set<string>(),
  queue: new Map<string, { centralId: string; position: number | null }>(),
  github: vi.fn(),
}))

vi.unmock('@/features/epics/server/gate')
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(), AcaoAuditoria: {} }))
vi.mock('@/lib/logger', () => {
  const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
  return { logger, loggerFor: () => logger }
})
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: vi.fn(), publishToChannels: vi.fn() }))
vi.mock('@/features/agentic/server/hub', () => ({ isWorkbenchActive: (id: string) => mocks.active.has(id) }))
vi.mock('@/features/agentic/server/queue', () => ({ queuePlacements: async () => mocks.queue }))
vi.mock('@/features/github/client', () => ({ githubRequest: mocks.github, githubGraphql: mocks.github }))
vi.mock('@/features/github/server/task-sync', () => ({ pushTaskToIssue: vi.fn() }))
vi.mock('@/features/tasks/server/service', () => ({ TASK_AUDIT_ENTITY: 'Tarefa', moveTask: vi.fn(), setTaskArchived: vi.fn(), updateTask: vi.fn() }))
vi.mock('@/features/tasks/server/columns', () => ({ assertColumnUnused: vi.fn(), createColumn: vi.fn(), deleteColumn: vi.fn(), getBoard: vi.fn(), updateColumn: vi.fn() }))
vi.mock('@/lib/db/models/DevTask', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.task = memoryModel()
  return { DevTask: mocks.models.task, TaskComment: memoryModel() }
})
vi.mock('@/lib/db/models/Project', async () => {
  mocks.models.project = (await import('../../helpers/memory-model')).memoryModel()
  return { Project: mocks.models.project }
})
vi.mock('@/lib/db/models/Github', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.link = memoryModel()
  return { GithubIssueLink: mocks.models.link, GithubMapping: memoryModel() }
})
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.workbench = memoryModel()
  return { AgenticWorkbench: mocks.models.workbench, AgenticCentral: memoryModel(), AgenticEvent: memoryModel() }
})

import { Epic, TaskDelivery, TaskDependency, TaskRelationSync } from '@/lib/db/models/Epic'
import { nodeStateOf } from '@/features/epics/graph/delivery-state'
import { listEpicGallery } from '@/features/epics/server/gallery'
import { getEpicGraph } from '@/features/epics/server/graph-view'
import { structureRevision } from '@/features/epics/server/structure'

const memory = (value: unknown) => value as MemoryModel
const epicModels = [Epic, TaskDelivery, TaskDependency, TaskRelationSync].map(memory)
const allModels = () => [...Object.values(mocks.models), ...epicModels]
const REPO = 'o/app'
let projectId = ''

const seedTask = async (code: string, fields: Record<string, unknown> = {}) =>
  String((await mocks.models.task!.create({ code, title: `Tarefa ${code}`, projectId, columnId: 'backlog', order: 0, kind: 'task', epicId: null, epicOrder: 0, archived: false, priority: 'medium', taskType: 'feature', ...fields }))._id)

const seedEpic = async (code: string, fields: Record<string, unknown> = {}) => {
  const id = await seedTask(code, { kind: 'epic' })
  await memory(Epic).create({ taskId: id, color: '#8000FF', icon: 'target', columnKey: null, columnName: code, status: 'active', concludedAt: null, archivedAt: null, checkedAt: null, checkError: null, ...fields })
  return id
}
const depend = (taskId: string, blockerKey: string, fields: Record<string, unknown> = {}) => memory(TaskDependency).create({ taskId, blockerKey, blockerTaskId: blockerKey.startsWith('task:') ? blockerKey.slice(5) : null, blockerIssue: null, blockerLabel: blockerKey, exception: null, ...fields })
const deliver = (key: string) => memory(TaskDelivery).create({ key, prs: [{ repo: REPO, number: 9, url: `https://github.com/${REPO}/pull/9`, title: 'Entrega', state: 'merged', baseRef: 'main', mergeSha: 'abc', mergedAt: new Date(), via: 'code' }], defaultBranch: 'main', issueState: null, issueStateReason: null, checkedAt: new Date(), error: null })
const workbench = (taskId: string, fields: Record<string, unknown> = {}) => mocks.models.workbench!.create({ taskId, centralId: 'c1', stage: 'implementing', runState: 'idle', pendingPermissions: [], pendingForms: [], ...fields })

beforeEach(async () => {
  vi.restoreAllMocks()
  mocks.active.clear()
  mocks.queue.clear()
  for (const item of allModels()) item.docs.length = 0
  projectId = String((await mocks.models.project!.create({ name: 'app', repo: REPO, sigla: 'APP', closedColumnKey: 'done', entryColumnKey: 'todo' }))._id)
})

describe('grafo do épico', () => {
  it('traz a raiz, as entregas, as externas uma vez só e as relações com a situação da E01', async () => {
    const epicId = await seedEpic('APP-1')
    const first = await seedTask('APP-2', { epicId, epicOrder: 0 })
    const second = await seedTask('APP-3', { epicId, epicOrder: 1 })
    const third = await seedTask('APP-4', { epicId, epicOrder: 2 })
    const outside = await seedTask('APP-9')
    await depend(second, `task:${first}`)
    await depend(second, `task:${outside}`)
    await depend(third, `task:${outside}`)
    const graph = await getEpicGraph(epicId)
    expect(graph.nodes.map((node) => [node.label, node.kind])).toEqual([
      ['APP-1', 'epic'],
      ['APP-2', 'delivery'],
      ['APP-3', 'delivery'],
      ['APP-4', 'delivery'],
      ['APP-9', 'external'],
    ])
    // Sem pré-requisito dentro do épico: a primeira e a que só depende de fora.
    expect(graph.edges.filter((edge) => edge.type === 'membership').map((edge) => edge.target)).toEqual([`task:${first}`, `task:${third}`])
    expect(graph.edges.filter((edge) => edge.type === 'code_dependency' && !edge.satisfied)).toHaveLength(3)
    expect(graph.nodes.map((node) => nodeStateOf(node).id).slice(1)).toEqual(['available', 'blocked', 'blocked', 'available'])
    expect(nodeStateOf(graph.nodes.at(-1)!).label).toBe('Em aberto')
    // A externa fica fora do progresso.
    expect(graph.epic.progress).toMatchObject({ total: 3, blocked: 2, available: 1 })
  })

  it('mostra quem depende do épico por fora, com o épico dela', async () => {
    const epicId = await seedEpic('APP-1')
    const child = await seedTask('APP-2', { epicId })
    const otherEpic = await seedEpic('APP-5')
    const dependent = await seedTask('APP-6', { epicId: otherEpic })
    await depend(dependent, `task:${child}`)
    const graph = await getEpicGraph(epicId)
    const external = graph.nodes.find((node) => node.key === `task:${dependent}`)!
    expect(external).toMatchObject({ kind: 'external', epic: { id: otherEpic, code: 'APP-5' }, counted: false })
    expect(graph.edges).toContainEqual(expect.objectContaining({ type: 'code_dependency', source: `task:${child}`, target: `task:${dependent}` }))
  })

  it('mantém o nó de uma bloqueadora excluída e ignora dependente que não existe mais', async () => {
    const epicId = await seedEpic('APP-1')
    const child = await seedTask('APP-2', { epicId })
    await depend(child, 'deleted:apagada', { blockerLabel: 'APP-7' })
    await depend('ffffffffffffffffffffffff', `task:${child}`)
    const graph = await getEpicGraph(epicId)
    expect(graph.nodes.map((node) => node.key)).toEqual([`task:${epicId}`, `task:${child}`, 'deleted:apagada'])
    expect(graph.nodes.at(-1)).toMatchObject({ kind: 'external', label: 'APP-7' })
  })

  it('usa a prova de merge e a exceção para satisfazer a ligação', async () => {
    const epicId = await seedEpic('APP-1')
    const delivered = await seedTask('APP-2', { epicId, columnId: 'done' })
    const unproven = await seedTask('APP-3', { epicId, columnId: 'done' })
    const last = await seedTask('APP-4', { epicId })
    await deliver(`task:${delivered}`)
    await depend(last, `task:${delivered}`)
    await depend(last, `task:${unproven}`)
    const graph = await getEpicGraph(epicId)
    expect(graph.edges.filter((edge) => edge.type === 'code_dependency').map((edge) => edge.satisfied)).toEqual([true, false])
    expect(graph.nodes.slice(1).map((node) => nodeStateOf(node).id)).toEqual(['delivered', 'concluded_unproven', 'blocked'])
    memory(TaskDependency).docs[1]!.exception = { reason: 'Publicado à mão', by: 'local', at: new Date() }
    const released = await getEpicGraph(epicId)
    expect(released.edges.filter((edge) => edge.type === 'code_dependency').map((edge) => edge.via)).toEqual(['delivery', 'exception'])
    expect(nodeStateOf(released.nodes.at(-1)!).id).toBe('available')
  })

  it('reflete a mesa real, a fila e a interrupção depois de um reinício', async () => {
    const epicId = await seedEpic('APP-1')
    const [running, interrupted, queued, done] = [await seedTask('APP-2', { epicId, epicOrder: 0 }), await seedTask('APP-3', { epicId, epicOrder: 1 }), await seedTask('APP-4', { epicId, epicOrder: 2 }), await seedTask('APP-5', { epicId, epicOrder: 3 })]
    mocks.active.add(String((await workbench(running, { runState: 'running' }))._id))
    await workbench(interrupted, { runState: 'running' })
    await workbench(done, { stage: 'done' })
    mocks.queue.set(queued, { centralId: 'c1', position: 2 })
    const { nodes } = await getEpicGraph(epicId)
    expect(nodes.slice(1).map((node) => nodeStateOf(node).label)).toEqual(['Implementando', 'Interrompida: implementando', 'Na fila (#2)', 'Mesa concluída'])
    expect(nodes.slice(1).map((node) => node.workbench?.running ?? null)).toEqual([true, false, null, false])
  })

  it('a revisão muda com filhas e dependências, e não com o progresso ou a ordem', async () => {
    const epicId = await seedEpic('APP-1')
    const first = await seedTask('APP-2', { epicId })
    const second = await seedTask('APP-3', { epicId })
    const { structureRevision: initial } = await getEpicGraph(epicId)
    Object.assign(mocks.models.task!.docs.find((doc) => doc.code === 'APP-2')!, { columnId: 'done', epicOrder: 9 })
    await workbench(second)
    expect((await getEpicGraph(epicId)).structureRevision).toBe(initial)
    await depend(second, `task:${first}`)
    expect((await getEpicGraph(epicId)).structureRevision).not.toBe(initial)
    const link = (blockerKey: string, fields: { id?: string; exception?: { at: string } } = {}) => ({ id: `id-${blockerKey}`, blockerKey, exception: null, ...fields })
    const revision = (...links: ReturnType<typeof link>[]) => structureRevision(['a', 'b'], new Map([['a', links]]))
    expect(structureRevision(['b', 'a'], new Map([['a', [link('y'), link('x')]]]))).toBe(revision(link('x'), link('y')))
    // Recriada ou com outra decisão, a dependência já não é a que a pessoa viu.
    expect(revision(link('x', { id: 'outra' }))).not.toBe(revision(link('x')))
    expect(revision(link('x', { exception: { at: '2026-01-01T00:00:00.000Z' } }))).not.toBe(revision(link('x')))
  })

  it('o número de consultas não cresce com o de nós e nada chama o GitHub', async () => {
    const readsFor = async (count: number) => {
      for (const item of allModels()) item.docs.length = 0
      projectId = String((await mocks.models.project!.create({ name: 'app', repo: REPO, sigla: 'APP', closedColumnKey: 'done' }))._id)
      const epicId = await seedEpic('APP-1')
      const ids: string[] = []
      for (let index = 0; index < count; index++) ids.push(await seedTask(`APP-${index + 2}`, { epicId, epicOrder: index }))
      for (let index = 1; index < count; index++) await depend(ids[index]!, `task:${ids[index - 1]}`)
      const spies = allModels().flatMap((item) => [vi.spyOn(item, 'find'), vi.spyOn(item, 'findOne'), vi.spyOn(item, 'findById')])
      expect((await getEpicGraph(epicId)).nodes).toHaveLength(count + 1)
      const reads = spies.reduce((total, spy) => total + spy.mock.calls.length, 0)
      vi.restoreAllMocks()
      return reads
    }
    expect(await readsFor(40)).toBe(await readsFor(4))
    expect(mocks.github).not.toHaveBeenCalled()
  })

  it('responde 404 para um épico que não existe', async () => {
    await expect(getEpicGraph('ffffffffffffffffffffffff')).rejects.toMatchObject({ status: 404 })
  })
})

describe('galeria', () => {
  it('conta mesas e pendências e leva só o grafo mínimo', async () => {
    const epicId = await seedEpic('APP-1')
    const [running, review] = [await seedTask('APP-2', { epicId }), await seedTask('APP-3', { epicId })]
    mocks.active.add(String((await workbench(running, { runState: 'running' }))._id))
    await workbench(review, { stage: 'plan_review' })
    await seedEpic('APP-9', { status: 'concluded', concludedAt: new Date() })
    const { items } = await listEpicGallery()
    expect(items.map((item) => [item.code, item.status])).toEqual([
      ['APP-1', 'active'],
      ['APP-9', 'concluded'],
    ])
    expect(items[0]).toMatchObject({ running: 1, attention: 1, projectName: 'app', repo: REPO })
    expect(items[0]!.lastActivityAt).not.toBeNull()
    expect(items[0]!.graph.nodes).toHaveLength(3)
    expect(Object.keys(items[0]!.graph.nodes[0]!).sort()).toEqual(['key', 'kind', 'tone'])
  })

  it('sem épicos devolve a lista vazia', async () => {
    expect((await listEpicGallery()).items).toEqual([])
  })
})
