import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryModel, type MemoryModel } from '../../../helpers/memory-model'
import { duplicateKeyError, muralSlotModel } from '../../../helpers/mural-slots'

/**
 * Murais compartilhados e gestão pelo dono (OPE-256): atribuir e retirar agentes (inclusive o criador, decisão do dono;
 * ao menos um agente), vagas por agente com compare-and-set, nome único em cada agente, ordem das abas por agente,
 * exclusão em cascata com auditoria sem conteúdo, histórico do layout (20 versões) e voltar a uma revisão.
 */

const holder = vi.hoisted(() => ({
  murals: null as unknown as MemoryModel,
  errors: null as unknown as MemoryModel,
  revisions: null as unknown as MemoryModel,
  agents: null as unknown as MemoryModel,
  slots: null as unknown as ReturnType<typeof import('../../../helpers/mural-slots').muralSlotModel>,
  audit: [] as { acao: string; entidade: string; entidadeId: string; userId: string; antes?: Record<string, unknown>; depois?: Record<string, unknown> }[],
  events: [] as { event: string; payload: Record<string, unknown> }[],
  /** Versões do histórico já consultáveis no instante de cada evento de layout. */
  revisionsAtLayoutEvent: [] as number[][],
}))

vi.mock('@/lib/db', () => ({
  dbConnect: async () => undefined,
  recordAudit: async (input: (typeof holder.audit)[number]) => void holder.audit.push(input),
  AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR' },
}))
vi.mock('@/lib/pusher/channels', () => ({
  publishAppEvent: async (event: string, payload: Record<string, unknown>) => {
    if (payload.part === 'layout') holder.revisionsAtLayoutEvent.push(holder.revisions.docs.map((doc) => doc.layoutRevision as number))
    holder.events.push({ event, payload })
  },
}))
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
  get RoutineMuralLayoutRevision() {
    return holder.revisions
  },
}))
vi.mock('@/lib/db/models/RoutineAgent', () => ({
  get RoutineAgent() {
    return holder.agents
  },
}))
vi.mock('@/features/routine-agents/server/murals/css', () => ({ muralUtilitiesCss: async () => ({ css: '', warning: null }) }))

import {
  createMural,
  createMuralAsOwner,
  deleteMural,
  getMuralLayout,
  listMuralRevisions,
  listMurals,
  muralCatalog,
  reorderMurals,
  restoreMuralRevision,
  updateMuralAccess,
  updateMuralData,
  writeMuralLayout,
  type MuralActor,
} from '@/features/routine-agents/server/murals/service'
import { MURAL_LAYOUT_HISTORY, MURAL_MAX_PER_AGENT } from '@/features/routine-agents/murals/limits'

const A = 'a'.repeat(24)
const B = 'b'.repeat(24)
const C = 'c'.repeat(24)
const agent = (agentId = A): MuralActor & { kind: 'agent' } => ({ kind: 'agent', agentId, slug: agentId === A ? 'candidatador' : 'acompanhador', runId: 'run1', sessionId: null })
const owner = (agentId?: string): MuralActor & { kind: 'owner' } => ({ kind: 'owner', userId: 'dono', ...(agentId ? { agentId } : {}) })
const viaOpex: MuralActor & { kind: 'owner' } = { kind: 'owner', userId: 'dono', via: 'opex', sessionId: 's1' }

/** Índice único `{ nameKey, agentIds }` em memória (criação e gravações que mudam nome ou acesso). */
function withUniqueName(model: MemoryModel): MemoryModel {
  const taken = (nameKey: unknown, agentIds: unknown, except?: unknown) =>
    model.docs.some((doc) => doc.nameKey === nameKey && String(doc._id) !== String(except) && (doc.agentIds as string[]).some((id) => (agentIds as string[]).map(String).includes(String(id))))
  const create = model.create
  const updateOne = model.updateOne
  model.create = async (doc) => {
    if (taken(doc.nameKey, doc.agentIds)) throw duplicateKeyError()
    return create(doc)
  }
  model.updateOne = async (filter, update, options) => {
    const set = (update as { $set?: { nameKey?: string; agentIds?: string[] } }).$set
    const target = model.docs.find((doc) => String(doc._id) === String(filter._id))
    if (target && (set?.nameKey || set?.agentIds) && taken(set.nameKey ?? target.nameKey, set.agentIds ?? target.agentIds, target._id)) throw duplicateKeyError()
    return updateOne(filter, update, options)
  }
  return model
}

beforeEach(async () => {
  holder.murals = withUniqueName(memoryModel())
  holder.errors = memoryModel()
  holder.revisions = memoryModel()
  holder.agents = memoryModel()
  holder.slots = muralSlotModel()
  holder.audit = []
  holder.events = []
  holder.revisionsAtLayoutEvent = []
  await holder.agents.create({ _id: A, name: 'Candidatador' })
  await holder.agents.create({ _id: B, name: 'Acompanhador' })
  await holder.agents.create({ _id: C, name: 'Antigo', status: 'archived' })
})

describe('compartilhamento: atribuir e retirar agentes', () => {
  it('atribuir faz o mural aparecer na lista e no catálogo do outro agente, no fim das abas dele', async () => {
    await createMural(agent(B), { nome: 'Do acompanhador' })
    const mural = await createMural(agent(A), { nome: 'Candidaturas', descricao: 'Kanban' })
    const updated = await updateMuralAccess(owner(A), mural.id, { agentIds: [A, B] })
    expect(updated.access.map((item) => item.agentId)).toEqual([A, B])
    expect(updated.access.map((item) => item.name)).toEqual(['Agente Candidatador', 'Agente Acompanhador'])
    expect((await listMurals(B)).map((item) => item.name)).toEqual(['Do acompanhador', 'Candidaturas'])
    expect((await muralCatalog(B)).map((item) => item.name)).toEqual(['Do acompanhador', 'Candidaturas'])
    expect(holder.slots.docs.get(B)!.count).toBe(2)
    expect(holder.events.at(-1)).toMatchObject({ event: 'routine-mural-updated', payload: { id: mural.id, part: 'meta' } })
    expect(holder.audit.at(-1)).toMatchObject({ acao: 'ATUALIZAR', depois: { parte: 'acesso', agentesAdicionados: [B], ator: 'dono' } })
  })

  it('o agente atribuído escreve no mural; retirar o acesso tira o mural da lista dele sem excluí-lo e devolve a vaga', async () => {
    const mural = await createMural(agent(A), { nome: 'Candidaturas' })
    await updateMuralAccess(owner(A), mural.id, { agentIds: [A, B] })
    await updateMuralData(agent(B), mural.id, [{ op: 'add', path: '/x', value: 1 }])
    await updateMuralAccess(owner(A), mural.id, { agentIds: [A] })
    expect(await listMurals(B)).toEqual([])
    expect(await muralCatalog(B)).toEqual([])
    expect(holder.murals.docs).toHaveLength(1)
    expect(holder.slots.docs.get(B)!.count).toBe(0)
    await expect(updateMuralData(agent(B), mural.id, [{ op: 'add', path: '/y', value: 1 }])).rejects.toMatchObject({ status: 404, code: 'MURAL_NOT_FOUND' })
  })

  it('decisão do dono: o criador pode ser retirado (o mural fica com os outros) e devolve a vaga dele', async () => {
    const mural = await createMural(agent(A), { nome: 'Candidaturas' })
    const updated = await updateMuralAccess(owner(), mural.id, { agentIds: [B] })
    expect(updated.access.map((item) => item.agentId)).toEqual([B])
    expect(updated.createdBy).toMatchObject({ kind: 'agent', agentId: A })
    expect(await listMurals(A)).toEqual([])
    expect((await listMurals(B)).map((item) => item.id)).toEqual([mural.id])
    expect(holder.slots.docs.get(A)!.count).toBe(0)
  })

  it('tirar o acesso de todos é recusado (MURAL_ACCESS_EMPTY) e nada muda', async () => {
    const mural = await createMural(agent(A), { nome: 'Candidaturas' })
    await expect(updateMuralAccess(owner(), mural.id, { agentIds: [] })).rejects.toMatchObject({ status: 400, code: 'MURAL_ACCESS_EMPTY' })
    expect(holder.murals.docs[0]!.agentIds).toEqual([A])
  })

  it('nome repetido no agente atribuído: 409 com o nome dele, e a vaga reservada é devolvida', async () => {
    await createMural(agent(B), { nome: 'candidaturas' })
    const mural = await createMural(agent(A), { nome: 'Candidaturas' })
    await expect(updateMuralAccess(owner(A), mural.id, { agentIds: [A, B] })).rejects.toMatchObject({ status: 409, code: 'MURAL_NAME_TAKEN', message: expect.stringContaining('Agente Acompanhador') })
    expect(holder.slots.docs.get(B)!.count).toBe(1)
    expect(holder.murals.docs.find((doc) => doc._id === mural.id)!.agentIds).toEqual([A])
  })

  it(`agente com ${MURAL_MAX_PER_AGENT} murais: MURAL_LIMIT com o nome dele, e nada muda`, async () => {
    for (let index = 0; index < MURAL_MAX_PER_AGENT; index++) await createMural(agent(B), { nome: `Mural ${index}` })
    const mural = await createMural(agent(A), { nome: 'Candidaturas' })
    await expect(updateMuralAccess(owner(A), mural.id, { agentIds: [A, B] })).rejects.toMatchObject({ status: 409, code: 'MURAL_LIMIT', message: expect.stringContaining('Agente Acompanhador') })
    expect(holder.slots.docs.get(B)!.count).toBe(MURAL_MAX_PER_AGENT)
  })

  it('compare-and-set perdido com revisaoEsperada: 409 e as vagas reservadas voltam', async () => {
    const mural = await createMural(agent(A), { nome: 'Candidaturas' })
    holder.murals.updateOne = async () => ({ matchedCount: 0, upsertedCount: 0, modifiedCount: 0 })
    await expect(updateMuralAccess(owner(A), mural.id, { agentIds: [A, B] }, 1)).rejects.toMatchObject({ status: 409, code: 'MURAL_REVISION_CONFLICT' })
    expect(holder.slots.docs.get(B)!.count).toBe(0)
  })

  it('agente inexistente é recusado com 404', async () => {
    const mural = await createMural(agent(A), { nome: 'Candidaturas' })
    await expect(updateMuralAccess(owner(A), mural.id, { agentIds: [A, 'd'.repeat(24)] })).rejects.toMatchObject({ status: 404, code: 'ROUTINE_AGENT_NOT_FOUND' })
  })
})

describe('criação pelo dono e ordem das abas', () => {
  it('cria vazio para vários agentes, com o autor "pelo Agente Opex" e uma posição por agente', async () => {
    await createMural(agent(B), { nome: 'Antes' })
    const mural = await createMuralAsOwner(viaOpex, { nome: 'Candidaturas', agentIds: [A, B] })
    expect(mural).toMatchObject({ layoutEmpty: true, createdBy: { kind: 'owner', via: 'opex' } })
    expect(mural.access.map((item) => item.agentId)).toEqual([A, B])
    expect((await listMurals(B)).map((item) => item.name)).toEqual(['Antes', 'Candidaturas'])
    expect(holder.audit.at(-1)).toMatchObject({ acao: 'CRIAR', depois: { agentes: [A, B], ator: 'dono', origem: 'agente-opex', conversa: 's1' } })
  })

  it('agente arquivado aparece no acesso marcado como arquivado', async () => {
    const mural = await createMuralAsOwner(owner(), { nome: 'Candidaturas', agentIds: [A, C] })
    expect(mural.access.find((item) => item.agentId === C)).toMatchObject({ archived: true })
  })

  it('reordenar muda só as abas do agente, sem subir a revisão; lista diferente é recusada', async () => {
    const first = await createMuralAsOwner(owner(), { nome: 'Um', agentIds: [A, B] })
    const second = await createMuralAsOwner(owner(), { nome: 'Dois', agentIds: [A, B] })
    const ordered = await reorderMurals(owner(A), A, [second.id, first.id])
    expect(ordered.map((item) => item.name)).toEqual(['Dois', 'Um'])
    expect((await listMurals(B)).map((item) => item.name)).toEqual(['Um', 'Dois'])
    expect(holder.murals.docs.every((doc) => doc.revision === 1)).toBe(true)
    expect(holder.events.at(-1)).toEqual({ event: 'routine-murals-reordered', payload: { agentId: A } })
    await expect(reorderMurals(owner(A), A, [first.id])).rejects.toMatchObject({ status: 400, code: 'MURAL_ORDER_INVALID' })
  })
})

describe('exclusão pelo dono', () => {
  it('apaga mural, erros e histórico, devolve as vagas de todos, audita sem conteúdo e publica a exclusão', async () => {
    const mural = await createMuralAsOwner(owner(), { nome: 'Candidaturas', agentIds: [A, B], dados: { segredo: 'Dados privados' }, html: '<p>Conteúdo do layout</p>' })
    await holder.errors.create({ muralId: mural.id, layoutRevision: 1, signature: 'x', message: 'erro' })
    expect(holder.revisions.docs).toHaveLength(1)
    const result = await deleteMural(owner(A), mural.id)
    expect(result).toEqual({ id: mural.id, name: 'Candidaturas', agentIds: [A, B] })
    expect(holder.murals.docs).toHaveLength(0)
    expect(holder.errors.docs).toHaveLength(0)
    expect(holder.revisions.docs).toHaveLength(0)
    expect(holder.slots.docs.get(A)!.count).toBe(0)
    expect(holder.slots.docs.get(B)!.count).toBe(0)
    const audit = holder.audit.at(-1)!
    expect(audit).toMatchObject({ acao: 'EXCLUIR', antes: { nome: 'Candidaturas' }, depois: { agentes: [A, B], ator: 'dono' } })
    expect(JSON.stringify(audit)).not.toContain('Dados privados')
    expect(JSON.stringify(audit)).not.toContain('Conteúdo do layout')
    expect(holder.events.at(-1)).toEqual({ event: 'routine-mural-deleted', payload: { id: mural.id } })
  })

  it('pela tela de outro agente sem acesso: 404', async () => {
    const mural = await createMural(agent(A), { nome: 'Candidaturas' })
    await expect(deleteMural(owner(B), mural.id)).rejects.toMatchObject({ status: 404 })
    expect(holder.murals.docs).toHaveLength(1)
  })
})

describe('histórico do layout', () => {
  it(`guarda as ${MURAL_LAYOUT_HISTORY} versões mais recentes, com autor e qual é a atual`, async () => {
    const mural = await createMural(agent(A), { nome: 'Candidaturas', html: '<p>v1</p>' })
    for (let index = 2; index <= MURAL_LAYOUT_HISTORY + 3; index++) await writeMuralLayout(agent(A), mural.id, { html: `<p>v${index}</p>` })
    const revisions = await listMuralRevisions(A, mural.id)
    expect(revisions).toHaveLength(MURAL_LAYOUT_HISTORY)
    expect(revisions[0]).toMatchObject({ current: true, by: { kind: 'agent', agentId: A, agentName: 'Agente Candidatador' } })
    expect(revisions.filter((item) => item.current)).toHaveLength(1)
    expect(revisions.map((item) => item.layoutRevision)).toEqual([...revisions.map((item) => item.layoutRevision)].sort((a, b) => b - a))
  })

  it('layout anterior ao histórico entra como "autor não registrado" na primeira gravação nova', async () => {
    const mural = await createMural(agent(A), { nome: 'Candidaturas', html: '<p>antigo</p>' })
    holder.revisions.docs.splice(0)
    await writeMuralLayout(agent(A), mural.id, { html: '<p>novo</p>' })
    const revisions = await listMuralRevisions(A, mural.id)
    expect(revisions.map((item) => [item.layoutRevision, item.by?.kind ?? null])).toEqual([
      [2, 'agent'],
      [1, null],
    ])
  })

  it('voltar grava o layout escolhido como versão nova (com restoredFrom), sem mexer nos dados', async () => {
    const mural = await createMural(agent(A), { nome: 'Candidaturas', html: '<p>v1</p>', dados: { a: 1 } })
    await writeMuralLayout(agent(A), mural.id, { html: '<p>v2</p>' })
    const result = await restoreMuralRevision(owner(A), mural.id, 1)
    expect(result.revision).toBe(3)
    expect((await getMuralLayout(A, mural.id)).layout.html).toBe('<p>v1</p>')
    expect(holder.murals.docs[0]!.dataJson).toBe('{"a":1}')
    const revisions = await listMuralRevisions(A, mural.id)
    expect(revisions[0]).toMatchObject({ layoutRevision: 3, restoredFrom: 1, current: true, by: { kind: 'owner' } })
    expect(revisions).toHaveLength(3)
    expect(holder.audit.at(-1)).toMatchObject({ depois: { parte: 'layout', restauradaDe: 1 } })
    expect(holder.events.at(-1)).toMatchObject({ event: 'routine-mural-updated', payload: { part: 'layout', revision: 3 } })
  })

  it('voltar à versão atual ou a uma que saiu do histórico é recusado', async () => {
    const mural = await createMural(agent(A), { nome: 'Candidaturas', html: '<p>v1</p>' })
    await expect(restoreMuralRevision(owner(A), mural.id, 1)).rejects.toMatchObject({ code: 'MURAL_REVISION_CURRENT' })
    await expect(restoreMuralRevision(owner(A), mural.id, 99)).rejects.toMatchObject({ status: 404, code: 'MURAL_REVISION_NOT_FOUND' })
  })
})

describe('concorrência (revisão adversarial)', () => {
  it('F3: salvar com o acesso visto ao abrir diferente do atual \u00e9 recusado (n\u00e3o rep\u00f5e agente retirado em outra sess\u00e3o)', async () => {
    const mural = await createMuralAsOwner(owner(), { nome: 'Candidaturas', agentIds: [A, B] })
    await updateMuralAccess(viaOpex, mural.id, { agentIds: [A] })
    await expect(updateMuralAccess(owner(A), mural.id, { agentIds: [A, B], expectedAgentIds: [A, B] })).rejects.toMatchObject({ status: 409, code: 'MURAL_ACCESS_CHANGED', details: { agentIds: [A] } })
    expect(holder.murals.docs[0]!.agentIds).toEqual([A])
    expect(holder.slots.docs.get(B)!.count).toBe(0)
    // S\u00f3 o nome (sem acesso) continua passando.
    await updateMuralAccess(owner(A), mural.id, { nome: 'Novo nome' })
    expect(holder.murals.docs[0]!.agentIds).toEqual([A])
  })

  it('F4: atribui\u00e7\u00e3o entre a leitura e a exclus\u00e3o: devolve as vagas dos agentes do documento apagado de fato', async () => {
    const mural = await createMural(agent(A), { nome: 'Candidaturas' })
    const original = holder.murals.deleteOne
    let interleaved = false
    holder.murals.deleteOne = async (filter) => {
      if (!interleaved) {
        interleaved = true
        await updateMuralAccess(owner(), mural.id, { agentIds: [A, B] })
      }
      return original(filter)
    }
    const result = await deleteMural(owner(A), mural.id)
    expect(result.agentIds).toEqual([A, B])
    expect(holder.murals.docs).toHaveLength(0)
    expect(holder.slots.docs.get(A)!.count).toBe(0)
    expect(holder.slots.docs.get(B)!.count).toBe(0)
  })

  it('F4: excluir com o acesso confirmado diferente do atual \u00e9 recusado e nada \u00e9 apagado', async () => {
    const mural = await createMuralAsOwner(owner(), { nome: 'Candidaturas', agentIds: [A, B] })
    await expect(deleteMural(owner(A), mural.id, { expectedAgentIds: [A] })).rejects.toMatchObject({ status: 409, code: 'MURAL_ACCESS_CHANGED' })
    expect(holder.murals.docs).toHaveLength(1)
    await deleteMural(owner(A), mural.id, { expectedAgentIds: [B, A] })
    expect(holder.murals.docs).toHaveLength(0)
  })

  it('F5: o evento de layout s\u00f3 sai com a vers\u00e3o nova j\u00e1 no hist\u00f3rico', async () => {
    const mural = await createMural(agent(A), { nome: 'Candidaturas', html: '<p>v1</p>' })
    await writeMuralLayout(agent(A), mural.id, { html: '<p>v2</p>' })
    await restoreMuralRevision(owner(A), mural.id, 1)
    expect(holder.revisionsAtLayoutEvent).toEqual([
      [1, 2],
      [1, 2, 3],
    ])
  })

  it('F5: a vers\u00e3o atual aparece mesmo sem a linha dela no hist\u00f3rico; exclus\u00e3o no meio n\u00e3o deixa revis\u00e3o \u00f3rf\u00e3', async () => {
    const mural = await createMural(agent(A), { nome: 'Candidaturas', html: '<p>v1</p>' })
    await writeMuralLayout(agent(A), mural.id, { html: '<p>v2</p>' })
    holder.revisions.docs.splice(holder.revisions.docs.findIndex((doc) => doc.layoutRevision === 2), 1)
    const revisions = await listMuralRevisions(A, mural.id)
    expect(revisions.map((item) => [item.layoutRevision, item.current])).toEqual([
      [2, true],
      [1, false],
    ])
    expect(revisions[0]!.by).toMatchObject({ kind: 'agent', agentId: A })

    const create = holder.revisions.create
    holder.revisions.create = async (doc) => {
      // A exclus\u00e3o roda entre a grava\u00e7\u00e3o do layout e a do hist\u00f3rico.
      holder.murals.docs.splice(0)
      holder.revisions.docs.splice(0)
      return create(doc)
    }
    await writeMuralLayout(agent(A), mural.id, { html: '<p>v3</p>' })
    expect(holder.revisions.docs).toHaveLength(0)
  })

  it('F6: mudar o acesso no meio de uma reordena\u00e7\u00e3o n\u00e3o desfaz a ordem do outro agente', async () => {
    const first = await createMuralAsOwner(owner(), { nome: 'Um', agentIds: [A] })
    const second = await createMuralAsOwner(owner(), { nome: 'Dois', agentIds: [A] })
    const original = holder.murals.updateOne
    let interleaved = false
    holder.murals.updateOne = async (filter, update, options) => {
      if (!interleaved && 'revision' in filter) {
        interleaved = true
        // O dono reordena as abas de A entre a leitura e a grava\u00e7\u00e3o do acesso.
        await reorderMurals(owner(A), A, [second.id, first.id])
      }
      return original(filter, update, options)
    }
    await updateMuralAccess(owner(), first.id, { agentIds: [A, B] })
    expect((await listMurals(A)).map((item) => item.name)).toEqual(['Dois', 'Um'])
    expect((await listMurals(B)).map((item) => item.name)).toEqual(['Um'])
  })
})
