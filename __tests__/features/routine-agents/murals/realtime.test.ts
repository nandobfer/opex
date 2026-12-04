import { describe, expect, it } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { invalidateRoutineMural } from '@/features/routine-agents/hooks/useRoutineRealtime'
import { routineKeys } from '@/features/routine-agents/hooks/keys'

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
})
