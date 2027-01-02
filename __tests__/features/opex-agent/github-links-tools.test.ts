import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listGithubRepos: vi.fn(),
  listLinks: vi.fn(),
  createLink: vi.fn(),
  updateLink: vi.fn(),
  getBoard: vi.fn(),
  getAgenticSettings: vi.fn(),
  listCentrals: vi.fn(),
  epics: vi.fn(),
}))

vi.mock('@/features/github/server/lookups', () => ({ listGithubRepos: mocks.listGithubRepos }))
vi.mock('@/features/github/server/links', () => ({ listLinks: mocks.listLinks, createLink: mocks.createLink, updateLink: mocks.updateLink }))
vi.mock('@/features/tasks/server/columns', async (original) => ({ ...(await original<object>()), getBoard: mocks.getBoard }))
vi.mock('@/features/agentic/server/settings', async (original) => ({ ...(await original<object>()), getAgenticSettings: mocks.getAgenticSettings }))
vi.mock('@/features/agentic/server/centrals', async (original) => ({ ...(await original<object>()), listCentrals: mocks.listCentrals }))
vi.mock('@/lib/db', async (original) => ({ ...(await original<object>()), dbConnect: async () => {} }))
vi.mock('@/lib/db/models/Epic', async (original) => ({ ...(await original<object>()), Epic: { exists: mocks.epics } }))

import { maddoxIncludesOwnerTool } from '@/features/maddox-agent/catalog'
import { confirmationSummary } from '@/features/opex-agent/server/tools/define'
import { findOpexTool, needsConfirmation } from '@/features/opex-agent/server/tools/registry'

const context = { sessionId: 's1', actorId: 'local' }
const tool = (name: string) => findOpexTool(name)!
const run = (name: string, input: unknown) => tool(name).execute(tool(name).input.parse(input), context)

const link = {
  id: 'p1',
  repo: 'dono/site',
  repoUrl: 'https://github.com/dono/site',
  name: 'site',
  sigla: 'SIT',
  entryColumnKey: 'todo',
  entryColumnName: 'A Fazer',
  closedColumnKey: 'done',
  closedColumnName: 'Concluído',
  enabled: true,
  initialImportAt: null,
  lastSync: null,
  taskCount: 3,
}
const central = (queue: string | null) => ({ projectId: 'p1', config: { columns: { inheritQueue: false, inheritMovement: true, queue, onStart: null, onPr: null, onDone: null } } })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listGithubRepos.mockResolvedValue([{ fullName: 'dono/novo' }, { fullName: 'dono/site' }])
  mocks.listLinks.mockResolvedValue([link])
  mocks.createLink.mockImplementation(async (input: object) => ({ ...link, ...input, id: 'p2' }))
  mocks.updateLink.mockImplementation(async (id: string, input: object) => ({ ...link, ...input, id }))
  mocks.getBoard.mockResolvedValue({ columns: [{ key: 'todo', name: 'A Fazer' }, { key: 'doing', name: 'Em Andamento' }, { key: 'done', name: 'Concluído' }, { key: 'col-epico', name: 'Épico' }], layout: [] })
  mocks.getAgenticSettings.mockResolvedValue({ settings: { columns: { queue: 'doing', onStart: null, onPr: null, onDone: null } } })
  mocks.listCentrals.mockResolvedValue([])
  mocks.epics.mockImplementation(async ({ columnKey }: { columnKey: string }) => (columnKey === 'col-epico' ? { _id: 'e1' } : null))
})

describe('vínculos do GitHub pelos agentes', () => {
  it('chegam ao Agente Opex e ao Maddox; só as escritas pedem confirmação', () => {
    for (const name of ['list_repository_links', 'link_repository', 'update_repository_link']) expect(maddoxIncludesOwnerTool(tool(name))).toBe(true)
    expect(needsConfirmation(tool('list_repository_links'))).toBe(false)
    expect(needsConfirmation(tool('link_repository'))).toBe(true)
    expect(needsConfirmation(tool('update_repository_link'))).toBe(true)
  })

  it('lista os vínculos com o projeto, as colunas e a sincronização', async () => {
    expect(await run('list_repository_links', {})).toEqual([
      expect.objectContaining({ projectId: 'p1', repo: 'dono/site', sigla: 'SIT', entryColumn: { key: 'todo', name: 'A Fazer' }, closedColumn: { key: 'done', name: 'Concluído' }, syncEnabled: true, taskCount: 3 }),
    ])
  })

  it('vincula com o nome normalizado e sincronização ligada por padrão', async () => {
    const result = await run('link_repository', { repo: 'Dono/Novo', entryColumnKey: 'todo', closedColumnKey: 'done' })
    expect(mocks.createLink).toHaveBeenCalledWith({ repo: 'dono/novo', entryColumnKey: 'todo', closedColumnKey: 'done', enabled: true }, 'local')
    expect(result).toMatchObject({ projectId: 'p2', repo: 'dono/novo' })
  })

  it('repositório recém-criado: relê a lista do GitHub antes de recusar', async () => {
    mocks.listGithubRepos.mockResolvedValueOnce([]).mockResolvedValueOnce([{ fullName: 'dono/novo' }])
    await run('link_repository', { repo: 'dono/novo', entryColumnKey: 'todo' })
    expect(mocks.listGithubRepos).toHaveBeenLastCalledWith(true)
    expect(mocks.createLink).toHaveBeenCalledWith(expect.objectContaining({ closedColumnKey: null }), 'local')
  })

  it.each([
    ['sem acesso pelo token', { repo: 'outro/privado', entryColumnKey: 'todo' }, /não aparece entre os repositórios/],
    ['já vinculado', { repo: 'dono/site', entryColumnKey: 'todo' }, /já está vinculado/],
    ['coluna de entrada inexistente', { repo: 'dono/novo', entryColumnKey: 'sumiu' }, /"sumiu" não existe/],
    ['coluna de conclusão inexistente', { repo: 'dono/novo', entryColumnKey: 'todo', closedColumnKey: 'sumiu' }, /"sumiu" não existe/],
    ['entrada na fila padrão', { repo: 'dono/novo', entryColumnKey: 'doing' }, /abriria uma mesa/],
    ['entrada na coluna de um épico', { repo: 'dono/novo', entryColumnKey: 'col-epico' }, /é de um épico/],
    ['entrada igual à conclusão', { repo: 'dono/novo', entryColumnKey: 'todo', closedColumnKey: 'todo' }, /colunas diferentes/],
  ])('recusa sem gravar: %s', async (_case, input, message) => {
    await expect(run('link_repository', input)).rejects.toThrow(message)
    // O dono nem chega a ver o card de uma ação que seria recusada.
    await expect(confirmationSummary(tool('link_repository'), input, '')).rejects.toThrow(message)
    expect(mocks.createLink).not.toHaveBeenCalled()
  })

  it('o card de confirmação mostra o repositório e os nomes das colunas', async () => {
    expect(await confirmationSummary(tool('link_repository'), { repo: 'dono/novo', entryColumnKey: 'todo', closedColumnKey: 'done' }, '')).toBe(
      'Vincular dono/novo: as issues abertas entram em "A Fazer"; concluir em "Concluído"; sincronização ligada',
    )
  })

  it('altera só o que foi enviado', async () => {
    await run('update_repository_link', { repo: 'DONO/site', syncEnabled: false })
    expect(mocks.updateLink).toHaveBeenCalledWith('p1', { repo: 'dono/site', entryColumnKey: 'todo', closedColumnKey: 'done', enabled: false }, 'local')
    await run('update_repository_link', { repo: 'dono/site', closedColumnKey: null })
    expect(mocks.updateLink).toHaveBeenLastCalledWith('p1', { repo: 'dono/site', entryColumnKey: 'todo', closedColumnKey: null, enabled: true }, 'local')
  })

  it('na alteração vale a fila da central do projeto, não a padrão', async () => {
    mocks.listCentrals.mockResolvedValue([central('col-fila')])
    mocks.getBoard.mockResolvedValue({ columns: [{ key: 'todo', name: 'A Fazer' }, { key: 'doing', name: 'Em Andamento' }, { key: 'done', name: 'Concluído' }, { key: 'col-fila', name: 'Fila' }], layout: [] })
    await expect(run('update_repository_link', { repo: 'dono/site', entryColumnKey: 'col-fila' })).rejects.toThrow(/abriria uma mesa/)
    await run('update_repository_link', { repo: 'dono/site', entryColumnKey: 'doing' })
    expect(mocks.updateLink).toHaveBeenCalledTimes(1)
  })

  it('uma coluna de entrada antiga não impede desligar a sincronização', async () => {
    mocks.listLinks.mockResolvedValue([{ ...link, entryColumnKey: 'doing' }])
    await run('update_repository_link', { repo: 'dono/site', syncEnabled: false })
    expect(mocks.updateLink).toHaveBeenCalledWith('p1', expect.objectContaining({ entryColumnKey: 'doing', enabled: false }), 'local')
  })

  it('recusa alteração vazia e repositório sem vínculo', async () => {
    await expect(run('update_repository_link', { repo: 'dono/site' })).rejects.toThrow(/ao menos um campo/)
    await expect(run('update_repository_link', { repo: 'dono/novo', syncEnabled: true })).rejects.toThrow(/não está vinculado/)
    expect(mocks.updateLink).not.toHaveBeenCalled()
  })
})
