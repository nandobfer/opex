/**
 * Vagas dos murais por agente (`routine_mural_slots`, OPE-255) em memória, com a semântica atômica do Mongo usada por
 * `reserveSlot`: `findOneAndUpdate({ _id, count: { $lt } }, { $inc }, { upsert, new })`. Sem vaga, o upsert colide
 * com o `_id` existente (11000).
 */

export const duplicateKeyError = () => Object.assign(new Error('E11000 duplicate key'), { code: 11000 })

export function muralSlotModel() {
  const docs = new Map<string, { count: number; seq: number }>()
  return {
    docs,
    findOneAndUpdate: (filter: { _id: string; count: { $lt: number } }) => ({
      lean: async () => {
        const current = docs.get(String(filter._id))
        if (current && current.count >= filter.count.$lt) throw duplicateKeyError()
        const next = { count: (current?.count ?? 0) + 1, seq: (current?.seq ?? 0) + 1 }
        docs.set(String(filter._id), next)
        return next
      },
    }),
    findOne: (filter: { _id: string }) => ({ select: () => ({ lean: async () => (docs.has(String(filter._id)) ? { _id: filter._id } : null) }) }),
    updateOne: async (filter: { _id: string }, update: { $inc?: { count: number }; $setOnInsert?: { count: number; seq: number } }, options?: { upsert?: boolean }) => {
      await Promise.resolve()
      const current = docs.get(String(filter._id))
      if (current && update.$inc) current.count += update.$inc.count
      if (!current && options?.upsert && update.$setOnInsert) docs.set(String(filter._id), { ...update.$setOnInsert })
    },
  }
}
