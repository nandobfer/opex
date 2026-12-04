import { describe, expect, it } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { invalidateRoutineMural, invalidateRoutineMuralOrder, removeRoutineMural } from '@/features/routine-agents/hooks/useRoutineRealtime'
import { routineKeys } from '@/features/routine-agents/hooks/keys'
import { wasMuralDeleted } from '@/features/routine-agents/hooks/mural-deleted'

/** Tempo real dos murais (OPE-255): `routine-mural-updated` invalida a lista e, pela parte, os dados ou o layout. */

const AGENT = 'a'.repeat(24)
const M1 = '1'.repeat(24)
const M2 = '2'.repeat(24)

function seeded() {
  const client = new QueryClient()
  for (const key of [routineKeys.murals(AGENT), routineKeys.mural(AGENT, M1), routineKeys.muralData(AGENT, M1), routineKeys.mural(AGENT, M2), routineKeys.muralData(AGENT, M2)]) client.setQueryData(key, { ok: true })
  const stale = () => client.getQueryCache().getAll().filter((query) => query.state.isInvalidated).map((query) => query.queryKey.slice(1, 2).concat(query.queryKey.slice(3)).join(':'))
  return { client, stale }
}

describe('invalidateRoutineMural', () => {
  it('dados: a lista e os dados daquele mural (o layout não recarrega)', () => {
    const { client, stale } = seeded()
    invalidateRoutineMural(client, { id: M1, revision: 3, part: 'data' })
    expect(stale().sort()).toEqual(['mural-data:' + M1, 'murals'].sort())
  })

  it('layout: a lista e o detalhe daquele mural', () => {
    const { client, stale } = seeded()
    invalidateRoutineMural(client, { id: M2, revision: 4, part: 'layout' })
    expect(stale().sort()).toEqual(['mural:' + M2, 'murals'].sort())
  })

  it('meta: só a lista (aba nova ou nome novo); payload sem id é ignorado', () => {
    const { client, stale } = seeded()
    invalidateRoutineMural(client, { id: M1, revision: 1, part: 'meta' })
    expect(stale()).toEqual(['murals'])
    const other = seeded()
    invalidateRoutineMural(other.client, undefined)
    expect(other.stale()).toEqual([])
  })

  it('OPE-256: layout também relê o histórico daquele mural', () => {
    const { client } = seeded()
    client.setQueryData(routineKeys.muralRevisions(M1), [])
    invalidateRoutineMural(client, { id: M1, revision: 5, part: 'layout' })
    expect(client.getQueryState(routineKeys.muralRevisions(M1))?.isInvalidated).toBe(true)
  })
})

describe('OPE-256: exclusão e ordem', () => {
  it('routine-mural-deleted: tira detalhe, dados e histórico do cache, relê as listas e marca o mural como excluído', () => {
    const { client, stale } = seeded()
    client.setQueryData(routineKeys.muralRevisions(M1), [])
    removeRoutineMural(client, { id: M1 })
    expect(client.getQueryData(routineKeys.mural(AGENT, M1))).toBeUndefined()
    expect(client.getQueryData(routineKeys.muralData(AGENT, M1))).toBeUndefined()
    expect(client.getQueryData(routineKeys.muralRevisions(M1))).toBeUndefined()
    expect(client.getQueryData(routineKeys.mural(AGENT, M2))).toEqual({ ok: true })
    expect(stale()).toEqual(['murals'])
    expect(wasMuralDeleted(M1)).toBe(true)
    expect(wasMuralDeleted(M2)).toBe(false)
  })

  it('routine-murals-reordered: só a lista daquele agente', () => {
    const { client, stale } = seeded()
    client.setQueryData(routineKeys.murals('b'.repeat(24)), [])
    invalidateRoutineMuralOrder(client, { agentId: AGENT })
    expect(stale()).toEqual(['murals'])
    expect(client.getQueryState(routineKeys.murals('b'.repeat(24)))?.isInvalidated).toBe(false)
  })
})
