import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  findIssueLink: vi.fn(),
  createIssueLink: vi.fn(),
  reserveIssueLink: vi.fn(),
  completeIssueReservation: vi.fn(),
  releaseIssueReservation: vi.fn(),
  renewIssueReservation: vi.fn(),
  abandonedReservations: vi.fn(async (): Promise<number[]> => []),
  awaitsOpenOperation: vi.fn(async (_project: unknown, _issue: { number: number }) => false),
  githubPaginate: vi.fn(),
  githubRequest: vi.fn(),
  githubRequestFull: vi.fn(),
  updateIssueState: vi.fn(),
  createTaskFromIssue: vi.fn(),
  reconcileTaskIssue: vi.fn(),
  publishGithubUpdated: vi.fn(),
  debugWarn: vi.fn(),
  models: {} as Record<string, { docs: Record<string, unknown>[]; create: (doc: Record<string, unknown>) => Promise<{ _id: string }> }>,
}))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn() }))
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: vi.fn(async () => ({ token: 't' })) }))
vi.mock('@/lib/integrations/server', () => ({ integrationDebug: () => ({ request: vi.fn(), response: vi.fn(), error: vi.fn(), warn: mocks.debugWarn }) }))
vi.mock('@/features/github/client', () => ({ GithubError: class extends Error {}, githubPaginate: mocks.githubPaginate, githubRequest: mocks.githubRequest, githubRequestFull: mocks.githubRequestFull }))
vi.mock('@/features/tasks/server/service', () => ({ createTaskFromIssue: mocks.createTaskFromIssue }))
vi.mock('@/features/epics/server/open-operations', () => ({ awaitsOpenOperation: mocks.awaitsOpenOperation }))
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
import { TaskClaimLostError, type TaskClaim } from '@/features/tasks/server/claim'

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

/** O `createTask` real confere a posse antes de gravar e conclui o vínculo antes de publicar. */
const createsTask = (code: string) =>
  mocks.createTaskFromIssue.mockImplementation(async (_input: unknown, { id, claim }: { id: string; claim: TaskClaim }) => {
    if (!(await claim.renew()) || !(await claim.complete(code))) throw new TaskClaimLostError()
    return { id, code }
  })

const result = () => ({ created: 0, linked: 0, updated: 0 })

beforeEach(() => {
  vi.clearAllMocks()
  for (const model of Object.values(mocks.models)) model.docs.length = 0
  mocks.reserveIssueLink.mockResolvedValue({ taskId: 't9', status: 'mine', token: 'k1' })
  mocks.renewIssueReservation.mockResolvedValue(true)
  mocks.completeIssueReservation.mockResolvedValue(true)
  mocks.abandonedReservations.mockResolvedValue([])
  mocks.awaitsOpenOperation.mockResolvedValue(false)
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
    createsTask('APP-9')
    const out = result()

    await processIssue(project, issue(), mapping, out)

    expect(mocks.reserveIssueLink).toHaveBeenCalledWith(expect.objectContaining({ repo: 'o/app', number: 7, origin: 'github', issueUpdatedAt: new Date('2026-10-05T10:00:00Z') }))
    expect(mocks.createTaskFromIssue).toHaveBeenCalledWith(expect.objectContaining({ title: 'Bug', description: 'Corpo da issue', columnId: 'todo' }), expect.objectContaining({ id: 't9' }))
    expect(mocks.completeIssueReservation).toHaveBeenCalledWith('o/app', 7, 'k1', 'APP-9')
    expect(out.created).toBe(1)
  })

  it('issue reservada por outro importador: não cria uma segunda tarefa', async () => {
    mocks.findIssueLink.mockResolvedValue(null)
    mocks.reserveIssueLink.mockResolvedValue({ taskId: 't8', status: 'pending' })
    const out = result()

    // `false`: a issue ficou para depois e precisa ser relida.
    expect(await processIssue(project, issue(), mapping, out)).toBe(false)

    expect(mocks.createTaskFromIssue).not.toHaveBeenCalled()
    expect(out.created).toBe(0)
  })

  it('falha antes de a tarefa existir devolve a reserva', async () => {
    mocks.findIssueLink.mockResolvedValue(null)
    mocks.createTaskFromIssue.mockRejectedValue(new Error('coluna inválida'))

    await expect(processIssue(project, issue(), mapping, result())).rejects.toThrow('coluna inválida')
    expect(mocks.releaseIssueReservation).toHaveBeenCalledWith('o/app', 7, 'k1', false)
  })

  it('reserva assumida por outro importador antes da gravação: não cria a tarefa', async () => {
    mocks.findIssueLink.mockResolvedValue(null)
    mocks.renewIssueReservation.mockResolvedValue(false)
    createsTask('APP-9')
    const out = result()
    expect(await processIssue(project, issue(), mapping, out)).toBe(false)
    expect(mocks.completeIssueReservation).not.toHaveBeenCalled()
    expect(mocks.releaseIssueReservation).not.toHaveBeenCalled()
    expect(out.created).toBe(0)
  })

  it('a issue ficou com outra tarefa durante a gravação: a posse é negada e nada é contado', async () => {
    mocks.findIssueLink.mockResolvedValueOnce(null).mockResolvedValue({ taskId: 't8', reservedAt: null })
    createsTask('APP-9')
    mocks.completeIssueReservation.mockResolvedValue(false)
    const out = result()
    expect(await processIssue(project, issue(), mapping, out)).toBe(false)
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
      return { number: 7, title: 'Bug', body: 'Corpo', user: { login: 'ana' }, html_url: 'https://github.com/o/app/issues/7', state: 'open', labels: [], created_at: '2026-10-01T10:00:00Z', updated_at: '2026-10-05T10:00:00Z' }
    })
    mocks.findIssueLink.mockResolvedValue({ taskId: 't9', reservedAt: new Date('2026-10-05') })
    createsTask('OPE-9')

    expect(await syncGithubIssues()).toContain('1 tarefa(s) nova(s)')
    expect(mocks.completeIssueReservation).toHaveBeenCalledWith('o/app', 7, 'k1', 'OPE-9')
    expect(mocks.models.project.docs.find((doc) => String(doc._id) === String(_id))).toMatchObject({ etag: 'novo', pendingIssues: [6], lastSync: { ok: true } })
  })

  it('a issue que ficou para depois é relida mesmo com o cursor já adiante dela', async () => {
    const raw = (number: number, day: string) => ({ number, title: `Issue ${number}`, body: 'Corpo', user: { login: 'ana' }, html_url: `https://github.com/o/app/issues/${number}`, state: 'open', labels: [], created_at: '2026-10-01T10:00:00Z', updated_at: `2026-10-${day}T10:00:00Z` })
    await mocks.models.project.create({ repo: 'o/app', enabled: true, entryColumnKey: 'todo', closedColumnKey: null, initialImportAt: new Date('2026-10-01'), since: new Date('2026-10-01'), etag: null })
    const saved = () => mocks.models.project.docs[0]!
    mocks.findIssueLink.mockResolvedValue(null)
    createsTask('OPE-9')
    mocks.awaitsOpenOperation.mockImplementation(async (_project, item) => item.number === 7)
    mocks.githubRequestFull.mockResolvedValueOnce({ notModified: false, data: [raw(7, '05'), raw(8, '06')], next: null, etag: 'e1' })
    expect(await syncGithubIssues()).toContain('aguardando para importar (#7)')
    expect(saved()).toMatchObject({ since: new Date('2026-10-06T10:00:00Z'), pendingIssues: [7] })
    expect(mocks.createTaskFromIssue).toHaveBeenCalledTimes(1)
    // Já lida neste ciclo: não é pedida de novo.
    expect(mocks.githubRequest).not.toHaveBeenCalled()

    // A operação terminou, e a issue não mudou mais no GitHub (304).
    mocks.awaitsOpenOperation.mockResolvedValue(false)
    mocks.githubRequestFull.mockResolvedValue({ notModified: true })
    mocks.githubRequest.mockResolvedValue(raw(7, '05'))
    expect(await syncGithubIssues()).toContain('1 tarefa(s) nova(s)')
    expect(mocks.createTaskFromIssue.mock.calls[1]![0]).toMatchObject({ title: 'Issue 7' })
    expect(saved()).toMatchObject({ pendingIssues: [] })
  })

  it('issue apagada sai da lista de espera', async () => {
    await mocks.models.project.create({ repo: 'o/app', enabled: true, entryColumnKey: 'todo', closedColumnKey: null, initialImportAt: new Date('2026-10-01'), since: new Date('2026-10-01'), etag: null, pendingIssues: [7] })
    mocks.githubRequestFull.mockResolvedValue({ notModified: true })
    mocks.githubRequest.mockRejectedValue(Object.assign(new Error('Gone'), { status: 410 }))
    await syncGithubIssues()
    expect(mocks.models.project.docs[0]).toMatchObject({ pendingIssues: [], lastSync: { ok: true } })
  })

  const rawIssue = (repo: string, state = 'open') => ({ number: 7, title: `Issue de ${repo}`, body: 'Corpo', user: { login: 'ana' }, html_url: `https://github.com/${repo}/issues/7`, state, labels: [], created_at: '2026-10-01T10:00:00Z', updated_at: '2026-10-05T10:00:00Z' })
  const seedProject = (fields: Record<string, unknown> = {}) => mocks.models.project.create({ repo: 'o/app', enabled: true, entryColumnKey: 'todo', closedColumnKey: null, initialImportAt: new Date('2026-10-01'), since: new Date('2026-10-01'), etag: 'e1', ...fields })

  it.each([['ausente', null], ['incompleto', { number: 7 }]])('corpo %s na releitura mantém a issue esperando, e o ciclo seguinte a importa', async (_, body) => {
    await seedProject({ pendingIssues: [7] })
    mocks.findIssueLink.mockResolvedValue(null)
    createsTask('OPE-9')
    mocks.githubRequestFull.mockResolvedValue({ notModified: true })
    mocks.githubRequest.mockResolvedValueOnce(body)
    expect(await syncGithubIssues()).toContain('aguardando para importar (#7)')
    expect(mocks.models.project.docs[0]).toMatchObject({ pendingIssues: [7] })
    expect(mocks.debugWarn).toHaveBeenCalledWith(expect.stringContaining('o/app#7: ainda não importada'))

    mocks.githubRequest.mockResolvedValueOnce(rawIssue('o/app'))
    expect(await syncGithubIssues()).toContain('1 tarefa(s) nova(s)')
    expect(mocks.models.project.docs[0]).toMatchObject({ pendingIssues: [] })
  })

  const without = (...fields: string[]) => Object.fromEntries(Object.entries(rawIssue('o/app', 'closed')).filter(([field]) => !fields.includes(field)))

  it.each<[string, Record<string, unknown>]>([
    ['sem título, descrição e estado', without('title', 'body', 'state')],
    ['sem título', without('title')],
    ['sem descrição', without('body')],
    ['sem estado', without('state')],
    ['sem labels', without('labels')],
    ['com label sem nome', { ...rawIssue('o/app', 'closed'), labels: [{ id: 1 }] }],
    ['sem data de criação', without('created_at')],
    ['sem data de alteração', without('updated_at')],
    ['de outra issue', { ...rawIssue('o/app', 'closed'), number: 8 }],
  ])('resposta parcial na releitura (%s) não importa nada; a completa importa a issue fechada na coluna certa', async (_, partial) => {
    await seedProject({ pendingIssues: [7], closedColumnKey: 'done' })
    mocks.findIssueLink.mockResolvedValue(null)
    createsTask('OPE-9')
    mocks.githubRequestFull.mockResolvedValue({ notModified: true })
    mocks.githubRequest.mockResolvedValueOnce(partial)
    expect(await syncGithubIssues()).toContain('aguardando para importar (#7)')
    expect(mocks.reserveIssueLink).not.toHaveBeenCalled()
    expect(mocks.createTaskFromIssue).not.toHaveBeenCalled()
    expect(mocks.models.project.docs[0]).toMatchObject({ pendingIssues: [7] })

    mocks.githubRequest.mockResolvedValueOnce(rawIssue('o/app', 'closed'))
    expect(await syncGithubIssues()).toContain('1 tarefa(s) nova(s)')
    expect(mocks.createTaskFromIssue.mock.calls[0]![0]).toMatchObject({ title: 'Issue de o/app', description: 'Corpo', columnId: 'done' })
    expect(mocks.models.project.docs[0]).toMatchObject({ pendingIssues: [] })
  })

  it('issue sem descrição (body nulo) é uma resposta completa', async () => {
    await seedProject({ pendingIssues: [7] })
    mocks.findIssueLink.mockResolvedValue(null)
    createsTask('OPE-9')
    mocks.githubRequestFull.mockResolvedValue({ notModified: true })
    mocks.githubRequest.mockResolvedValueOnce({ ...rawIssue('o/app'), body: null })
    expect(await syncGithubIssues()).toContain('1 tarefa(s) nova(s)')
    expect(mocks.models.project.docs[0]).toMatchObject({ pendingIssues: [] })
  })

  /** O que `updateLink` grava ao trocar de repositório. */
  const switchRepo = (repo: string) => Object.assign(mocks.models.project.docs[0]!, { repo, initialImportAt: null, since: null, etag: null, pendingIssues: [], lastSync: null })

  it('troca de repositório durante o ciclo: o cursor e as pendências do antigo não passam para o novo', async () => {
    await seedProject()
    mocks.findIssueLink.mockResolvedValue(null)
    mocks.awaitsOpenOperation.mockImplementationOnce(async () => {
      switchRepo('o/novo')
      return true
    })
    mocks.githubRequestFull.mockResolvedValue({ notModified: false, data: [rawIssue('o/app')], next: null, etag: 'e2' })
    expect(await syncGithubIssues()).toContain('vínculo alterado durante a leitura')
    expect(mocks.models.project.docs[0]).toMatchObject({ repo: 'o/novo', initialImportAt: null, since: null, etag: null, pendingIssues: [], lastSync: null })

    // A #7 do repositório novo está fechada: a importação inicial só lê as abertas.
    mocks.githubPaginate.mockResolvedValue([])
    mocks.githubRequest.mockResolvedValue(rawIssue('o/novo', 'closed'))
    await syncGithubIssues()
    expect(mocks.githubRequest).not.toHaveBeenCalled()
    expect(mocks.createTaskFromIssue).not.toHaveBeenCalled()
    expect(mocks.models.project.docs[0]!.initialImportAt).toBeInstanceOf(Date)
  })

  it('ida e volta ao mesmo repositório durante o ciclo também descarta a leitura antiga', async () => {
    await seedProject()
    mocks.githubRequestFull.mockImplementation(async () => {
      switchRepo('o/novo')
      switchRepo('o/app')
      return { notModified: false, data: [], next: null, etag: 'e2' }
    })
    await syncGithubIssues()
    expect(mocks.models.project.docs[0]).toMatchObject({ repo: 'o/app', initialImportAt: null, since: null, etag: null })
  })

  it('erro de leitura do repositório antigo não aparece no vínculo novo', async () => {
    await seedProject()
    mocks.githubRequestFull.mockImplementation(async () => {
      switchRepo('o/novo')
      throw new Error('fora do ar')
    })
    expect(await syncGithubIssues()).toContain('o/app: falhou')
    expect(mocks.models.project.docs[0]).toMatchObject({ repo: 'o/novo', lastSync: null })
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
