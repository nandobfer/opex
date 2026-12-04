import { describe, expect, it, vi } from 'vitest'
import { memoryModel } from '../../helpers/memory-model'
import { muralSlotModel } from '../../helpers/mural-slots'

/**
 * Migração dos índices dos murais (OPE-255): o índice único de nome tem nome e chave próprios e a migração nunca
 * remove índice (dois processos migrando ao mesmo tempo não desfazem o trabalho um do outro); os nomes repetidos são
 * renomeados como alteração de metadados (revisão, autor, auditoria e evento); as vagas nascem dos murais gravados.
 */

vi.mock('@/lib/db/models/RoutineMural', () => ({ RoutineMural: {}, RoutineMuralError: {}, RoutineMuralSlot: {} }))

import { ensureRoutineMuralIndexes, type MuralIndexDeps, type MuralRename } from '@/lib/db/migrations/ensure-routine-mural-indexes'

const A = 'a'.repeat(24)
const B = 'b'.repeat(24)

type IndexInfo = { name: string; unique?: boolean; key?: Record<string, number> }

/** Banco compartilhado entre "processos": murais, índices e vagas. */
function sharedDb(indexes: IndexInfo[]) {
  const murals = memoryModel()
  const slots = muralSlotModel()
  const dropped: string[] = []
  return { murals, slots, indexes, dropped }
}

function process(db: ReturnType<typeof sharedDb>, hooks: { beforeCreate?: () => Promise<void> } = {}) {
  const announced: MuralRename[] = []
  const scheduled: (() => Promise<void>)[] = []
  const failing = { audit: false }
  const deps = {
    murals: {
      find: db.murals.find,
      updateOne: db.murals.updateOne,
      createIndexes: async () => {
        await hooks.beforeCreate?.()
        if (!db.indexes.some((index) => index.name === 'mural_name_unique')) db.indexes.push({ name: 'mural_name_unique', unique: true, key: { nameKey: 1, agentIds: 1 } })
      },
      collection: { indexes: async () => [...db.indexes], dropIndex: async (name: string) => void db.dropped.push(name) },
    },
    slots: {
      createIndexes: async () => undefined,
      updateOne: async (filter: { _id: string }, update: { $max: { count: number; seq: number } }) => {
        const current = db.slots.docs.get(filter._id) ?? { count: 0, seq: 0 }
        db.slots.docs.set(filter._id, { count: Math.max(current.count, update.$max.count), seq: Math.max(current.seq, update.$max.seq) })
      },
    },
    errors: { createIndexes: async () => undefined },
    deliver: async (rename: MuralRename) => {
      if (failing.audit) throw new Error('auditoria fora do ar')
      announced.push(rename)
    },
    schedule: (task: () => Promise<void>) => void scheduled.push(task),
  }
  /** Roda o que foi agendado para depois do boot. */
  const flush = async () => {
    for (const task of scheduled.splice(0)) await task()
  }
  return { deps: deps as unknown as MuralIndexDeps, announced, flush, failing }
}

const seed = (db: ReturnType<typeof sharedDb>, rows: [string, string, number, string][]) => {
  rows.forEach(([agent, name, order, createdAt], index) =>
    db.murals.docs.push({ _id: `${index + 1}`.padStart(24, '0'), agentIds: [agent], name, nameKey: name.toLowerCase(), order, revision: 3, lastChange: { part: 'data', by: { kind: 'owner' }, at: new Date('2026-12-01') }, createdAt: new Date(createdAt) }),
  )
}

describe('ensureRoutineMuralIndexes', () => {
  it('nomes repetidos: renomeia (o mais antigo fica) como alteração de metadados e cria o índice único sem remover o antigo', async () => {
    const db = sharedDb([{ name: '_id_' }, { name: 'agentIds_1_nameKey_1' }])
    seed(db, [
      [A, 'Candidaturas', 0, '2026-12-01'],
      [A, 'candidaturas', 1, '2026-12-02'],
      [B, 'Candidaturas', 0, '2026-12-01'],
    ])
    const one = process(db)
    await ensureRoutineMuralIndexes(one.deps)
    expect(db.dropped).toEqual([])
    expect(db.indexes.map((index) => index.name)).toEqual(['_id_', 'agentIds_1_nameKey_1', 'mural_name_unique'])
    expect(db.murals.docs.map((doc) => [doc.name, doc.nameKey, doc.revision])).toEqual([
      ['Candidaturas', 'candidaturas', 3],
      ['candidaturas (2)', 'candidaturas (2)', 4],
      ['Candidaturas', 'candidaturas', 3],
    ])
    expect(db.murals.docs[1]!.lastChange).toMatchObject({ part: 'meta', by: { kind: 'system', reason: 'nome repetido ajustado' } })
    // Auditoria e evento: só depois do boot (agendados), com a revisão nova; entregues, a pendência some.
    expect(one.announced).toEqual([])
    expect(db.murals.docs[1]!.pendingRename).toMatchObject({ from: 'candidaturas', to: 'candidaturas (2)', revision: 4 })
    await one.flush()
    expect(db.murals.docs[1]).not.toHaveProperty('pendingRename')
    expect(one.announced).toEqual([{ id: db.murals.docs[1]!._id, from: 'candidaturas', to: 'candidaturas (2)', revision: 4 }])
  })

  it('dois processos migrando ao mesmo tempo: o segundo retoma depois de o primeiro instalar o índice único e não o remove nem renomeia de novo', async () => {
    const db = sharedDb([{ name: '_id_' }, { name: 'agentIds_1_nameKey_1' }])
    seed(db, [
      [A, 'Quadro', 0, '2026-12-01'],
      [A, 'quadro', 1, '2026-12-02'],
    ])
    // Os dois leem os índices antes de qualquer um criar o único.
    const first = process(db)
    let resumeSecond!: () => void
    const secondPaused = new Promise<void>((resolve) => (resumeSecond = resolve))
    const second = process(db)
    const indexesRead = second.deps.murals.collection.indexes
    let readDone!: () => void
    const secondRead = new Promise<void>((resolve) => (readDone = resolve))
    second.deps.murals.collection.indexes = async () => {
      const result = await indexesRead()
      readDone()
      await secondPaused
      return result
    }
    const running = ensureRoutineMuralIndexes(second.deps)
    await secondRead
    await ensureRoutineMuralIndexes(first.deps)
    expect(db.indexes.some((index) => index.name === 'mural_name_unique')).toBe(true)
    resumeSecond()
    await running
    await Promise.all([first.flush(), second.flush()])
    expect(db.dropped).toEqual([])
    expect(db.indexes.filter((index) => index.name === 'mural_name_unique')).toHaveLength(1)
    expect(db.murals.docs.map((doc) => [doc.name, doc.revision])).toEqual([
      ['Quadro', 3],
      ['quadro (2)', 4],
    ])
    // A renomeação é anunciada uma vez só, por quem conseguir reservar a pendência.
    expect([...first.announced, ...second.announced]).toHaveLength(1)
  })

  it('um nome repetido que entra entre a limpeza e a criação do índice (11000) faz a limpeza rodar de novo', async () => {
    const db = sharedDb([{ name: '_id_' }])
    seed(db, [[A, 'Quadro', 0, '2026-12-01']])
    let attempts = 0
    const ctx = process(db, {
      beforeCreate: async () => {
        attempts++
        if (attempts === 1) {
          seed(db, [[A, 'QUADRO', 1, '2026-12-03']])
          db.murals.docs[1]!._id = '9'.repeat(24)
          throw Object.assign(new Error('E11000'), { code: 11000 })
        }
      },
    })
    await ensureRoutineMuralIndexes(ctx.deps)
    expect(attempts).toBe(2)
    expect(db.murals.docs.map((doc) => doc.nameKey)).toEqual(['quadro', 'quadro (2)'])
  })

  it('renomeação gravada e criação do índice falhando: a pendência fica no banco e é entregue no boot seguinte, uma vez só', async () => {
    const db = sharedDb([{ name: '_id_' }])
    seed(db, [
      [A, 'Quadro', 0, '2026-12-01'],
      [A, 'quadro', 1, '2026-12-02'],
    ])
    const crashed = process(db, {
      beforeCreate: async () => {
        throw new Error('MongoServerError: interrompido')
      },
    })
    await expect(ensureRoutineMuralIndexes(crashed.deps)).rejects.toThrow('interrompido')
    expect(db.murals.docs[1]).toMatchObject({ name: 'quadro (2)', revision: 4, pendingRename: { revision: 4 } })
    // Este processo morreu antes de entregar (a tarefa agendada nunca rodou). No boot seguinte o nome já é único:
    // nada é renomeado de novo, mas a pendência é entregue.
    const next = process(db)
    await ensureRoutineMuralIndexes(next.deps)
    expect(db.murals.docs.map((doc) => [doc.name, doc.revision])).toEqual([
      ['Quadro', 3],
      ['quadro (2)', 4],
    ])
    await next.flush()
    expect(next.announced).toEqual([{ id: db.murals.docs[1]!._id, from: 'quadro', to: 'quadro (2)', revision: 4 }])
    expect(db.murals.docs[1]).not.toHaveProperty('pendingRename')
    const third = process(db)
    await ensureRoutineMuralIndexes(third.deps)
    await third.flush()
    expect(third.announced).toEqual([])
  })

  it('auditoria falhando na entrega: a pendência é liberada e volta a ser tentada', async () => {
    const db = sharedDb([{ name: '_id_' }])
    seed(db, [
      [A, 'Quadro', 0, '2026-12-01'],
      [A, 'quadro', 1, '2026-12-02'],
    ])
    const one = process(db)
    one.failing.audit = true
    await ensureRoutineMuralIndexes(one.deps)
    await one.flush()
    expect(one.announced).toEqual([])
    expect(db.murals.docs[1]!.pendingRename).toMatchObject({ revision: 4, claimedAt: null })
    const two = process(db)
    await ensureRoutineMuralIndexes(two.deps)
    await two.flush()
    expect(two.announced).toHaveLength(1)
    expect(db.murals.docs[1]).not.toHaveProperty('pendingRename')
  })

  it('com o índice único já criado não mexe em nomes; vagas nascem dos murais e nunca diminuem', async () => {
    const db = sharedDb([{ name: 'mural_name_unique', unique: true }])
    seed(db, Array.from({ length: 19 }, (_, index) => [A, `Mural ${index}`, index, `2026-12-${String(index + 1).padStart(2, '0')}`] as [string, string, number, string]))
    db.slots.docs.set(B, { count: 3, seq: 7 })
    const ctx = process(db)
    await ensureRoutineMuralIndexes(ctx.deps)
    expect(ctx.announced).toEqual([])
    expect(db.slots.docs.get(A)).toEqual({ count: 19, seq: 19 })
    expect(db.slots.docs.get(B)).toEqual({ count: 3, seq: 7 })
  })
})
