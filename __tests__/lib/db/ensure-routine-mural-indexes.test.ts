import { describe, expect, it, vi } from 'vitest'
import { memoryModel } from '../../helpers/memory-model'
import { muralSlotModel } from '../../helpers/mural-slots'

/**
 * Migração dos índices dos murais (OPE-255): o índice de nome antigo (não único, da primeira prévia) é trocado pelo
 * único depois de renomear os nomes repetidos; as vagas nascem dos murais gravados e nunca diminuem.
 */

vi.mock('@/lib/db/models/RoutineMural', () => ({ RoutineMural: {}, RoutineMuralError: {}, RoutineMuralSlot: {} }))

import { ensureRoutineMuralIndexes, type MuralIndexDeps } from '@/lib/db/migrations/ensure-routine-mural-indexes'

const A = 'a'.repeat(24)
const B = 'b'.repeat(24)

function deps(indexes: { name: string; unique?: boolean }[]) {
  const murals = memoryModel()
  const slots = muralSlotModel()
  const calls: string[] = []
  const slotUpdates: { _id: string; update: Record<string, Record<string, number>> }[] = []
  const value = {
    murals: Object.assign(murals, {
      createIndexes: async () => void calls.push('createIndexes'),
      collection: { indexes: async () => indexes, dropIndex: async (name: string) => void calls.push(`drop:${name}`) },
    }),
    slots: {
      createIndexes: async () => undefined,
      updateOne: async (filter: { _id: string }, update: Record<string, Record<string, number>>) => {
        slotUpdates.push({ _id: filter._id, update })
        const current = slots.docs.get(filter._id) ?? { count: 0, seq: 0 }
        slots.docs.set(filter._id, { count: Math.max(current.count, update.$max!.count!), seq: Math.max(current.seq, update.$max!.seq!) })
      },
    },
    errors: { createIndexes: async () => undefined },
  }
  return { murals, slots, calls, slotUpdates, deps: value as unknown as MuralIndexDeps }
}

const seed = (murals: ReturnType<typeof memoryModel>, rows: [string, string, number, string][]) => {
  rows.forEach(([agent, name, order, createdAt], index) => murals.docs.push({ _id: `${index + 1}`.padStart(24, '0'), agentIds: [agent], name, nameKey: name.toLowerCase(), order, createdAt: new Date(createdAt) }))
}

describe('ensureRoutineMuralIndexes', () => {
  it('índice de nome antigo n\u00e3o \u00fanico: renomeia os repetidos (o mais antigo fica), descarta o antigo e cria o \u00fanico', async () => {
    const ctx = deps([{ name: '_id_' }, { name: 'agentIds_1_nameKey_1' }])
    seed(ctx.murals, [
      [A, 'Candidaturas', 0, '2026-12-01'],
      [A, 'candidaturas', 1, '2026-12-02'],
      [B, 'Candidaturas', 0, '2026-12-01'],
    ])
    await ensureRoutineMuralIndexes(ctx.deps)
    expect(ctx.calls).toEqual(['drop:agentIds_1_nameKey_1', 'createIndexes'])
    expect(ctx.murals.docs.map((doc) => [doc.name, doc.nameKey])).toEqual([
      ['Candidaturas', 'candidaturas'],
      ['candidaturas (2)', 'candidaturas (2)'],
      ['Candidaturas', 'candidaturas'],
    ])
  })

  it('com o \u00edndice j\u00e1 \u00fanico n\u00e3o mexe em nomes nem descarta nada; vagas nascem dos murais e nunca diminuem', async () => {
    const ctx = deps([{ name: 'agentIds_1_nameKey_1', unique: true }])
    seed(ctx.murals, Array.from({ length: 19 }, (_, index) => [A, `Mural ${index}`, index, `2026-12-${String(index + 1).padStart(2, '0')}`] as [string, string, number, string]))
    ctx.slots.docs.set(B, { count: 3, seq: 7 })
    await ensureRoutineMuralIndexes(ctx.deps)
    expect(ctx.calls).toEqual(['createIndexes'])
    expect(ctx.slots.docs.get(A)).toEqual({ count: 19, seq: 19 })
    expect(ctx.slots.docs.get(B)).toEqual({ count: 3, seq: 7 })
    expect(ctx.slotUpdates.every((item) => '$max' in item.update)).toBe(true)
  })
})
