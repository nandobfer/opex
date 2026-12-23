import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  findIssueLink: vi.fn(),
  createIssueLink: vi.fn(),
  reserveIssueLink: vi.fn(),
  completeIssueReservation: vi.fn(),
  releaseIssueReservation: vi.fn(),
  renewIssueReservation: vi.fn(),
  deleteTask: vi.fn(),
  abandonedReservations: vi.fn(),
  githubRequest: vi.fn(),
  githubRequestFull: vi.fn(),
  updateIssueState: vi.fn(),
  createTaskFromIssue: vi.fn(),
  reconcileTaskIssue: vi.fn(),
  publishGithubUpdated: vi.fn(),
  models: {} as Record<string, { docs: Record<string, unknown>[]; create: (doc: Record<string, unknown>) => Promise<{ _id: string }> }>,
}))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn() }))
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: vi.fn(async () => ({ token: 't' })) }))
vi.mock('@/lib/integrations/server', () => ({ integrationDebug: () => ({ request: vi.fn(), response: vi.fn(), error: vi.fn(), warn: vi.fn() }) }))
vi.mock('@/features/github/client', () => ({ githubPaginate: vi.fn(), githubRequest: mocks.githubRequest, githubRequestFull: mocks.githubRequestFull }))
vi.mock('@/features/tasks/server/service', () => ({ createTaskFromIssue: mocks.createTaskFromIssue, deleteTask: mocks.deleteTask }))
vi.mock('@/features/github/server/issue-links', () => ({ findIssueLink: mocks.findIssueLink, createIssueLink: mocks.createIssueLink, reserveIssueLink: mocks.reserveIssueLink, completeIssueReservation: mocks.completeIssueReservation, releaseIssueReservation: mocks.releaseIssueReservation, renewIssueReservation: mocks.renewIssueReservation, abandonedReservations: mocks.abandonedReservations, updateIssueState: mocks.updateIssueState }))
vi.mock('@/features/github/server/mappings', () => ({ getMapping: vi.fn(async () => mapping) }))
vi.mock('@/features/github/server/task-sync', () => ({ reconcileTaskIssue: mocks.reconcileTaskIssue }))
vi.mock('@/features/github/server/events', () => ({ publishGithubUpdated: mocks.publishGithubUpdated }))
vi.mock('@/lib/db/models/DevTask', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.devTask = memoryModel()
  return { DevTask: mocks.models.devTask, TaskComment: memoryModel() }
})
vi.mock('@/lib/db/models/Project', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.project = memoryModel()
  return { Project: mocks.models.project }
})
vi.mock('@/lib/db/models/TaskBoard', async () => ({ TaskBoardColumn: memoryModelStub(), TaskBoardLayout: memoryModelStub() }))

function memoryModelStub() {
  return { find: () => ({ select: () => ({ lean: async () => [{ key: 'todo' }] }) }) }
}

import { processIssue, syncGithubIssues } from '@/features/github/server/sync'
import { DEFAULT_PRIORITY_RULES, DEFAULT_TYPE_RULES, type GithubIssueLite } from '@/features/github/logic'
import type { GithubMappingDto } from '@/features/github/types'

const mapping: GithubMappingDto = { typeRules: DEFAULT_TYPE_RULES, priorityRules: DEFAULT_PRIORITY_RULES, isDefault: true }
const project = { _id: 'p1', repo: 'o/app', entryColumnKey: 'todo', closedColumnKey: null } as never

const issue = (overrides: Partial<GithubIssueLite> = {}): GithubIssueLite => ({
  number: 7,
  title: 'Bug',
  body: 'Corpo da issue',
  htmlUrl: 'https://github.com/o/app/issues/7',
  state: 'open',
  stateReason: null,
  labels: [],
  type: null,
  milestone: null,
  assignees: [],
  author: { login: 'ana', avatarUrl: null },
  createdAt: '2026-10-01T10:00:00Z',
  updatedAt: '2026-10-05T10:00:00Z',
  isPullRequest: false,
  ...overrides,
})

const result = () => ({ created: 0, linked: 0, updated: 0 })

beforeEach(() => {
  vi.clearAllMocks()
  for (const model of Object.values(mocks.models)) model.docs.length = 0
  mocks.reserveIssueLink.mockResolvedValue({ taskId: 't9', status: 'mine', token: 'k1' })
  mocks.renewIssueReservation.mockResolvedValue(true)
  mocks.completeIssueReservation.mockResolvedValue(true)
})

describe('processIssue', () => {
  it('issue vinculada: delega ao last-write-wins e não cria tarefa', async () => {
    mocks.findIssueLink.mockResolvedValue({ taskId: 't1' })
    mocks.reconcileTaskIssue.mockResolvedValue('applied')
    const out = result()

    await processIssue(project, issue(), mapping, out)

    expect(mocks.reconcileTaskIssue).toHaveBeenCalled()
    expect(mocks.createTaskFromIssue).not.toHaveBeenCalled()
    expect(mocks.updateIssueState).not.toHaveBeenCalled()
    expect(out).toEqual({ created: 0, linked: 0, updated: 0 })
  })

  it('issue nova não citada: cria a tarefa com a descrição verbatim e o vínculo do GitHub', async () => {
    mocks.findIssueLink.mockResolvedValue(null)
    mocks.createTaskFromIssue.mockResolvedValue({ id: 't9', code: 'APP-9' })
    const out = result()

    await processIssue(project, issue(), mapping, out)

    expect(mocks.reserveIssueLink).toHaveBeenCalledWith(expect.objectContaining({ repo: 'o/app', number: 7, origin: 'github', issueUpdatedAt: new Date('2026-10-05T10:00:00Z') }))
    expect(mocks.createTaskFromIssue).toHaveBeenCalledWith(expect.objectContaining({ title: 'Bug', description: 'Corpo da issue', columnId: 'todo' }), { id: 't9' })
    expect(mocks.completeIssueReservation).toHaveBeenCalledWith('o/app', 7, 'k1', 'APP-9')
    expect(out.created).toBe(1)
  })

  it('issue reservada por outro importador: não cria uma segunda tarefa', async () => {
    mocks.findIssueLink.mockResolvedValue(null)
    mocks.reserveIssueLink.mockResolvedValue({ taskId: 't8', status: 'pending' })
    const out = result()

    await processIssue(project, issue(), mapping, out)

    expect(mocks.createTaskFromIssue).not.toHaveBeenCalled()
    expect(out.created).toBe(0)
  })

  it('falha antes de a tarefa existir desfaz a reserva', async () => {
    mocks.findIssueLink.mockResolvedValue(null)
    mocks.createTaskFromIssue.mockRejectedValue(new Error('coluna inválida'))

    await expect(processIssue(project, issue(), mapping, result())).rejects.toThrow('coluna inválida')
    expect(mocks.releaseIssueReservation).toHaveBeenCalledWith('o/app', 7, 'k1')
  })

  it('reserva assumida por outro importador antes da gravação: não cria a tarefa', async () => {
    mocks.findIssueLink.mockResolvedValue(null)
    mocks.renewIssueReservation.mockResolvedValue(false)
    const out = result()
    await processIssue(project, issue(), mapping, out)
    expect(mocks.createTaskFromIssue).not.toHaveBeenCalled()
    expect(out.created).toBe(0)
  })

  it('a issue ficou com outra tarefa durante a gravação: a repetida é desfeita', async () => {
    mocks.findIssueLink.mockResolvedValueOnce(null).mockResolvedValue({ taskId: 't8', reservedAt: null })
    mocks.createTaskFromIssue.mockResolvedValue({ id: 't9', code: 'APP-9' })
    mocks.completeIssueReservation.mockResolvedValue(false)
    const out = result()
    await processIssue(project, issue(), mapping, out)
    expect(mocks.deleteTask).toHaveBeenCalledWith('t9', 'system')
    expect(out.created).toBe(0)
  })

  it('issue citada por uma tarefa existente: só vincula', async () => {
    mocks.findIssueLink.mockResolvedValue(null)
    await mocks.models.devTask.create({ code: 'APP-3', projectId: 'p1', title: 'Ver o/app#7', description: null, technicalSpec: null })
    const out = result()

    await processIssue(project, issue(), mapping, out)

    expect(mocks.createTaskFromIssue).not.toHaveBeenCalled()
    expect(mocks.createIssueLink).toHaveBeenCalledWith(expect.objectContaining({ taskId: expect.any(String), origin: 'github' }))
    expect(out.linked).toBe(1)
  })

  it('pull requests são ignorados', async () => {
    const out = result()
    await processIssue(project, issue({ isPullRequest: true }), mapping, out)
    expect(mocks.findIssueLink).not.toHaveBeenCalled()
    expect(out).toEqual({ created: 0, linked: 0, updated: 0 })
  })
})

describe('importação interrompida (OPE-272)', () => {
  it('a issue que não abre mais não impede as outras nem o avanço da leitura do repositório', async () => {
    const { _id } = await mocks.models.project.create({ repo: 'o/app', enabled: true, entryColumnKey: 'todo', closedColumnKey: null, initialImportAt: new Date('2026-10-01'), since: new Date('2026-10-01'), etag: 'antigo' })
    mocks.githubRequestFull.mockResolvedValue({ notModified: false, data: [], next: null, etag: 'novo' })
    mocks.abandonedReservations.mockResolvedValue([6, 7])
    mocks.githubRequest.mockImplementation(async (path: string) => {
      if (path.endsWith('/6')) throw new Error('404')
      return { number: 7, title: 'Bug', body: 'Corpo', user: { login: 'ana' }, html_url: 'https://github.com/o/app/issues/7', state: 'open', labels: [], updated_at: '2026-10-05T10:00:00Z' }
    })
    mocks.findIssueLink.mockResolvedValue({ taskId: 't9', reservedAt: new Date('2026-10-05') })
    mocks.createTaskFromIssue.mockResolvedValue({ id: 't9', code: 'OPE-9' })

    expect(await syncGithubIssues()).toContain('1 tarefa(s) nova(s)')
    expect(mocks.completeIssueReservation).toHaveBeenCalledWith('o/app', 7, 'k1', 'OPE-9')
    expect(mocks.models.project.docs.find((doc) => String(doc._id) === String(_id))).toMatchObject({ etag: 'novo', lastSync: { ok: true } })
  })
})

describe('issue com a label plugin (OPE-172)', () => {
  it('issue nova com a label plugin vira tarefa sem tipo (Plugin exige alvo do Opex); o lote segue', async () => {
    const { resolvePluginTarget } = await import('@/features/tasks/plugin-target')
    mocks.findIssueLink.mockResolvedValue(null)
    mocks.createTaskFromIssue.mockResolvedValue({ id: 't9', code: 'APP-9' })
    const out = result()
    await processIssue(project, issue({ labels: ['plugin'] }), mapping, out)
    await processIssue(project, issue({ number: 8, labels: ['bug'] }), mapping, out)
    expect(mocks.createTaskFromIssue.mock.calls[0][0]).toMatchObject({ taskType: null })
    expect(mocks.createTaskFromIssue.mock.calls[1][0]).toMatchObject({ taskType: 'bugfix' })
    // O createTask real não recusa esse tipo (com 'plugin' recusaria por falta de alvo).
    expect(() => resolvePluginTarget(mocks.createTaskFromIssue.mock.calls[0][0].taskType, null, null)).not.toThrow()
    expect(out.created).toBe(2)
  })
})
