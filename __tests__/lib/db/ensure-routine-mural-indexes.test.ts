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
    announce: (renames: MuralRename[]) => void announced.push(...renames),
  }
  return { deps: deps as unknown as MuralIndexDeps, announced }
}

const seed = (db: ReturnType<typeof sharedDb>, rows: [string, string, number, string][]) => {
  rows.forEach(([agent, name, order, createdAt], index) =>
    db.murals.docs.push({ _id: `${index + 1}`.padStart(24, '0'), agentIds: [agent], name, nameKey: name.toLowerCase(), order, revision: 3, lastChange: { part: 'data', by: { kind: 'owner' }, at: new Date('2026-12-01') }, createdAt: new Date(createdAt) }),
  )
}

describe('ensureRoutineMuralIndexes', () => {
  it('nomes repetidos: renomeia (o mais antigo fica) como altera\u00e7\u00e3o de metadados e cria o \u00edndice \u00fanico sem remover o antigo', async () => {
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
    // Auditoria e evento: anunciados depois de persistir, com a revis\u00e3o nova.
    expect(one.announced).toEqual([{ id: db.murals.docs[1]!._id, from: 'candidaturas', to: 'candidaturas (2)', revision: 4 }])
  })

  it('dois processos migrando ao mesmo tempo: o segundo retoma depois de o primeiro instalar o \u00edndice \u00fanico e n\u00e3o o remove nem renomeia de novo', async () => {
    const db = sharedDb([{ name: '_id_' }, { name: 'agentIds_1_nameKey_1' }])
    seed(db, [
      [A, 'Quadro', 0, '2026-12-01'],
      [A, 'quadro', 1, '2026-12-02'],
    ])
    // Os dois leem os \u00edndices antes de qualquer um criar o \u00fanico.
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
    expect(db.dropped).toEqual([])
    expect(db.indexes.filter((index) => index.name === 'mural_name_unique')).toHaveLength(1)
    expect(db.murals.docs.map((doc) => [doc.name, doc.revision])).toEqual([
      ['Quadro', 3],
      ['quadro (2)', 4],
    ])
    expect(first.announced).toHaveLength(1)
    expect(second.announced).toEqual([])
  })

  it('um nome repetido que entra entre a limpeza e a cria\u00e7\u00e3o do \u00edndice (11000) faz a limpeza rodar de novo', async () => {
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

  it('com o \u00edndice \u00fanico j\u00e1 criado n\u00e3o mexe em nomes; vagas nascem dos murais e nunca diminuem', async () => {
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
