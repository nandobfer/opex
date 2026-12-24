import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Um guia por versão do código: reaproveitamento, respostas atrasadas, falhas e reinício (agente e git simulados). */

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
}))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR' } }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@/lib/after-response', () => ({ runAfterResponse: (_label: string, task: () => Promise<unknown>) => void mocks.background.push(task()) }))
vi.mock('@/lib/db/models/Agentic', async () => ({ AgenticWorkbench: (await import('../../helpers/memory-model')).memoryModel() }))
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
import { cleanupDeliveryGuides, ensureDeliveryGuide, getDeliveryGuide, requestDeliveryGuide } from '@/features/delivery-guide/server/guides'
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
  id = String((await benches.create({ centralId: 'c1', taskId: 't1', taskCode: 'OPE-1', taskTitle: 'Tarefa', stage: 'building', runState: 'running', kind: 'repo', worktreePath: '/repo/wt', plans: [{ version: 1, text: 'Plano', feedback: null }] }))._id)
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

describe('ligação com a prévia da mesa', () => {
  const mesa = () => toWorkbenchDto({ ...benches.docs[0], plans: [], startedAt: new Date(), updatedAt: new Date() } as unknown as IAgenticWorkbench)

  it('a prévia publicada sai com número maior que o da resposta do guia já lida, e os dois voltam a bater na conferência', async () => {
    await ensureDeliveryGuide(id)
    const cached = await getDeliveryGuide(id)
    expect(cached.ticket).toBe(mesa().guideTicket)
    // Mesma gravação do fim do build (`guideCheckPending`).
    await AgenticWorkbench.updateOne({ _id: id }, { $set: { stage: 'preview', previewUrl: 'http://h:1', previewHealthy: true }, $inc: { guideTicket: 1 } })
    expect(mesa().guideTicket).toBeGreaterThan(cached.ticket)
    await ensureDeliveryGuide(id)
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
    Object.assign(benches.docs[0]!, { deliveryGuide: { id: String(guide._id), ticket: 0, checkedAt: new Date(), error: null } })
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

describe('versão publicada antes da conferência', () => {
  /** O que a mesa grava junto com a nova prévia. */
  const publishPreview = () => Object.assign(benches.docs[0]!, { stage: 'preview', runState: 'idle', guideTicket: (benches.docs[0]!.guideTicket as number) + 1, guideRequestedAt: new Date() })

  it('o guia antigo fica como da versão anterior até a leitura do código terminar', async () => {
    await ensureDeliveryGuide(id)
    publishPreview()
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, checking: true, canGenerate: false })
    const reading = deferred<unknown>()
    mocks.readRevision.mockReturnValue(reading.promise)
    const check = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.readRevision).toHaveBeenCalledTimes(2))
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, checking: true })
    mocks.runTurn.mockResolvedValue(succeeded(answer('Corrigida')))
    reading.resolve(version('v2'))
    await check
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, checking: false, items: [{ title: 'Corrigida' }] })
  })

  it('código igual: o guia volta a valer sem chamar o agente de novo', async () => {
    await ensureDeliveryGuide(id)
    publishPreview()
    await ensureDeliveryGuide(id)
    expect(await getDeliveryGuide(id)).toMatchObject({ previous: false, checking: false })
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
  })

  it('conferência que nunca termina (processo caiu) deixa tentar de novo', async () => {
    await ensureDeliveryGuide(id)
    publishPreview()
    benches.docs[0]!.guideRequestedAt = new Date(Date.now() - 10 * 60_000)
    expect(await getDeliveryGuide(id)).toMatchObject({ previous: true, checking: false, canGenerate: true, error: expect.stringContaining('interrompida') })
  })
})

describe('conferências em processos diferentes', () => {
  beforeEach(() => {
    mocks.otherProcess = true
  })

  it('quem leu a versão antiga e grava por último não toma o lugar da nova', async () => {
    const reading = deferred<unknown>()
    mocks.readRevision.mockReturnValueOnce(reading.promise).mockResolvedValue(version('v2'))
    const turn = deferred<unknown>()
    mocks.runTurn.mockReturnValue(turn.promise)
    const old = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.readRevision).toHaveBeenCalledTimes(1))
    const fresh = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.runTurn).toHaveBeenCalledTimes(1))
    reading.resolve(version('v1'))
    await old
    expect(guides.docs.find((doc) => doc.fingerprint === 'v2')).toMatchObject({ state: 'generating' })
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    turn.resolve(succeeded(answer('Nova')))
    await fresh
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, items: [{ title: 'Nova' }] })
  })

  it('leitura antiga que falha também não marca erro na versão nova', async () => {
    let fail: (error: Error) => void = () => undefined
    mocks.readRevision.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject))).mockResolvedValue(version('v2'))
    const old = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.readRevision).toHaveBeenCalledTimes(1))
    await ensureDeliveryGuide(id)
    fail(new Error('sem worktree'))
    await old
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, error: null })
  })

  /** Para a primeira conferência depois de reservar a geração e antes de gravar o ponteiro da mesa. */
  const pausedBeforePointer = async () => {
    const paused = deferred<undefined>()
    const write = AgenticWorkbench.updateOne.bind(AgenticWorkbench) as unknown as (...args: unknown[]) => Promise<unknown>
    const spy = vi.spyOn(AgenticWorkbench, 'updateOne').mockImplementationOnce((async (...args: unknown[]) => {
      await paused.promise
      return write(...args)
    }) as never)
    const old = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
    expect(guides.docs).toHaveLength(1)
    return { old, resume: () => paused.resolve(undefined) }
  }

  it('reserva adotada por uma conferência mais nova da mesma versão: não é descartada e gera uma única vez', async () => {
    const { old, resume } = await pausedBeforePointer()
    const { runId } = guides.docs[0]!
    stage('opening_pr')
    await ensureDeliveryGuide(id)
    expect(mocks.runTurn).not.toHaveBeenCalled()
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'generating' })
    resume()
    await old
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect(guides.docs).toHaveLength(1)
    expect(guides.docs[0]).toMatchObject({ runId, state: 'done', autoAttempts: 1 })
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false, items: [{ title: 'Mudança 1' }, { title: 'Mudança 2' }] })
  })

  it('reserva que ninguém adotou é descartada sem executar o agente', async () => {
    const { old, resume } = await pausedBeforePointer()
    mocks.readRevision.mockResolvedValue(version('v2'))
    // A conferência mais nova só abriu: ainda lê o código quando a antiga volta.
    const reading = deferred<unknown>()
    mocks.readRevision.mockReturnValueOnce(reading.promise)
    const fresh = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.readRevision).toHaveBeenCalledTimes(2))
    resume()
    await old
    expect(guides.docs[0]).toMatchObject({ fingerprint: 'v1', state: 'superseded' })
    expect(mocks.runTurn).not.toHaveBeenCalled()
    reading.resolve(version('v2'))
    await fresh
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: false })
  })

  it('conferência antiga não reserva por cima do que a mais nova já decidiu para a mesma versão', async () => {
    const reading = deferred<unknown>()
    mocks.readRevision.mockReturnValueOnce(reading.promise)
    mocks.runTurn.mockResolvedValue({ outcome: 'failed', text: '', message: 'sem crédito' })
    const old = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.readRevision).toHaveBeenCalledTimes(1))
    await ensureDeliveryGuide(id)
    reading.resolve(version('v1'))
    await old
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'failed', error: 'sem crédito', canGenerate: true })
  })

  it('parada entre gravar a referência e encerrar as outras, não encerra uma geração mais nova', async () => {
    const paused = deferred<undefined>()
    mocks.publish.mockReturnValueOnce(paused.promise)
    const turn = deferred<unknown>()
    mocks.runTurn.mockReturnValue(turn.promise)
    const old = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.publish).toHaveBeenCalledTimes(1))
    mocks.readRevision.mockResolvedValue(version('v2'))
    const fresh = ensureDeliveryGuide(id)
    await vi.waitFor(() => expect(mocks.runTurn).toHaveBeenCalledTimes(1))
    paused.resolve(undefined)
    await vi.waitFor(() => expect(mocks.runTurn).toHaveBeenCalledTimes(2))
    expect(guides.docs.find((doc) => doc.fingerprint === 'v2')).toMatchObject({ state: 'generating' })
    turn.resolve(succeeded(answer('Nova')))
    await Promise.all([old, fresh])
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', items: [{ title: 'Nova' }] })
    expect(guides.docs.find((doc) => doc.fingerprint === 'v1')).toMatchObject({ state: 'superseded', items: [] })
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
      await ensureDeliveryGuide(id)
    })()
    Object.assign(benches.docs[0]!, { stage: 'done', pr: pr() })
    expect(await getDeliveryGuide(id)).toMatchObject({ state: 'done', previous: true, canGenerate: true })
    mocks.readPublished.mockResolvedValue(version('v2'))
    mocks.runTurn.mockResolvedValue(succeeded(answer('Do PR')))
    await requestDeliveryGuide(id)
    await Promise.all(mocks.background)
    expect(await getDeliveryGuide(id)).toMatchObject({ previous: false, items: [{ title: 'Do PR' }] })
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
