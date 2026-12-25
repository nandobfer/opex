import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Uma execução automática por mesa, conferência da versão sem agente e geração manual (agente e git simulados).
 * As execuções são contadas pelas sessões do agente criadas (`runs`), não por turnos nem por chamadas ao gancho.
 */

const mocks = vi.hoisted(() => ({
  readRevision: vi.fn(),
  readPublished: vi.fn(),
  /** Simula outro processo: a fila em memória não serializa as conferências. */
  otherProcess: false,
  runTurn: vi.fn(),
  host: vi.fn(),
  client: vi.fn(),
  remove: vi.fn(async () => undefined),
  create: vi.fn(),
  reply: vi.fn(async () => undefined),
  publish: vi.fn(async () => undefined),
  background: [] as Promise<unknown>[],
  restore: vi.fn(),
  removeDir: vi.fn(async () => undefined),
}))
vi.mock('@/features/agentic/server/plugin-workflow', () => ({ restorePluginRepository: mocks.restore, removePluginWorkDir: mocks.removeDir }))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR' } }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@/lib/after-response', () => ({ runAfterResponse: (_label: string, task: () => Promise<unknown>) => void mocks.background.push(task()) }))
vi.mock('@/lib/db/models/Agentic', async () => {
  const model = (await import('../../helpers/memory-model')).memoryModel()
  type Fields = { $set?: Record<string, unknown> }
  // Como o MongoDB: gravar `deliveryGuide.campo` com o pai nulo é erro (o modelo em memória criaria o objeto).
  const strict = <T extends (filter: Record<string, unknown>, update: Record<string, unknown>) => unknown>(write: T) =>
    ((filter: Record<string, unknown>, update: Fields) => {
      const doc = model.docs.find((item) => String(item._id) === String(filter._id))
      for (const path of Object.keys(update.$set ?? {})) {
        const [parent, child] = path.split('.')
        if (child && doc && doc[parent!] === null) throw new Error(`Cannot create field '${child}' in element {${parent}: null}`)
      }
      return write(filter, update)
    }) as unknown as T
  return { AgenticWorkbench: { ...model, updateOne: strict(model.updateOne), findOneAndUpdate: strict(model.findOneAndUpdate) } }
})
vi.mock('@/features/delivery-guide/server/models', async () => ({ DeliveryGuide: (await import('../../helpers/memory-model')).memoryModel(), deliveryGuideDb: vi.fn(async () => undefined) }))
vi.mock('@/features/delivery-guide/server/revision', async (original) => ({ ...(await original<typeof import('@/features/delivery-guide/server/revision')>()), readRevision: mocks.readRevision, readPublishedRevision: mocks.readPublished }))
vi.mock('@/features/delivery-guide/server/registry', async (original) => {
  const actual = await original<typeof import('@/features/delivery-guide/server/registry')>()
  return {
    ...actual,
    withGuideLock: (id: string, task: () => Promise<unknown>) => (mocks.otherProcess ? task() : actual.withGuideLock(id, task)),
    abortWorkbenchRuns: (id: string, except?: string) => (mocks.otherProcess ? undefined : actual.abortWorkbenchRuns(id, except)),
  }
})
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
import { checkDeliveryGuide, cleanupDeliveryGuides, ensureDeliveryGuide, getDeliveryGuide, requestDeliveryGuide } from '@/features/delivery-guide/server/guides'
import { toWorkbenchDto } from '@/features/agentic/server/dto'
import type { IAgenticWorkbench } from '@/lib/db/models/Agentic'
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
/** Execuções do agente: uma sessão por execução. */
const runs = () => mocks.create.mock.calls.length
/** Geração pedida pelo dono, até o fim. */
const generate = async () => {
  await requestDeliveryGuide(id)
  await Promise.all(mocks.background)
}

beforeEach(async () => {
  vi.clearAllMocks()
  benches.docs.length = 0
  guides.docs.length = 0
  mocks.background.length = 0
  mocks.otherProcess = false
  mocks.publish.mockResolvedValue(undefined)
  mocks.readPublished.mockReset()
  mocks.readRevision.mockResolvedValue(version('v1'))
  mocks.runTurn.mockResolvedValue(succeeded(answer('Mudança 1', 'Mudança 2')))
  mocks.host.mockResolvedValue({ exitCode: 0, output: 'DONE\n' })
  mocks.remove.mockResolvedValue(undefined)
  let sessions = 0
  mocks.create.mockImplementation(async () => ({ id: `ses-${++sessions}` }))
  mocks.client.mockResolvedValue({ session: { create: mocks.create, remove: mocks.remove, form: { cancel: vi.fn() } }, permission: { reply: mocks.reply } })
  id = String((await benches.create({ centralId: 'c1', taskId: 't1', taskCode: 'OPE-1', taskTitle: 'Tarefa', stage: 'building', runState: 'running', kind: 'repo', worktreePath: '/repo/wt', plans: [{ version: 1, text: 'Plano', feedback: null }], deliveryGuide: null, guideAutoRun: null, guideTicket: 0 }))._id)
})
const stage = (value: string) => Object.assign(benches.docs[0]!, { stage: value })

describe('geração', () => {
  it('gera o guia da versão numa sessão própria só de leitura e exclui a sessão', async () => {
    await ensureDeliveryGuide(id)
    const dto = await getDeliveryGuide(id)
    // O número acompanha o da mesa: é por ele que a tela liga o guia à prévia.
    expect(dto).toMatchObject({ state: 'done', previous: false, error: null, canGenerate: false, ticket: benches.docs[0]!.guideTicket })
    expect(dto.items.map((item) => item.title)).toEqual(['Mudança 1', 'Mudança 2'])
    expect(mocks.create.mock.calls[0]![0]).toMatchObject({ location: { directory: '/repo' }, permissions: [...DELIVERY_GUIDE_SESSION_PERMISSIONS] })
    expect(mocks.remove).toHaveBeenCalledWith({ sessionID: 'ses-1' }, expect.anything())
    expect(guides.docs[0]!.sessions).toEqual([])
    expect(benches.docs[0]).toMatchObject({ stage: 'building', runState: 'running' })
  })

  it('recusa com mensagem o que não for leitura do git', async () => {
    mocks.runTurn.mockImplementation(async (_client: unknown, _request: unknown, hooks: { onPermission: (p: unknown) => Promise<void> }) => {
      await hooks.onPermission({ id: 'p1', action: 'shell', resources: ['git show tree-v1:src/a.ts'] })
      await hooks.onPermission({ id: 'p2', action: 'shell', resources: ['git push'] })
      await hooks.onPermission({ id: 'p3', action: 'shell', resources: ["git grep 'Exportar'"] })
      await hooks.onPermission({ id: 'p4', action: 'shell', resources: ["git grep 'Exportar' tree-v2"] })
      return succeeded(answer('A'))
    })
    await ensureDeliveryGuide(id)
    const replies = mocks.reply.mock.calls as unknown as [Record<string, unknown>][]
    expect(replies[0]![0]).toMatchObject({ requestID: 'p1', decision: 'once' })
    expect(replies[1]![0]).toMatchObject({ requestID: 'p2', decision: 'reject', message: expect.stringContaining('só lê') })
    // Sem a árvore reservada, a busca leria o checkout ativo; com outra, a versão de outra mesa.
    expect(replies.slice(2).map(([reply]) => reply.decision)).toEqual(['reject', 'reject'])
  })

  it('o PR reaproveita o guia da mesma versão: o agente é chamado uma vez', async () => {
    await ensureDeliveryGuide(id)
    stage('opening_pr')
    await ensureDeliveryGuide(id)
    expect(runs()).toBe(1)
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

  it('código novo não chama o agente: o guia fica como da versão anterior e só o dono gera outro', async () => {
    await ensureDeliveryGuide(id)
    mocks.readRevision.mockResolvedValue(version('v2'))
    mocks.runTurn.mockResolvedValue(succeeded(answer('Só a nova')))
    // Fim do build, PR, conflito e CI conferem; prévia e PR recomeçados encontram a execução automática já gasta.
    await checkDeliveryGuide(id)
    await ensureDeliveryGuide(id)
    expect(runs()).toBe(1)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, checking: false, error: null, canGenerate: true, items: [{ title: 'Mudança 1' }, { title: 'Mudança 2' }] })
    await generate()
    expect(runs()).toBe(2)
    // Substitui os itens, sem acumular.
    expect(await getDeliveryGuide(id)).toMatchObject({ previous: false, canGenerate: false, items: [{ title: 'Só a nova' }] })
  })

  it('de volta a uma versão que já tem guia: o pedido do dono o reaproveita sem chamar o agente', async () => {
    await ensureDeliveryGuide(id)
    mocks.readRevision.mockResolvedValue(version('v2'))
    await checkDeliveryGuide(id)
    await generate()
    mocks.readRevision.mockResolvedValue(version('v1'))
    await checkDeliveryGuide(id)
    expect(await getDeliveryGuide(id)).toMatchObject({ previous: true, canGenerate: true })
    await generate()
    expect(runs()).toBe(2)
    expect(guides.docs).toHaveLength(2)
    expect(await getDeliveryGuide(id)).toMatchObject({ previous: false, canGenerate: false })
  })

  it('código que muda durante a geração: ela termina e o guia já nasce como da versão anterior', async () => {
    const turn = deferred<unknown>()
    mocks.runTurn.mockReturnValue(turn.promise)
    const first = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.runTurn).toHaveBeenCalledTimes(1))
    const signal = (mocks.runTurn.mock.calls[0]![1] as { signal: AbortSignal }).signal
    mocks.readRevision.mockResolvedValue(version('v2'))
    await checkDeliveryGuide(id)
    expect(signal.aborted).toBe(false)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'generating', canGenerate: false })
    turn.resolve(succeeded(answer('A')))
    await first
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, canGenerate: true, items: [{ title: 'A' }] })
    expect(runs()).toBe(1)
  })

  it('uma execução com várias mudanças: todos os itens entram, inclusive dois de mesmo título', async () => {
    const entry = (title: string, where: string) => ({ title, where, steps: ['Abra', 'Confira'], expected: 'Aparece' })
    mocks.runTurn.mockResolvedValue(succeeded(JSON.stringify({ items: [entry('Botão Exportar', 'Tarefas'), entry('Botão Exportar', 'Orçamentos'), entry('Filtro', 'Tarefas'), entry('Rótulo', 'Perfil')] })))
    await ensureDeliveryGuide(id)
    expect((await getDeliveryGuide(id)).items.map((item) => `${item.title}/${item.where}`)).toEqual(['Botão Exportar/Tarefas', 'Botão Exportar/Orçamentos', 'Filtro/Tarefas', 'Rótulo/Perfil'])
    expect(runs()).toBe(1)
  })

  it('sem mudanças não chama o agente', async () => {
    mocks.readRevision.mockResolvedValue(version('empty'))
    await ensureDeliveryGuide(id)
    expect(mocks.runTurn).not.toHaveBeenCalled()
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'empty', previous: false, canGenerate: false })
  })

  it('"nenhuma mudança" com código alterado depois: avisa e deixa o dono gerar, sem execução automática', async () => {
    mocks.readRevision.mockResolvedValue(version('empty'))
    await ensureDeliveryGuide(id)
    mocks.readRevision.mockResolvedValue(version('v1'))
    await ensureDeliveryGuide(id)
    expect(runs()).toBe(0)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'empty', previous: true, canGenerate: true })
    await generate()
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false })
  })
})

describe('ligação com a prévia da mesa', () => {
  const mesa = () => toWorkbenchDto({ ...benches.docs[0], plans: [], startedAt: new Date(), updatedAt: new Date() } as unknown as IAgenticWorkbench)

  it('a prévia publicada sai com número maior que o da resposta do guia já lida, e os dois voltam a bater na conferência', async () => {
    await ensureDeliveryGuide(id)
    const cached = await getDeliveryGuide(id)
    expect(cached.ticket).toBe(mesa().guideTicket)
    // Mesma gravação do fim do build (`guideCheckPending`).
    await AgenticWorkbench.updateOne({ _id: id }, { $set: { stage: 'preview', previewUrl: 'http://h:1', previewHealthy: true }, $inc: { guideTicket: 1 } })
    expect(mesa().guideTicket).toBeGreaterThan(cached.ticket)
    await checkDeliveryGuide(id)
    expect((await getDeliveryGuide(id)).ticket).toBe(mesa().guideTicket)
  })
})

describe('conferência e correção', () => {
  const entry = (title: string, controls: string[]) => ({ title, where: 'Topo', steps: [`Clique em ${controls[0]}`], expected: 'Abre', controls })
  const mixed = JSON.stringify({ items: [entry('Válida', ['Existe']), entry('Inventada', ['Não existe'])] })
  const onlyFirst = { exitCode: 0, output: 'OK c 0 0\nDONE\n' }

  it.each([
    ['repete o nome', () => succeeded(mixed)],
    ['não responde', () => ({ outcome: 'failed', text: '', message: 'caiu' })],
  ])('correção que %s: a mudança inventada sai da lista e o guia fica incompleto, com nova tentativa', async (_case, second) => {
    mocks.runTurn.mockResolvedValueOnce(succeeded(mixed)).mockResolvedValueOnce(second())
    mocks.host.mockResolvedValue(onlyFirst)
    await ensureDeliveryGuide(id)
    expect((mocks.runTurn.mock.calls[1]![1] as { text: string }).text).toContain('Não existe')
    const dto = await getDeliveryGuide(id)
    expect(dto).toMatchObject({ state: 'done', omitted: 1, canGenerate: true })
    expect(dto.items.map((item) => item.title)).toEqual(['Válida'])
    // O gatilho seguinte não gasta outra execução; só o dono pede de novo.
    await ensureDeliveryGuide(id)
    expect(mocks.runTurn).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['nos passos', { steps: ['Clique em “exportar seleção”'] }],
    ['em onde encontrar', { where: 'Botão Exportar seleção, no topo' }],
    ['no que é preciso', { requirements: ['Ver o botão Exportar seleção'] }],
    ['em minúsculas, sem aspas nem "clique em" antes', { steps: ['Localize exportar seleção no rodapé e clique nele'] }],
    ['depois de um "para" de direção', { steps: ['Vá direto para exportar seleção no rodapé e clique nele'] }],
    ['como ação no começo da frase e manda selecioná-lo', { steps: ['Para exportar seleção, selecione-o no menu de ações'] }],
    ['como ação e remete a ele sem dizer o nome', { steps: ['Para exportar seleção, clique na opção correspondente no menu de ações'] }],
    ['como ação de uma tecla que manda não pressionar', { steps: ['Não pressione Escape para exportar seleção; confira se o foco volta ao botão de abertura'] }],
    ['como ação de uma tecla negada com "então"', { steps: ['Para exportar seleção, evite então pressionar Escape; confira se o foco volta ao botão de abertura'] }],
    ['como ação e só cita uma tecla para descartá-la', { steps: ['Para exportar seleção, sem usar Enter, selecione-o no menu de ações'] }],
  ])('correção que tira o nome inventado só de "controls" e o mantém %s: a mudança também sai', async (_case, patch) => {
    const invented = entry('Exportação', ['Exportar seleção'])
    const evasive = { ...invented, steps: ['Abra a lista'], controls: [], ...patch }
    mocks.runTurn.mockResolvedValueOnce(succeeded(JSON.stringify({ items: [entry('Válida', ['Existe']), invented] }))).mockResolvedValueOnce(succeeded(JSON.stringify({ items: [entry('Válida', ['Existe']), evasive] })))
    mocks.host.mockResolvedValue(onlyFirst)
    await ensureDeliveryGuide(id)
    const dto = await getDeliveryGuide(id)
    expect(dto).toMatchObject({ state: 'done', omitted: 1, canGenerate: true })
    expect(dto.items.map((item) => item.title)).toEqual(['Válida'])
  })

  it.each([
    ['dois espaços', 'Exportar  seleção'],
    ['espaço que não quebra', 'Exportar\u00a0seleção'],
    ['quebra de linha', 'Exportar \n seleção'],
  ])('o mesmo rótulo com %s continua reconhecido: a leitura da resposta já junta os espaços, como a tela', async (_case, label) => {
    const invented = entry('Exportação', ['Exportar seleção'])
    mocks.runTurn.mockResolvedValueOnce(succeeded(JSON.stringify({ items: [entry('Válida', ['Existe']), invented] }))).mockResolvedValueOnce(succeeded(JSON.stringify({ items: [entry('Válida', ['Existe']), { ...invented, steps: [`Clique em ${label}`], controls: [] }] })))
    mocks.host.mockResolvedValue(onlyFirst)
    await ensureDeliveryGuide(id)
    const dto = await getDeliveryGuide(id)
    expect(dto).toMatchObject({ state: 'done', omitted: 1, canGenerate: true })
    expect(dto.items.map((item) => item.title)).toEqual(['Válida'])
  })

  it.each([
    ['fica quando só usa a expressão em texto corrido e o botão citado existe', 'Clique em Aplicar para salvar alterações', ['Aplicar'], { state: 'done', omitted: 0, items: [{ title: 'Edição' }] }],
    ['fica quando a ação traz só o lugar dela ("neste campo")', 'Clique em Aplicar para salvar alterações neste campo', ['Aplicar'], { state: 'done', omitted: 0, items: [{ title: 'Edição' }] }],
    ['fica quando o pronome retoma o controle confirmado', 'Para salvar alterações, localize a opção Aplicar e selecione-a', ['Aplicar'], { state: 'done', omitted: 0, items: [{ title: 'Edição' }] }],
    ['fica quando manda pressionar Esc, sem controle na tela', 'Para salvar alterações, pressione Esc', [], { state: 'done', omitted: 0, items: [{ title: 'Edição' }] }],
    ['fica quando manda pressionar Escape, sem controle na tela', 'Para salvar alterações, pressione Escape', [], { state: 'done', omitted: 0, items: [{ title: 'Edição' }] }],
    ['fica quando manda pressionar uma vez a tecla Esc, sem controle na tela', 'Para salvar alterações, pressione uma vez a tecla Esc', [], { state: 'done', omitted: 0, items: [{ title: 'Edição' }] }],
    ['fica quando manda pressionar Escape antes da finalidade', 'Pressione Escape para salvar alterações', [], { state: 'done', omitted: 0, items: [{ title: 'Edição' }] }],
    ['sai quando ainda manda clicar no botão inventado', 'Clique em Aplicar e depois em Salvar alterações', ['Aplicar'], { state: 'failed', items: [] }],
  ])('mudança corrigida %s', async (_case, step, controls, expected) => {
    mocks.runTurn.mockResolvedValueOnce(succeeded(JSON.stringify({ items: [entry('Edição', ['Salvar alterações'])] }))).mockResolvedValueOnce(succeeded(JSON.stringify({ items: [{ ...entry('Edição', controls), steps: [step] }] })))
    mocks.host.mockImplementation(async (_client: unknown, _directory: unknown, command: string) => ({ exitCode: 0, output: command.includes('Aplicar') ? 'OK c 0 0\nDONE\n' : 'DONE\n' }))
    await ensureDeliveryGuide(id)
    expect(await getDeliveryGuide(id)).toMatchObject(expected)
  })

  it.each([
    ['fica quando a parte nomeada desenha o ícone', 'Fechar painel', 'do painel “Sessões”', 'Painel', { state: 'done', omitted: 0, items: [{ title: 'Painel' }] }],
    ['sai quando fala da linha e a prova é do painel que a contém', 'Cancelar edição', 'no canto superior direito da linha', 'Painel', { state: 'failed', items: [] }],
    ['sai mesmo se a ação recusada na linha for de fechar', 'Fechar edição', 'no canto superior direito da linha', 'Painel', { state: 'failed', items: [] }],
    ['sai quando o X do painel não serve à ação', 'Cancelar edição', 'do painel “Sessões”', 'Painel', { state: 'failed', items: [] }],
    ['sai quando o X é de outro componente', 'Fechar painel', 'do painel “Sessões”', 'Linha', { state: 'failed', items: [] }],
    ['sai quando não diz qual tela o desenha', 'Fechar painel', 'do painel “Sessões”', null, { state: 'failed', items: [] }],
  ])('mudança corrigida que manda tocar no X %s', async (_case, rejected, place, component, expected) => {
    const steps = [`Em vez de pressionar Escape para ${rejected.toLowerCase()}, toque no X ${place}`]
    const closeIcon = component && [{ file: 'src/Painel.tsx', component }]
    mocks.runTurn.mockResolvedValueOnce(succeeded(JSON.stringify({ items: [entry('Painel', [rejected])] }))).mockResolvedValueOnce(succeeded(JSON.stringify({ items: [{ ...entry('Painel', []), steps, closeIcon }] })))
    const source = 'export function Painel() {\n  return <aside><h2>Sessões</h2><button aria-label="Fechar"><X /></button><Linha /></aside>\n}\nfunction Linha() {\n  return <form />\n}\n'
    mocks.host.mockImplementation(async (_client: unknown, _directory: unknown, command: string) => ({ exitCode: 0, output: command.startsWith('git show') ? source : 'DONE\n' }))
    await ensureDeliveryGuide(id)
    expect(await getDeliveryGuide(id)).toMatchObject(expected)
  })

  it.each([
    ['fica, sem pedir correção, quando nomeia a folha', 'da folha “Fork 2”', 1, { state: 'done', omitted: 0, items: [{ title: 'Fork' }] }],
    ['sai quando inventa o resto do título', 'da folha “Fork Configurações”', 2, { state: 'failed', items: [] }],
    ['sai quando fala da linha', 'no canto superior direito da linha', 2, { state: 'failed', items: [] }],
  ])('mudança com o X de uma folha de título com número %s', async (_case, place, turns, expected) => {
    const closeIcon = [{ file: 'src/ForkBar.tsx', component: 'ForkBar' }, { file: 'src/Folha.tsx', component: 'Folha' }]
    const answer = () => succeeded(JSON.stringify({ items: [{ ...entry('Fork', ['X']), steps: [`Toque no X ${place}`], closeIcon }] }))
    for (let turn = 0; turn < turns; turn++) mocks.runTurn.mockResolvedValueOnce(answer())
    const sources = { ForkBar: 'import { Folha } from "./Folha"\nexport function ForkBar() {\n  return <Folha title={`Fork ${fork.number}`} />\n}\n', Folha: 'export function Folha() {\n  return <button aria-label="Fechar"><X /></button>\n}\n' }
    mocks.host.mockImplementation(async (_client: unknown, _directory: unknown, command: string) => ({ exitCode: 0, output: command.startsWith('git show') ? sources[command.includes('ForkBar') ? 'ForkBar' : 'Folha'] : 'DONE\n' }))
    await ensureDeliveryGuide(id)
    expect(await getDeliveryGuide(id)).toMatchObject(expected)
    expect(mocks.runTurn).toHaveBeenCalledTimes(turns)
  })

  it('correção que troca mesmo o nome fica no guia, inclusive se o resultado esperado disser que o antigo sumiu', async () => {
    const fixed = { ...entry('Exportação', ['Exportar']), expected: 'O botão “Exportar seleção” não aparece mais' }
    mocks.runTurn.mockResolvedValueOnce(succeeded(JSON.stringify({ items: [entry('Exportação', ['Exportar seleção'])] }))).mockResolvedValueOnce(succeeded(JSON.stringify({ items: [fixed] })))
    mocks.host.mockResolvedValueOnce({ exitCode: 0, output: 'ok\n' }).mockResolvedValueOnce({ exitCode: 0, output: 'DONE\n' }).mockResolvedValueOnce({ exitCode: 0, output: 'OK c 0 0\nDONE\n' })
    await ensureDeliveryGuide(id)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', omitted: 0, items: [{ title: 'Exportação' }] })
  })

  it('nova tentativa do guia incompleto: completa a lista ou, se falhar, mantém o que já valia', async () => {
    mocks.runTurn.mockResolvedValue(succeeded(mixed))
    mocks.host.mockResolvedValue(onlyFirst)
    await ensureDeliveryGuide(id)
    mocks.runTurn.mockResolvedValue({ outcome: 'failed', text: '', message: 'sem crédito' })
    await requestDeliveryGuide(id)
    await Promise.all(mocks.background)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', omitted: 1, error: 'sem crédito', canGenerate: true, items: [{ title: 'Válida' }] })
    mocks.runTurn.mockResolvedValue(succeeded(answer('Válida', 'Corrigida')))
    await requestDeliveryGuide(id)
    await Promise.all(mocks.background)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', omitted: 0, error: null, canGenerate: false })
    expect((await getDeliveryGuide(id)).items).toHaveLength(2)
  })

  it('sem nenhuma mudança confirmada vira falha, não "Entregue (0)"', async () => {
    mocks.runTurn.mockResolvedValue(succeeded(JSON.stringify({ items: [entry('Inventada', ['Não existe'])] })))
    await ensureDeliveryGuide(id)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'failed', items: [], canGenerate: true, error: expect.stringContaining('não foram encontrados') })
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

  it('falha do agente: nenhum gatilho tenta de novo; o Tentar novamente do dono gera', async () => {
    mocks.runTurn.mockResolvedValue({ outcome: 'failed', text: '', message: 'sem crédito' })
    for (let index = 0; index < 3; index++) await ensureDeliveryGuide(id)
    await checkDeliveryGuide(id)
    expect(runs()).toBe(1)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'failed', error: 'sem crédito', canGenerate: true })
    mocks.runTurn.mockResolvedValue(succeeded(answer('Agora foi')))
    expect((await requestDeliveryGuide(id)).state).toBe('generating')
    await Promise.all(mocks.background)
    expect(runs()).toBe(2)
    expect((await getDeliveryGuide(id)).state).toBe('done')
    await expect(requestDeliveryGuide(id)).rejects.toThrow('não pode ser gerado')
  })

  it('OpenCode fora do ar antes de ler o código: a execução automática é gasta, o motivo fica na aba e o dono tenta de novo', async () => {
    mocks.client.mockRejectedValueOnce(new Error('OpenCode indisponível'))
    await ensureDeliveryGuide(id)
    expect(guides.docs).toHaveLength(0)
    // O fim do build confere a versão com sucesso: o motivo continua e o agente não é chamado.
    await checkDeliveryGuide(id)
    await ensureDeliveryGuide(id)
    expect(runs()).toBe(0)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'failed', error: 'OpenCode indisponível', canGenerate: true })
    await generate()
    expect(runs()).toBe(1)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', error: null })
  })

  it('não conseguir conferir a versão mantém os itens, avisados como da versão anterior', async () => {
    await ensureDeliveryGuide(id)
    mocks.readRevision.mockRejectedValue(new Error('sem worktree'))
    await checkDeliveryGuide(id)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, error: 'sem worktree', canGenerate: true })
  })

  it('sessão que não pôde ser excluída fica guardada e sai na próxima geração', async () => {
    mocks.remove.mockRejectedValue(new Error('fora do ar'))
    await ensureDeliveryGuide(id)
    expect(guides.docs[0]!.sessions).toEqual(['ses-1'])
    mocks.remove.mockResolvedValue(undefined)
    mocks.readRevision.mockResolvedValue(version('v2'))
    await checkDeliveryGuide(id)
    await generate()
    expect(guides.docs.every((doc) => (doc.sessions as string[]).length === 0)).toBe(true)
  })
})

describe('reinício do processo', () => {
  const orphan = async (beat: Date) => {
    const guide = await guides.create({ workbenchId: id, taskId: 't1', taskCode: 'OPE-1', ...version('v1'), state: 'generating', items: [], error: null, runId: 'outro', ticket: 0, heartbeatAt: beat, startedAt: beat, sessions: [] })
    Object.assign(benches.docs[0]!, { deliveryGuide: { id: String(guide._id), ticket: 0, checkedAt: new Date(), error: null } })
  }

  it('geração viva em outro processo não é tomada', async () => {
    await orphan(new Date())
    await ensureDeliveryGuide(id)
    expect(mocks.runTurn).not.toHaveBeenCalled()
    expect((await getDeliveryGuide(id)).state).toBe('generating')
  })

  it('sem batimento aparece como interrompida: nenhum gatilho gera de novo, só o dono', async () => {
    await orphan(new Date(Date.now() - 10 * 60_000))
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'interrupted', canGenerate: true })
    await ensureDeliveryGuide(id)
    await checkDeliveryGuide(id)
    expect(runs()).toBe(0)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'interrupted', canGenerate: true })
    await generate()
    expect(runs()).toBe(1)
    expect((await getDeliveryGuide(id)).state).toBe('done')
  })

  it('queda depois de gastar a execução automática e antes de criar o guia: gerando, depois interrompida, sem outra automática', async () => {
    Object.assign(benches.docs[0]!, { guideAutoRun: { at: new Date(), error: null } })
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'generating', canGenerate: false })
    Object.assign(benches.docs[0]!, { guideAutoRun: { at: new Date(Date.now() - 10 * 60_000), error: null } })
    await ensureDeliveryGuide(id)
    expect(runs()).toBe(0)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'interrupted', canGenerate: true })
    await generate()
    expect((await getDeliveryGuide(id)).state).toBe('done')
  })

  it('mesa anterior à OPE-285, com guia e sem a versão conferida: não executa de novo e passa a comparar a versão', async () => {
    const at = new Date()
    const guide = await guides.create({ workbenchId: id, taskId: 't1', taskCode: 'OPE-1', ...version('v1'), state: 'done', items: [{ title: 'Antiga' }], omitted: 0, error: null, runId: 'velho', ticket: 0, heartbeatAt: at, startedAt: at, sessions: [] })
    Object.assign(benches.docs[0]!, { stage: 'preview', guideAutoRun: undefined, deliveryGuide: { id: String(guide._id), ticket: 0, checkedAt: at, error: null } })
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, canGenerate: false })
    mocks.readRevision.mockResolvedValue(version('v2'))
    await ensureDeliveryGuide(id)
    expect(runs()).toBe(0)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, canGenerate: true, items: [{ title: 'Antiga' }] })
  })
})

describe('versão publicada antes da conferência', () => {
  /** O que a mesa grava junto com a nova prévia. */
  const publishPreview = () => Object.assign(benches.docs[0]!, { stage: 'preview', runState: 'idle', guideTicket: (benches.docs[0]!.guideTicket as number) + 1, guideRequestedAt: new Date() })

  it('o guia antigo fica como da versão anterior até a leitura do código terminar', async () => {
    await ensureDeliveryGuide(id)
    publishPreview()
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, checking: true, canGenerate: false })
    const reading = deferred<unknown>()
    mocks.readRevision.mockReturnValue(reading.promise)
    const check = checkDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.readRevision).toHaveBeenCalledTimes(2))
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, checking: true })
    reading.resolve(version('v2'))
    await check
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, checking: false, error: null, canGenerate: true })
    expect(runs()).toBe(1)
  })

  it('código igual: o guia volta a valer sem chamar o agente de novo', async () => {
    await ensureDeliveryGuide(id)
    publishPreview()
    await checkDeliveryGuide(id)
    expect(await getDeliveryGuide(id)).toMatchObject({ previous: false, checking: false })
    expect(runs()).toBe(1)
  })

  it('conferência que nunca termina (processo caiu) deixa tentar de novo', async () => {
    await ensureDeliveryGuide(id)
    publishPreview()
    benches.docs[0]!.guideRequestedAt = new Date(Date.now() - 10 * 60_000)
    expect(await getDeliveryGuide(id)).toMatchObject({ previous: true, checking: false, canGenerate: true, error: expect.stringContaining('interrompida') })
  })

  it('só conferindo, sem guia: não diz que está gerando', async () => {
    Object.assign(benches.docs[0]!, { stage: 'preview', guideTicket: 1, guideRequestedAt: new Date() })
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'none', checking: true, canGenerate: false })
  })
})

describe('eventos simultâneos', () => {
  it.each([
    ['no mesmo processo', false],
    ['em processos diferentes', true],
  ])('%s: uma única execução', async (_case, otherProcess) => {
    mocks.otherProcess = otherProcess
    await Promise.all([ensureDeliveryGuide(id), ensureDeliveryGuide(id), checkDeliveryGuide(id), ensureDeliveryGuide(id)])
    expect(runs()).toBe(1)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false })
  })

  it.each([
    ['no mesmo processo', false],
    ['em outro processo', true],
  ])('fim do build durante a primeira leitura do código, %s: a execução única não se perde', async (_case, otherProcess) => {
    mocks.otherProcess = otherProcess
    const reading = deferred<unknown>()
    mocks.readRevision.mockReturnValueOnce(reading.promise).mockResolvedValue(version('v2'))
    const first = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.readRevision).toHaveBeenCalledTimes(1))
    // Mesma gravação do fim do build (`guideCheckPending`).
    await AgenticWorkbench.updateOne({ _id: id }, { $set: { stage: 'preview' }, $inc: { guideTicket: 1 } })
    const second = checkDeliveryGuide(id)
    reading.resolve(version('v1'))
    await Promise.all([first, second])
    expect(runs()).toBe(1)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, canGenerate: true, items: [{ title: 'Mudança 1' }, { title: 'Mudança 2' }] })
  })
})

describe('conferências em processos diferentes', () => {
  beforeEach(() => {
    mocks.otherProcess = true
  })

  it('conferência que leu a versão antiga e termina por último não toma o lugar da nova', async () => {
    await ensureDeliveryGuide(id)
    const reading = deferred<unknown>()
    mocks.readRevision.mockReturnValueOnce(reading.promise).mockResolvedValue(version('v2'))
    const old = checkDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.readRevision).toHaveBeenCalledTimes(2))
    await checkDeliveryGuide(id)
    reading.resolve(version('v1'))
    await old
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, canGenerate: true })
  })

  it('leitura antiga que falha também não marca erro na versão nova', async () => {
    await ensureDeliveryGuide(id)
    let fail: (error: Error) => void = () => undefined
    mocks.readRevision.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
    const old = checkDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.readRevision).toHaveBeenCalledTimes(2))
    await checkDeliveryGuide(id)
    fail(new Error('sem worktree'))
    await old
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, error: null })
  })

  /** Falha da execução automática: a partir daqui as gerações são do dono. */
  const failedGuide = async () => {
    mocks.runTurn.mockResolvedValueOnce({ outcome: 'failed', text: '', message: 'sem crédito' })
    await ensureDeliveryGuide(id)
    mocks.create.mockClear()
  }

  it('dois pedidos do dono ao mesmo tempo para a mesma versão: uma única execução', async () => {
    await failedGuide()
    const requests = [requestDeliveryGuide(id), requestDeliveryGuide(id)]
    await Promise.allSettled(requests)
    await Promise.all(mocks.background)
    expect(runs()).toBe(1)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false })
  })

  /** Para o pedido do dono depois de reservar a geração e antes de gravar o guia na mesa. */
  const pausedBeforeGuide = async () => {
    const paused = deferred<undefined>()
    const write = AgenticWorkbench.updateOne.bind(AgenticWorkbench) as unknown as (...args: unknown[]) => Promise<unknown>
    const spy = vi.spyOn(AgenticWorkbench, 'updateOne').mockImplementation((async (...args: unknown[]) => {
      if ('deliveryGuide.id' in ((args[1] as { $set: Record<string, unknown> }).$set ?? {})) {
        spy.mockImplementation(write as never)
        await paused.promise
      }
      return write(...args)
    }) as never)
    const old = requestDeliveryGuide(id)
    await vi.waitFor(() => expect(guides.docs.some((doc) => doc.state === 'generating')).toBe(true))
    return { old, resume: () => (paused.resolve(undefined), old), restore: () => spy.mockRestore() }
  }

  it('reserva adotada por um pedido mais novo da mesma versão: não é descartada e executa uma única vez', async () => {
    await ensureDeliveryGuide(id)
    mocks.create.mockClear()
    mocks.readRevision.mockResolvedValue(version('v2'))
    await checkDeliveryGuide(id)
    const { resume, restore } = await pausedBeforeGuide()
    await requestDeliveryGuide(id)
    expect(runs()).toBe(0)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'generating' })
    await resume()
    await Promise.all(mocks.background)
    restore()
    expect(runs()).toBe(1)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false })
  })

  it('reserva que perdeu a vez para a geração de outra versão é descartada sem executar o agente', async () => {
    await ensureDeliveryGuide(id)
    mocks.create.mockClear()
    mocks.readRevision.mockResolvedValue(version('v2'))
    await checkDeliveryGuide(id)
    const { resume, restore } = await pausedBeforeGuide()
    mocks.readRevision.mockResolvedValue(version('v3'))
    await generate()
    expect(runs()).toBe(1)
    // O pedido que perdeu avisa, em vez de responder como se tivesse gerado.
    await expect(resume()).rejects.toMatchObject({ status: 409, code: 'DELIVERY_GUIDE_SUPERSEDED' })
    await Promise.all(mocks.background)
    restore()
    expect(runs()).toBe(1)
    expect(guides.docs.find((doc) => doc.fingerprint === 'v2')).toMatchObject({ state: 'superseded' })
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false })
  })

  it('pedido mais antigo que grava o guia primeiro não derruba o mais novo, de outra versão', async () => {
    await ensureDeliveryGuide(id)
    mocks.create.mockClear()
    mocks.readRevision.mockResolvedValue(version('v2'))
    await checkDeliveryGuide(id)
    // O mais antigo lê a v2; o mais novo, a v3, e para antes de gravar o guia na mesa.
    const reading = deferred<unknown>()
    mocks.readRevision.mockReset().mockReturnValueOnce(reading.promise).mockResolvedValue(version('v3'))
    const older = requestDeliveryGuide(id)
    const { old: newer, resume, restore } = await pausedBeforeGuide()
    reading.resolve(version('v2'))
    await older
    const ofVersion = (name: string) => String(guides.docs.find((doc) => doc.fingerprint === name)!._id)
    expect((benches.docs[0]!.deliveryGuide as { id: string }).id).toBe(ofVersion('v2'))
    await resume()
    await newer
    await Promise.all(mocks.background)
    restore()
    expect((benches.docs[0]!.deliveryGuide as { id: string }).id).toBe(ofVersion('v3'))
    expect(guides.docs.find((doc) => doc.fingerprint === 'v3')).toMatchObject({ state: 'done' })
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, canGenerate: false })
  })

  it('pedido antigo que reaproveitaria um guia pronto também avisa que perdeu a vez', async () => {
    await ensureDeliveryGuide(id)
    mocks.readRevision.mockResolvedValue(version('v2'))
    await checkDeliveryGuide(id)
    const reading = deferred<unknown>()
    mocks.readRevision.mockReset().mockReturnValueOnce(reading.promise).mockResolvedValue(version('v2'))
    const requests = [requestDeliveryGuide(id), requestDeliveryGuide(id)] as const
    await requests[1]
    // O código tinha voltado à v1, que já tem guia, quando o antigo leu.
    reading.resolve(version('v1'))
    await expect(requests[0]).rejects.toMatchObject({ code: 'DELIVERY_GUIDE_SUPERSEDED' })
    await Promise.all(mocks.background)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false })
  })

  it('pedido do dono encerra a geração parada da versão anterior, e a resposta atrasada dela é descartada', async () => {
    const old = deferred<unknown>()
    mocks.runTurn.mockReturnValueOnce(old.promise)
    const first = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.runTurn).toHaveBeenCalledTimes(1))
    // O processo da primeira geração parou de dar sinal, mas ainda vai responder.
    const stale = new Date(Date.now() - 10 * 60_000)
    Object.assign(guides.docs[0]!, { heartbeatAt: stale, startedAt: stale })
    mocks.readRevision.mockResolvedValue(version('v2'))
    mocks.runTurn.mockResolvedValue(succeeded(answer('Nova')))
    await checkDeliveryGuide(id)
    await generate()
    old.resolve(succeeded(answer('Velha')))
    await first
    expect(guides.docs.find((doc) => doc.fingerprint === 'v1')).toMatchObject({ state: 'superseded', items: [] })
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, items: [{ title: 'Nova' }] })
  })
})

describe('versão que a prévia executa', () => {
  it('só o guia da mesma versão vale para os links, também depois de gerar de novo', async () => {
    await ensureDeliveryGuide(id)
    // Sem a versão registrada (prévia anterior à OPE-285 ou leitura que falhou), não há como afirmar.
    expect((await getDeliveryGuide(id)).onPreview).toBe(false)
    Object.assign(benches.docs[0]!, { stage: 'pr_open', previewFingerprint: 'v1' })
    expect(await getDeliveryGuide(id)).toMatchObject({ previous: false, onPreview: true })
    mocks.readRevision.mockResolvedValue(version('v2'))
    await checkDeliveryGuide(id)
    await generate()
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, onPreview: false })
  })

  it('plugin: vale a árvore das fontes publicadas, inclusive quando só a base mudou', async () => {
    const onPreview = async (previewTree: string | null) => {
      Object.assign(benches.docs[0]!, { kind: 'plugin', plugin: { pluginId: 'relogio', previewTree } })
      return (await getDeliveryGuide(id)).onPreview
    }
    await ensureDeliveryGuide(id)
    expect(await onPreview(null)).toBe(false)
    expect(await onPreview('tree-v1')).toBe(true)
    expect(await onPreview('tree-v2')).toBe(false)
    // As mesmas mudanças sobre outra base: o guia ainda vale, com outra árvore.
    mocks.readRevision.mockResolvedValue({ ...version('v1'), tree: 'tree-rebase' })
    await checkDeliveryGuide(id)
    expect(await onPreview('tree-rebase')).toBe(true)
    // Outra versão conferida não empresta a árvore dela a este guia.
    mocks.readRevision.mockResolvedValue(version('v2'))
    await checkDeliveryGuide(id)
    expect(await onPreview('tree-v2')).toBe(false)
  })
})

describe('plugin de mesa concluída, com a pasta de trabalho já removida', () => {
  const restored = '/repo/worktrees/plugins/ope-1-guia-x'
  beforeEach(async () => {
    const plugin = { pluginId: 'relogio', draftVersionId: 'ver-1', baseVersionId: null, baseFiles: [{ path: 'plugin.json', content: '{}' }], workDir: '/repo/wt' }
    Object.assign(benches.docs[0]!, { stage: 'preview', kind: 'plugin', plugin })
    await ensureDeliveryGuide(id)
    mocks.readRevision.mockResolvedValue(version('v2'))
    await checkDeliveryGuide(id)
    mocks.create.mockClear()
    mocks.readRevision.mockClear()
    mocks.removeDir.mockClear()
    mocks.restore.mockReset().mockResolvedValue(restored)
    // Só o repositório remontado existe no host.
    mocks.host.mockImplementation(async (_client: unknown, directory: string) => (directory === restored ? { exitCode: 0, output: 'DONE\n' } : { exitCode: 1, output: '' }))
    stage('done')
  })

  it('gera a partir da versão guardada e remove o repositório temporário só no fim', async () => {
    const turn = deferred<unknown>()
    mocks.runTurn.mockReturnValue(turn.promise)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, canGenerate: true })
    await requestDeliveryGuide(id)
    await vi.waitFor(() => expect(runs()).toBe(1))
    expect(mocks.create.mock.calls[0]![0]).toMatchObject({ location: { directory: restored } })
    expect(mocks.readRevision.mock.calls[0]![1]).toMatchObject({ directory: restored, worktree: restored, baseRef: 'origin/opex-base' })
    expect(mocks.removeDir).not.toHaveBeenCalled()
    turn.resolve(succeeded(answer('Do banco')))
    await Promise.all(mocks.background)
    expect(mocks.removeDir.mock.calls).toEqual([[restored]])
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, items: [{ title: 'Do banco' }] })
  })

  it('remontagem ou leitura que falha: mostra o motivo, não deixa pasta e continua disponível', async () => {
    mocks.restore.mockRejectedValueOnce(new Error('host fora do ar'))
    expect(await requestDeliveryGuide(id)).toMatchObject({ error: 'host fora do ar', canGenerate: true })
    expect(mocks.removeDir).not.toHaveBeenCalled()
    mocks.readRevision.mockRejectedValueOnce(new Error('git falhou'))
    expect(await requestDeliveryGuide(id)).toMatchObject({ error: 'git falhou', canGenerate: true })
    expect(mocks.removeDir.mock.calls).toEqual([[restored]])
    expect(runs()).toBe(0)
  })

  it('versão que já tem guia: reaproveita e remove o repositório temporário', async () => {
    mocks.readRevision.mockResolvedValue(version('v1'))
    await generate()
    expect(runs()).toBe(0)
    expect(mocks.removeDir.mock.calls).toEqual([[restored]])
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false })
  })

  it('sem versão guardada não oferece a geração', async () => {
    Object.assign(benches.docs[0]!, { plugin: { pluginId: 'relogio', draftVersionId: null, baseVersionId: 'ver-0', workDir: null } })
    expect(await getDeliveryGuide(id)).toMatchObject({ previous: true, canGenerate: false })
  })

  it('sem as fontes de partida (mesa anterior a elas) não oferece a geração; com versão base, sim', async () => {
    const plugin = { pluginId: 'relogio', draftVersionId: 'ver-1', baseVersionId: null as string | null, workDir: '/repo/wt' }
    Object.assign(benches.docs[0]!, { plugin })
    expect(await getDeliveryGuide(id)).toMatchObject({ previous: true, canGenerate: false })
    Object.assign(benches.docs[0]!, { plugin: { ...plugin, baseVersionId: 'ver-0' } })
    expect(await getDeliveryGuide(id)).toMatchObject({ canGenerate: true })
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

  const pr = (patch: Record<string, unknown> = {}) => ({ number: 7, state: 'merged', mergeCommitSha: 'a'.repeat(40), ...patch })
  const failBeforeReservation = async () => {
    mocks.client.mockRejectedValueOnce(new Error('OpenCode indisponível'))
    await ensureDeliveryGuide(id)
    expect(guides.docs).toHaveLength(0)
  }

  it('falha antes da primeira reserva: concluída a mesa, gera pela versão do PR, sem worktree nem nova publicação', async () => {
    stage('opening_pr')
    await failBeforeReservation()
    Object.assign(benches.docs[0]!, { stage: 'done', pr: pr() })
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'failed', error: 'OpenCode indisponível', canGenerate: true })
    mocks.readRevision.mockClear()
    mocks.readPublished.mockResolvedValue(version('v1'))
    await requestDeliveryGuide(id)
    await Promise.all(mocks.background)
    expect(mocks.readPublished.mock.calls[0]![1]).toMatchObject({ directory: '/repo', pr: { number: 7, mergeCommitSha: 'a'.repeat(40) } })
    expect(mocks.readRevision).not.toHaveBeenCalled()
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, error: null })
  })

  it('última versão não conferida: não passa o guia da anterior como atual e busca a do PR', async () => {
    await ensureDeliveryGuide(id)
    await (async () => {
      mocks.client.mockRejectedValueOnce(new Error('fora do ar'))
      await checkDeliveryGuide(id)
    })()
    Object.assign(benches.docs[0]!, { stage: 'done', pr: pr() })
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, canGenerate: true })
    mocks.readPublished.mockResolvedValue(version('v2'))
    mocks.runTurn.mockResolvedValue(succeeded(answer('Do PR')))
    await requestDeliveryGuide(id)
    await Promise.all(mocks.background)
    expect(await getDeliveryGuide(id)).toMatchObject({ previous: false, items: [{ title: 'Do PR' }] })
  })

  it('código mudou e a mesa foi concluída: gera pela última versão conferida, não pela do guia antigo', async () => {
    await ensureDeliveryGuide(id)
    mocks.readRevision.mockResolvedValue(version('v2'))
    await checkDeliveryGuide(id)
    stage('done')
    mocks.readRevision.mockClear()
    await generate()
    expect(mocks.readRevision).not.toHaveBeenCalled()
    expect(guides.docs.map((doc) => doc.tree)).toEqual(['tree-v1', 'tree-v2'])
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, canGenerate: false })
  })

  it('OpenCode ainda fora do ar: a nova tentativa falha e continua disponível', async () => {
    await failBeforeReservation()
    Object.assign(benches.docs[0]!, { stage: 'done', pr: pr() })
    mocks.client.mockRejectedValueOnce(new Error('ainda fora'))
    expect(await requestDeliveryGuide(id)).toMatchObject({ state: 'failed', error: 'ainda fora', canGenerate: true })
  })

  it('sem PR: em "Finalizando" não lê o worktree, que está sendo apagado; concluída, lê se ele ficou', async () => {
    await failBeforeReservation()
    stage('finishing')
    expect((await getDeliveryGuide(id)).canGenerate).toBe(false)
    stage('done')
    await requestDeliveryGuide(id)
    await Promise.all(mocks.background)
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
