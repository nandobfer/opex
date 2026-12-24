import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Um guia por versão do código: reaproveitamento, respostas atrasadas, falhas e reinício (agente e git simulados). */

const mocks = vi.hoisted(() => ({
  readRevision: vi.fn(),
  runTurn: vi.fn(),
  host: vi.fn(),
  client: vi.fn(),
  remove: vi.fn(async () => undefined),
  create: vi.fn(),
  reply: vi.fn(async () => undefined),
  publish: vi.fn(async () => undefined),
  background: [] as Promise<unknown>[],
}))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR' } }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@/lib/after-response', () => ({ runAfterResponse: (_label: string, task: () => Promise<unknown>) => void mocks.background.push(task()) }))
vi.mock('@/lib/db/models/Agentic', async () => ({ AgenticWorkbench: (await import('../../helpers/memory-model')).memoryModel() }))
vi.mock('@/features/delivery-guide/server/models', async () => ({ DeliveryGuide: (await import('../../helpers/memory-model')).memoryModel(), deliveryGuideDb: vi.fn(async () => undefined) }))
vi.mock('@/features/delivery-guide/server/revision', () => ({ EMPTY_REVISION: 'empty', readRevision: mocks.readRevision }))
vi.mock('@/features/agentic/server/centrals', async () => {
  const { defaultCentralConfig } = await import('@/features/agentic/schemas')
  return { loadCentral: vi.fn(async () => ({ config: defaultCentralConfig('/repo') })), publishAgentic: mocks.publish }
})
vi.mock('@/features/agentic/server/settings', async () => ({ loadAgenticSettings: vi.fn(async () => ({ settings: (await import('@/features/agentic/schemas')).DEFAULT_AGENTIC_SETTINGS })) }))
vi.mock('@/features/architect-agent/server/generate', () => ({ withTimeout: (promise: Promise<unknown>) => promise }))
vi.mock('@/features/sentinel-agent/server/host-shell', () => ({ runHostCommandFull: mocks.host }))
vi.mock('@/features/tasks/server/service', () => ({ getTask: vi.fn(async () => ({ description: 'Pedido', technicalSpec: null })) }))
vi.mock('@/lib/ai/opencode-run', () => ({ runAgentTurn: mocks.runTurn }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client', () => ({ getOpencodeClient: mocks.client }))

import { AgenticWorkbench } from '@/lib/db/models/Agentic'
import { DeliveryGuide } from '@/features/delivery-guide/server/models'
import { cleanupDeliveryGuides, ensureDeliveryGuide, getDeliveryGuide, requestDeliveryGuide } from '@/features/delivery-guide/server/guides'
import { DELIVERY_GUIDE_SESSION_PERMISSIONS } from '@/features/delivery-guide/permission-policy'

type Docs = { docs: Record<string, unknown>[]; create: (doc: Record<string, unknown>) => Promise<{ _id: string }> }
const benches = AgenticWorkbench as unknown as Docs
const guides = DeliveryGuide as unknown as Docs

const answer = (...titles: string[]) => JSON.stringify({ items: titles.map((title) => ({ title, where: 'Topo', steps: ['Clique'], expected: 'Abre' })) })
const succeeded = (text: string) => ({ outcome: 'succeeded', text, message: null })
const version = (name: string) => ({ fingerprint: name, tree: `tree-${name}`, base: 'base' })
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}
let id = ''

beforeEach(async () => {
  vi.clearAllMocks()
  benches.docs.length = 0
  guides.docs.length = 0
  mocks.background.length = 0
  mocks.readRevision.mockResolvedValue(version('v1'))
  mocks.runTurn.mockResolvedValue(succeeded(answer('Mudança 1', 'Mudança 2')))
  mocks.host.mockResolvedValue({ exitCode: 0, output: 'DONE\n' })
  mocks.remove.mockResolvedValue(undefined)
  let sessions = 0
  mocks.create.mockImplementation(async () => ({ id: `ses-${++sessions}` }))
  mocks.client.mockResolvedValue({ session: { create: mocks.create, remove: mocks.remove, form: { cancel: vi.fn() } }, permission: { reply: mocks.reply } })
  id = String((await benches.create({ centralId: 'c1', taskId: 't1', taskCode: 'OPE-1', taskTitle: 'Tarefa', stage: 'building', runState: 'running', kind: 'repo', worktreePath: '/repo/wt', plans: [{ version: 1, text: 'Plano', feedback: null }] }))._id)
})
const stage = (value: string) => Object.assign(benches.docs[0]!, { stage: value })

describe('geração', () => {
  it('gera o guia da versão numa sessão própria só de leitura e exclui a sessão', async () => {
    await ensureDeliveryGuide(id)
    const dto = await getDeliveryGuide(id)
    expect(dto).toMatchObject({ state: 'done', previous: false, error: null, canGenerate: false })
    expect(dto.items.map((item) => item.title)).toEqual(['Mudança 1', 'Mudança 2'])
    expect(mocks.create.mock.calls[0]![0]).toMatchObject({ location: { directory: '/repo' }, permissions: [...DELIVERY_GUIDE_SESSION_PERMISSIONS] })
    expect(mocks.remove).toHaveBeenCalledWith({ sessionID: 'ses-1' }, expect.anything())
    expect(guides.docs[0]!.sessions).toEqual([])
    expect(benches.docs[0]).toMatchObject({ stage: 'building', runState: 'running' })
  })

  it('recusa com mensagem o que não for leitura do git', async () => {
    mocks.runTurn.mockImplementation(async (_client: unknown, _request: unknown, hooks: { onPermission: (p: unknown) => Promise<void> }) => {
      await hooks.onPermission({ id: 'p1', action: 'shell', resources: ['git log abc'] })
      await hooks.onPermission({ id: 'p2', action: 'shell', resources: ['git push'] })
      return succeeded(answer('A'))
    })
    await ensureDeliveryGuide(id)
    const replies = mocks.reply.mock.calls as unknown as [Record<string, unknown>][]
    expect(replies[0]![0]).toMatchObject({ requestID: 'p1', decision: 'once' })
    expect(replies[1]![0]).toMatchObject({ requestID: 'p2', decision: 'reject', message: expect.stringContaining('só lê') })
  })

  it('o PR reaproveita o guia da mesma versão: o agente é chamado uma vez', async () => {
    await ensureDeliveryGuide(id)
    stage('opening_pr')
    await ensureDeliveryGuide(id)
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect(guides.docs).toHaveLength(1)
  })

  it('o PR também reaproveita o guia que ainda está sendo gerado', async () => {
    const turn = deferred<unknown>()
    mocks.runTurn.mockReturnValue(turn.promise)
    const first = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.runTurn).toHaveBeenCalled())
    stage('opening_pr')
    await ensureDeliveryGuide(id)
    expect((await getDeliveryGuide(id)).state).toBe('generating')
    turn.resolve(succeeded(answer('A')))
    await first
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect((await getDeliveryGuide(id)).items).toHaveLength(1)
  })

  it('código novo substitui os itens, sem acumular; voltar à versão antiga reaproveita o guia dela', async () => {
    await ensureDeliveryGuide(id)
    mocks.readRevision.mockResolvedValue(version('v2'))
    mocks.runTurn.mockResolvedValue(succeeded(answer('Só a nova')))
    await ensureDeliveryGuide(id)
    expect((await getDeliveryGuide(id)).items.map((item) => item.title)).toEqual(['Só a nova'])
    mocks.readRevision.mockResolvedValue(version('v1'))
    await ensureDeliveryGuide(id)
    expect((await getDeliveryGuide(id)).items).toHaveLength(2)
    expect(mocks.runTurn).toHaveBeenCalledTimes(2)
  })

  it('resposta atrasada da versão anterior é descartada', async () => {
    const old = deferred<unknown>()
    mocks.runTurn.mockReturnValueOnce(old.promise)
    const first = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.runTurn).toHaveBeenCalledTimes(1))
    const signal = (mocks.runTurn.mock.calls[0]![1] as { signal: AbortSignal }).signal
    mocks.readRevision.mockResolvedValue(version('v2'))
    mocks.runTurn.mockResolvedValue(succeeded(answer('Nova')))
    await ensureDeliveryGuide(id)
    expect(signal.aborted).toBe(true)
    old.resolve(succeeded(answer('Velha')))
    await first
    expect((await getDeliveryGuide(id)).items.map((item) => item.title)).toEqual(['Nova'])
    expect(guides.docs.find((doc) => doc.fingerprint === 'v1')).toMatchObject({ state: 'superseded', items: [] })
  })

  it('sem mudanças não chama o agente', async () => {
    mocks.readRevision.mockResolvedValue(version('empty'))
    await ensureDeliveryGuide(id)
    expect(mocks.runTurn).not.toHaveBeenCalled()
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'empty', canGenerate: false })
  })
})

describe('conferência e correção', () => {
  it('pede uma correção; o nome que continuar sem confirmação fica marcado', async () => {
    const invented = JSON.stringify({ items: [{ title: 'A', where: 'Topo', steps: ['x'], expected: 'y', controls: ['Inventado'], route: { path: '/a', file: 'src/app/a/page.tsx' } }] })
    mocks.runTurn.mockResolvedValue(succeeded(invented))
    mocks.host.mockResolvedValue({ exitCode: 0, output: 'OK r 0\nDONE\n' })
    await ensureDeliveryGuide(id)
    expect(mocks.runTurn).toHaveBeenCalledTimes(2)
    expect((mocks.runTurn.mock.calls[1]![1] as { text: string }).text).toContain('Inventado')
    expect((await getDeliveryGuide(id)).items[0]).toMatchObject({ unconfirmed: ['Inventado'], previewPath: null })
  })

  it('resposta ilegível ganha uma segunda chance e depois vira falha', async () => {
    mocks.runTurn.mockResolvedValue(succeeded('não sei'))
    await ensureDeliveryGuide(id)
    expect(mocks.runTurn).toHaveBeenCalledTimes(2)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'failed', canGenerate: true, error: expect.stringContaining('guia válido') })
  })
})

describe('falhas não chegam à mesa', () => {
  it('OpenCode fora do ar: nunca lança, mostra a falha e deixa tentar de novo', async () => {
    mocks.client.mockRejectedValue(new Error('OpenCode indisponível'))
    await expect(ensureDeliveryGuide(id)).resolves.toBeUndefined()
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'failed', error: 'OpenCode indisponível', canGenerate: true })
    expect(benches.docs[0]).toMatchObject({ stage: 'building', runState: 'running' })
  })

  it('para depois de duas tentativas automáticas; o Tentar novamente do dono sempre gera', async () => {
    mocks.runTurn.mockResolvedValue({ outcome: 'failed', text: '', message: 'sem crédito' })
    for (let index = 0; index < 4; index++) await ensureDeliveryGuide(id)
    expect(guides.docs[0]).toMatchObject({ state: 'failed', autoAttempts: 2, error: 'sem crédito' })
    const calls = mocks.runTurn.mock.calls.length
    mocks.runTurn.mockResolvedValue(succeeded(answer('Agora foi')))
    expect((await requestDeliveryGuide(id)).state).toBe('generating')
    await Promise.all(mocks.background)
    expect(mocks.runTurn.mock.calls.length).toBe(calls + 1)
    expect((await getDeliveryGuide(id)).state).toBe('done')
    await expect(requestDeliveryGuide(id)).rejects.toThrow('não pode ser gerado')
  })

  it('não conseguir conferir a versão mantém os itens, avisados como da versão anterior', async () => {
    await ensureDeliveryGuide(id)
    mocks.readRevision.mockRejectedValue(new Error('sem worktree'))
    await ensureDeliveryGuide(id)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, error: 'sem worktree', canGenerate: true })
  })

  it('sessão que não pôde ser excluída fica guardada e sai na próxima geração', async () => {
    mocks.remove.mockRejectedValue(new Error('fora do ar'))
    await ensureDeliveryGuide(id)
    expect(guides.docs[0]!.sessions).toEqual(['ses-1'])
    mocks.remove.mockResolvedValue(undefined)
    mocks.readRevision.mockResolvedValue(version('v2'))
    await ensureDeliveryGuide(id)
    expect(guides.docs.every((doc) => (doc.sessions as string[]).length === 0)).toBe(true)
  })
})

describe('reinício do processo', () => {
  const orphan = async (beat: Date) => {
    const guide = await guides.create({ workbenchId: id, taskId: 't1', taskCode: 'OPE-1', ...version('v1'), state: 'generating', items: [], error: null, runId: 'outro', autoAttempts: 1, heartbeatAt: beat, startedAt: beat, sessions: [] })
    Object.assign(benches.docs[0]!, { deliveryGuide: { id: String(guide._id), checkedAt: new Date(), error: null } })
  }

  it('geração viva em outro processo não é tomada', async () => {
    await orphan(new Date())
    await ensureDeliveryGuide(id)
    expect(mocks.runTurn).not.toHaveBeenCalled()
    expect((await getDeliveryGuide(id)).state).toBe('generating')
  })

  it('sem batimento aparece como interrompida e o gatilho seguinte gera de novo', async () => {
    await orphan(new Date(Date.now() - 10 * 60_000))
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'interrupted', canGenerate: true })
    await ensureDeliveryGuide(id)
    expect((await getDeliveryGuide(id)).state).toBe('done')
  })
})

describe('mesa concluída ou excluída', () => {
  it('concluída com falha: tenta de novo pela versão guardada, sem ler o worktree', async () => {
    mocks.runTurn.mockResolvedValue({ outcome: 'failed', text: '', message: 'x' })
    await ensureDeliveryGuide(id)
    stage('done')
    mocks.readRevision.mockClear()
    mocks.runTurn.mockResolvedValue(succeeded(answer('A')))
    await requestDeliveryGuide(id)
    await Promise.all(mocks.background)
    expect(mocks.readRevision).not.toHaveBeenCalled()
    expect((await getDeliveryGuide(id)).state).toBe('done')
  })

  it('exclusão encerra a geração, exclui a sessão e apaga os guias', async () => {
    const turn = deferred<unknown>()
    mocks.runTurn.mockReturnValue(turn.promise)
    const running = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.runTurn).toHaveBeenCalled())
    await cleanupDeliveryGuides(id)
    expect(mocks.remove).toHaveBeenCalledWith({ sessionID: 'ses-1' }, expect.anything())
    expect(guides.docs).toHaveLength(0)
    turn.resolve(succeeded(answer('Tarde demais')))
    await running
    expect(guides.docs).toHaveLength(0)
  })
})
