import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryModel, type MemoryModel } from '../../../helpers/memory-model'
import { duplicateKeyError, muralSlotModel } from '../../../helpers/mural-slots'

/**
 * Serviço dos murais (OPE-255): criação com limite e nome único, operações atômicas com compare-and-set pela
 * revisão (dois autores ao mesmo tempo não se sobrescrevem), limites, autor e auditoria sem conteúdo, evento de
 * tempo real, conferência de sintaxe do JS e os erros do layout (sem duplicar, por versão, com teto).
 */

const holder = vi.hoisted(() => ({
  murals: null as unknown as MemoryModel,
  errors: null as unknown as MemoryModel,
  agents: null as unknown as MemoryModel,
  slots: null as unknown as ReturnType<typeof slotModel>,
  audit: [] as { acao: string; entidade: string; entidadeId: string; userId: string; depois?: Record<string, unknown> }[],
  events: [] as { event: string; payload: Record<string, unknown> }[],
}))

vi.mock('@/lib/db', () => ({
  dbConnect: async () => undefined,
  recordAudit: async (input: (typeof holder.audit)[number]) => void holder.audit.push(input),
  AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR' },
}))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: async (event: string, payload: Record<string, unknown>) => void holder.events.push({ event, payload }) }))
vi.mock('@/lib/db/models/RoutineMural', () => ({
  get RoutineMural() {
    return holder.murals
  },
  get RoutineMuralError() {
    return holder.errors
  },
  get RoutineMuralSlot() {
    return holder.slots
  },
}))
vi.mock('@/lib/db/models/RoutineAgent', () => ({
  get RoutineAgent() {
    return holder.agents
  },
}))
vi.mock('@/features/routine-agents/server/murals/css', () => ({ muralUtilitiesCss: async () => ({ css: '.bg-card{}', warning: null }) }))

import { createMural, editMuralLayout, getMural, getMuralData, listMurals, muralCatalog, readMuralErrors, reportMuralError, updateMuralData, updateMuralInfo, writeMuralLayout, type MuralActor } from '@/features/routine-agents/server/murals/service'
import { MURAL_CAS_ATTEMPTS, MURAL_DATA_MAX_BYTES, MURAL_LAYOUT_LIMITS, MURAL_MAX_ERRORS, MURAL_MAX_PER_AGENT } from '@/features/routine-agents/murals/limits'

const AGENT = 'a'.repeat(24)
const OTHER = 'b'.repeat(24)
const agentActor = (agentId = AGENT, runId = 'run1'): MuralActor & { kind: 'agent' } => ({ kind: 'agent', agentId, slug: agentId === AGENT ? 'candidatador' : 'outro', runId, sessionId: null })
const owner: MuralActor = { kind: 'owner', agentId: AGENT, userId: 'dono' }

const board = { colunas: [{ id: 'enviada', titulo: 'Candidatura enviada', cards: [] as unknown[] }] }

const duplicate = duplicateKeyError
const slotModel = muralSlotModel

/** Índice único `{ agentIds, nameKey }` na coleção em memória (criação e renomeação). */
function withUniqueName(model: MemoryModel): MemoryModel {
  const taken = (nameKey: unknown, agentIds: unknown, except?: unknown) =>
    model.docs.some((doc) => doc.nameKey === nameKey && String(doc._id) !== String(except) && (doc.agentIds as string[]).some((id) => (agentIds as string[]).includes(id)))
  const create = model.create
  const updateOne = model.updateOne
  model.create = async (doc) => {
    await Promise.resolve()
    if (taken(doc.nameKey, doc.agentIds)) throw duplicate()
    return create(doc)
  }
  model.updateOne = async (filter, update, options) => {
    const nameKey = (update as { $set?: { nameKey?: string } }).$set?.nameKey
    const target = model.docs.find((doc) => String(doc._id) === String(filter._id))
    if (nameKey && target && taken(nameKey, target.agentIds, target._id)) throw duplicate()
    return updateOne(filter, update, options)
  }
  return model
}

beforeEach(async () => {
  holder.murals = withUniqueName(memoryModel())
  holder.slots = slotModel()
  holder.errors = memoryModel()
  holder.agents = memoryModel()
  holder.audit = []
  holder.events = []
  await holder.agents.create({ _id: AGENT, name: 'Candidatador' })
})

async function seedMural(extra: Record<string, unknown> = {}) {
  return createMural(agentActor(), { nome: 'Candidaturas', descricao: 'Kanban', dados: board, html: '<div id="app"></div>', js: 'opex.onChange(() => {})', ...extra })
}

describe('criação', () => {
  it('cria com o agente criador, acesso, ordem, revisão 1, auditoria sem conteúdo e o evento meta', async () => {
    const mural = await seedMural()
    expect(mural).toMatchObject({ name: 'Candidaturas', description: 'Kanban', revision: 1, order: 0, layoutEmpty: false })
    expect(mural.createdBy).toEqual({ kind: 'agent', agentId: AGENT, agentName: 'Agente Candidatador', runId: 'run1', sessionId: null })
    const second = await createMural(agentActor(), { nome: 'Outro' })
    expect(second.order).toBe(1)
    expect(second.layoutEmpty).toBe(true)
    expect(holder.audit[0]).toMatchObject({ acao: 'CRIAR', entidade: 'MuralAgenteRotineiro', userId: 'local' })
    expect(JSON.stringify(holder.audit)).not.toContain('Candidatura enviada')
    expect(JSON.stringify(holder.audit)).not.toContain('opex.onChange')
    expect(holder.audit[0]!.depois).toMatchObject({ ator: 'agente:rotineiro', rotineiro: 'candidatador', execucao: 'run1' })
    expect(holder.events[0]).toEqual({ event: 'routine-mural-updated', payload: { id: mural.id, revision: 1, part: 'meta' } })
    expect((await muralCatalog(AGENT)).map((item) => item.name)).toEqual(['Candidaturas', 'Outro'])
  })

  it('nome repetido (sem diferenciar maiúsculas e acentos) devolve o id do existente; limite de murais por agente', async () => {
    const mural = await seedMural()
    await expect(createMural(agentActor(), { nome: 'CANDIDATURÁS' })).rejects.toMatchObject({ status: 409, code: 'MURAL_NAME_TAKEN', details: { id: mural.id } })
    for (let index = 1; index < MURAL_MAX_PER_AGENT; index++) await createMural(agentActor(), { nome: `Mural ${index}` })
    await expect(createMural(agentActor(), { nome: 'Mais um' })).rejects.toMatchObject({ status: 409, code: 'MURAL_LIMIT' })
  })

  it('criações simultâneas com o mesmo nome: uma cria, a outra recebe MURAL_NAME_TAKEN pelo índice único e devolve a vaga', async () => {
    const results = await Promise.allSettled([createMural(agentActor(AGENT, 'run1'), { nome: 'Candidaturas' }), createMural({ ...agentActor(AGENT, ''), sessionId: 's1' }, { nome: 'candidaturas' })])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toMatchObject({ status: 409, code: 'MURAL_NAME_TAKEN', details: { id: holder.murals.docs[0]!._id } })
    expect(holder.murals.docs).toHaveLength(1)
    expect(holder.slots.docs.get(AGENT)!.count).toBe(1)
  })

  it('a última vaga disputada por duas criações: só uma entra, a outra recebe MURAL_LIMIT; as posições não se repetem', async () => {
    for (let index = 0; index < MURAL_MAX_PER_AGENT - 1; index++) await createMural(agentActor(), { nome: `Mural ${index}` })
    const results = await Promise.allSettled([createMural(agentActor(), { nome: 'Mais A' }), createMural(agentActor(), { nome: 'Mais B' })])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect((results.find((result) => result.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ status: 409, code: 'MURAL_LIMIT' })
    expect(holder.murals.docs).toHaveLength(MURAL_MAX_PER_AGENT)
    const orders = holder.murals.docs.map((doc) => doc.order)
    expect(new Set(orders).size).toBe(orders.length)
  })

  it('murais gravados antes das vagas (prévia sobre o mesmo banco) contam: com 19, duas criações simultâneas deixam 20 e as posições não se repetem', async () => {
    for (let index = 0; index < MURAL_MAX_PER_AGENT - 1; index++) holder.murals.docs.push({ _id: `${index}`.padStart(24, 'e'), name: `Antigo ${index}`, nameKey: `antigo ${index}`, agentIds: [AGENT], order: index, dataJson: '{}', revision: 1 })
    expect(holder.slots.docs.has(AGENT)).toBe(false)
    const results = await Promise.allSettled([createMural(agentActor(), { nome: 'Novo A' }), createMural(agentActor(), { nome: 'Novo B' })])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect((results.find((result) => result.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'MURAL_LIMIT' })
    expect(holder.murals.docs).toHaveLength(MURAL_MAX_PER_AGENT)
    const orders = holder.murals.docs.map((doc) => doc.order)
    expect(new Set(orders).size).toBe(orders.length)
    expect(orders.at(-1)).toBe(MURAL_MAX_PER_AGENT - 1)
  })

  it('JS com erro de sintaxe é recusado com a linha e nada é gravado', async () => {
    await expect(seedMural({ js: 'const a = 1\nfunction (' })).rejects.toMatchObject({ status: 400, code: 'MURAL_JS_SYNTAX', message: expect.stringContaining('linha 2') })
    expect(holder.murals.docs).toHaveLength(0)
  })

  it('layout e dados acima do limite são recusados com a mensagem do que fazer', async () => {
    await expect(seedMural({ html: 'x'.repeat(MURAL_LAYOUT_LIMITS.html + 1) })).rejects.toMatchObject({ status: 413, code: 'MURAL_LAYOUT_TOO_LARGE', message: expect.stringContaining('limite 100.000') })
    await expect(seedMural({ dados: { texto: 'x'.repeat(MURAL_DATA_MAX_BYTES) } })).rejects.toMatchObject({ status: 413, code: 'MURAL_DATA_TOO_LARGE', message: expect.stringContaining('limite 512 KB') })
  })
})

describe('dados: operações atômicas e concorrência pela revisão', () => {
  it('aplica, sobe a revisão, registra o autor e audita só operações e caminhos', async () => {
    const mural = await seedMural()
    holder.audit = []
    const result = await updateMuralData(agentActor(), mural.id, [{ op: 'add', path: '/colunas/[id=enviada]/cards/-', value: { id: 'c1', vaga: 'Segredo da vaga' } }])
    expect(result.revision).toBe(2)
    expect(await getMuralData(AGENT, mural.id)).toEqual({ data: { colunas: [{ ...board.colunas[0], cards: [{ id: 'c1', vaga: 'Segredo da vaga' }] }] }, revision: 2 })
    expect(holder.audit[0]).toMatchObject({ acao: 'ATUALIZAR', depois: { parte: 'dados', operacoes: [{ op: 'add', path: '/colunas/[id=enviada]/cards/-' }], revisao: 2 } })
    expect(JSON.stringify(holder.audit)).not.toContain('Segredo da vaga')
    expect(holder.events.at(-1)).toEqual({ event: 'routine-mural-updated', payload: { id: mural.id, revision: 2, part: 'data' } })
    const [summary] = await listMurals(AGENT)
    expect(summary!.lastChange).toMatchObject({ part: 'data', by: { kind: 'agent', agentId: AGENT, runId: 'run1' } })
  })

  it('dois autores ao mesmo tempo: a gravação que perde o compare-and-set reaplica sobre o estado novo e as duas ficam', async () => {
    const mural = await seedMural()
    const original = holder.murals.updateOne
    let interleaved = false
    holder.murals.updateOne = async (filter, update, options) => {
      if (!interleaved) {
        interleaved = true
        // Outro Candidatador grava entre a leitura e o compare-and-set desta gravação.
        await updateMuralData(agentActor(AGENT, 'run2'), mural.id, [{ op: 'add', path: '/colunas/[id=enviada]/cards/-', value: { id: 'outro' } }])
      }
      return original(filter, update, options)
    }
    const result = await updateMuralData(agentActor(AGENT, 'run1'), mural.id, [{ op: 'add', path: '/colunas/[id=enviada]/cards/-', value: { id: 'meu' } }])
    expect(result.revision).toBe(3)
    const { data } = await getMuralData(AGENT, mural.id)
    expect((data as typeof board).colunas[0]!.cards).toEqual([{ id: 'outro' }, { id: 'meu' }])
  })

  it('com revisaoEsperada antiga não reaplica: 409 com a revisão atual', async () => {
    const mural = await seedMural()
    await updateMuralData(owner, mural.id, [{ op: 'add', path: '/x', value: 1 }])
    await expect(updateMuralData(agentActor(), mural.id, [{ op: 'add', path: '/y', value: 1 }], 1)).rejects.toMatchObject({ status: 409, code: 'MURAL_REVISION_CONFLICT', details: { revision: 2 } })
    expect((await getMuralData(AGENT, mural.id)).data).not.toHaveProperty('y')
  })

  it(`colisões seguidas além de ${MURAL_CAS_ATTEMPTS} tentativas dão MURAL_BUSY`, async () => {
    const mural = await seedMural()
    holder.murals.updateOne = async () => ({ matchedCount: 0, upsertedCount: 0, modifiedCount: 0 })
    await expect(updateMuralData(agentActor(), mural.id, [{ op: 'add', path: '/x', value: 1 }])).rejects.toMatchObject({ status: 409, code: 'MURAL_BUSY' })
  })

  it('lote que cresce além do limite durante as cópias é recusado (413) sem gravar nada', async () => {
    const mural = await seedMural({ dados: { lista: [{ texto: 'x'.repeat(10_000) }] } })
    const ops = Array.from({ length: 40 }, () => ({ op: 'copy' as const, from: '/lista', path: '/lista/-' }))
    await expect(updateMuralData(agentActor(), mural.id, ops)).rejects.toMatchObject({ status: 413, code: 'MURAL_DATA_TOO_LARGE', message: expect.stringContaining('Nada foi gravado') })
    expect((await getMuralData(AGENT, mural.id)).revision).toBe(1)
  })

  it('operação inválida ou test falho não grava nada', async () => {
    const mural = await seedMural()
    await expect(updateMuralData(agentActor(), mural.id, [{ op: 'add', path: '/a', value: 1 }, { op: 'remove', path: '/naoexiste' }])).rejects.toMatchObject({ status: 400, code: 'MURAL_PATCH_INVALID', details: { operacao: 1 } })
    await expect(updateMuralData(agentActor(), mural.id, [{ op: 'test', path: '/colunas/0/titulo', value: 'x' }])).rejects.toMatchObject({ status: 409, code: 'MURAL_TEST_FAILED' })
    expect((await getMuralData(AGENT, mural.id)).revision).toBe(1)
  })

  it('o dono grava como dono; outro agente não enxerga o mural (404)', async () => {
    const mural = await seedMural()
    await updateMuralData(owner, mural.id, [{ op: 'add', path: '/x', value: 1 }])
    expect(holder.audit.at(-1)).toMatchObject({ userId: 'dono', depois: { ator: 'dono' } })
    await expect(getMuralData(OTHER, mural.id)).rejects.toMatchObject({ status: 404, code: 'MURAL_NOT_FOUND' })
    await expect(updateMuralData(agentActor(OTHER), mural.id, [{ op: 'add', path: '/x', value: 2 }])).rejects.toMatchObject({ status: 404 })
    expect(await listMurals(OTHER)).toEqual([])
  })
})

describe('layout e informações', () => {
  it('escrita parcial mantém as outras partes, sobe layoutRevision e publica layout', async () => {
    const mural = await seedMural({ css: '.a{}' })
    const result = await writeMuralLayout(agentActor(), mural.id, { html: '<p>novo</p>' })
    const detail = await getMural(AGENT, mural.id)
    expect(detail.layout).toEqual({ html: '<p>novo</p>', css: '.a{}', js: 'opex.onChange(() => {})' })
    expect(detail.layoutRevision).toBe(result.revision)
    expect(detail.css).toBe('.bg-card{}')
    expect(holder.events.at(-1)!.payload).toMatchObject({ part: 'layout', revision: result.revision })
    expect(holder.audit.at(-1)!.depois).toMatchObject({ parte: 'layout', partes: ['html'] })
    expect(JSON.stringify(holder.audit.at(-1))).not.toContain('<p>novo</p>')
  })

  it('editar um trecho: único troca; ambíguo e não encontrado dão erro acionável', async () => {
    const mural = await seedMural({ html: '<b>a</b><b>a</b><i>x</i>' })
    await expect(editMuralLayout(agentActor(), mural.id, { parte: 'html', procurar: '<b>a</b>', substituir: '' })).rejects.toMatchObject({ code: 'MURAL_EDIT_AMBIGUOUS' })
    await expect(editMuralLayout(agentActor(), mural.id, { parte: 'html', procurar: 'zzz', substituir: '' })).rejects.toMatchObject({ code: 'MURAL_EDIT_NOT_FOUND' })
    await editMuralLayout(agentActor(), mural.id, { parte: 'html', procurar: '<i>x</i>', substituir: '<i>$&y</i>' })
    expect((await getMural(AGENT, mural.id)).layout.html).toBe('<b>a</b><b>a</b><i>$&y</i>')
    const all = await editMuralLayout(agentActor(), mural.id, { parte: 'html', procurar: '<b>a</b>', substituir: '', todas: true })
    expect(all.replaced).toBe(2)
  })

  it('renomeação que perde a corrida para outra com o mesmo nome recebe MURAL_NAME_TAKEN pelo índice único', async () => {
    const a = await seedMural()
    const b = await createMural(agentActor(), { nome: 'Outro' })
    const results = await Promise.allSettled([updateMuralInfo(agentActor(), a.id, { nome: 'Quadro' }), updateMuralInfo(agentActor(), b.id, { nome: 'quadro' })])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect((results.find((result) => result.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ status: 409, code: 'MURAL_NAME_TAKEN' })
    expect(holder.murals.docs.filter((doc) => doc.nameKey === 'quadro')).toHaveLength(1)
  })

  it('renomear publica meta e recusa nome de outro mural', async () => {
    const mural = await seedMural()
    await createMural(agentActor(), { nome: 'Outro' })
    await expect(updateMuralInfo(agentActor(), mural.id, { nome: 'outro' })).rejects.toMatchObject({ code: 'MURAL_NAME_TAKEN' })
    await updateMuralInfo(agentActor(), mural.id, { nome: 'Quadro', descricao: 'Novo' })
    expect((await listMurals(AGENT)).find((item) => item.id === mural.id)).toMatchObject({ name: 'Quadro', description: 'Novo' })
    expect(holder.events.at(-1)!.payload.part).toBe('meta')
  })
})

describe('erros do layout', () => {
  const report = (message: string, layoutRevision: number) => ({ kind: 'error' as const, message, line: 3, column: 1, layoutRevision })

  it('o mesmo erro soma vezes, relato de versão antiga é ignorado e o agente lê os da versão atual', async () => {
    const mural = await seedMural()
    const detail = await getMural(AGENT, mural.id)
    expect((await reportMuralError(AGENT, mural.id, report('x is not defined', detail.layoutRevision))).recorded).toBe(true)
    await reportMuralError(AGENT, mural.id, report('x is not defined', detail.layoutRevision))
    expect((await reportMuralError(AGENT, mural.id, report('velho', detail.layoutRevision - 1))).recorded).toBe(false)
    const read = await readMuralErrors(AGENT, mural.id)
    expect(read.erros).toEqual([expect.objectContaining({ mensagem: 'x is not defined', vezes: 2, linha: 3 })])
    // Layout novo: os erros anteriores contam como de versões anteriores.
    await writeMuralLayout(agentActor(), mural.id, { html: '<p>novo</p>' })
    const after = await readMuralErrors(AGENT, mural.id)
    expect(after.erros).toEqual([])
    expect(after.deVersoesAnteriores).toBe(1)
    expect(after.aviso).toContain('dono abre a aba')
  })

  it(`guarda no máximo ${MURAL_MAX_ERRORS} erros por mural`, async () => {
    const mural = await seedMural()
    const { layoutRevision } = await getMural(AGENT, mural.id)
    for (let index = 0; index < MURAL_MAX_ERRORS + 5; index++) await reportMuralError(AGENT, mural.id, report(`erro ${index}`, layoutRevision))
    expect(holder.errors.docs).toHaveLength(MURAL_MAX_ERRORS)
  })
})
