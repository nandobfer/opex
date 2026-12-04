import { describe, expect, it } from 'vitest'
import { MuralAccessError, diffAccess, muralEditPatch, reorderPositions, sortByTabOrder, tabOrderOf } from '@/features/routine-agents/murals/access'
import { appearedToast, goneToast, muralListChanges } from '@/features/routine-agents/murals/list-changes'
import { muralAuthorPhrase } from '@/features/routine-agents/murals/author-label'
import { muralAgentIdsSchema, muralOwnerFormSchema } from '@/features/routine-agents/murals/schemas'
import type { MuralSummaryDto } from '@/features/routine-agents/murals/types'

/** Regras puras do compartilhamento dos murais (OPE-256): acesso, ordem por agente, mudanças da lista e o autor. */

const A = 'a'.repeat(24)
const B = 'b'.repeat(24)
const C = 'c'.repeat(24)

describe('diffAccess', () => {
  it('separa quem entra e quem sai, sem repetição', () => {
    expect(diffAccess([A, B], [B, C, C])).toEqual({ added: [C], removed: [A], next: [B, C] })
  })

  it('decisão do dono: o criador pode sair (não há agente protegido)', () => {
    expect(diffAccess([A], [B])).toEqual({ added: [B], removed: [A], next: [B] })
  })

  it('lista vazia é recusada: o mural precisa de ao menos um agente', () => {
    expect(() => diffAccess([A], [])).toThrow(MuralAccessError)
    expect(muralAgentIdsSchema.safeParse([]).success).toBe(false)
    expect(muralAgentIdsSchema.safeParse([A, A]).success).toBe(false)
    expect(muralOwnerFormSchema.safeParse({ nome: 'Candidaturas', descricao: '', agentIds: [A] }).success).toBe(true)
  })
})

describe('muralEditPatch (só o que mudou desde a abertura)', () => {
  const initial = { nome: 'Candidaturas', descricao: 'Kanban', agentIds: [A, B] }
  it('nome só: sem agentes; acesso alterado leva o acesso visto; nada mudou: null', () => {
    expect(muralEditPatch(initial, { ...initial, nome: 'Novo' })).toEqual({ nome: 'Novo' })
    expect(muralEditPatch(initial, { ...initial, agentIds: [B, A] })).toBeNull()
    expect(muralEditPatch(initial, { ...initial, agentIds: [A] })).toEqual({ agentIds: [A], agentIdsEsperados: [A, B] })
  })
})

describe('ordem das abas por agente', () => {
  const docs = [
    { _id: '1', order: 0, tabOrder: { [A]: 2, [B]: 0 } },
    { _id: '2', order: 1, tabOrder: { [A]: 0 } },
    { _id: '3', order: 5, tabOrder: null },
  ]

  it('usa a posição do agente e, sem ela, o order legado', () => {
    expect(tabOrderOf(docs[0]!, B)).toBe(0)
    expect(tabOrderOf(docs[1]!, B)).toBe(1)
    expect(sortByTabOrder(docs, A).map((doc) => doc._id)).toEqual(['2', '1', '3'])
    expect(sortByTabOrder(docs, B).map((doc) => doc._id)).toEqual(['1', '2', '3'])
  })

  it('reorderPositions só aceita exatamente os murais do agente', () => {
    expect(reorderPositions(['1', '2'], ['2', '1'])).toEqual({ '2': 0, '1': 1 })
    expect(reorderPositions(['1', '2'], ['1'])).toBeNull()
    expect(reorderPositions(['1', '2'], ['1', '3'])).toBeNull()
    expect(reorderPositions(['1', '2'], ['1', '1'])).toBeNull()
  })
})

describe('mudanças da lista com a página aberta', () => {
  const mural = (id: string, createdBy: MuralSummaryDto['createdBy']) => ({ id, name: `Mural ${id}`, createdBy }) as MuralSummaryDto

  it('criado pelo próprio agente, compartilhado com ele e os que sumiram', () => {
    const known = new Map([['x', 'Antigo']])
    const next = [mural('m1', { kind: 'agent', agentId: A, agentName: 'Agente Candidatador', runId: null, sessionId: null }), mural('m2', { kind: 'agent', agentId: B, agentName: 'Agente Outro', runId: null, sessionId: null }), mural('m3', { kind: 'owner' })]
    const { appeared, gone } = muralListChanges(known, next, A)
    expect(appeared.map(appearedToast)).toEqual(['Agente Candidatador criou o mural "Mural m1"', 'O mural "Mural m2" agora aparece neste agente', 'O mural "Mural m3" agora aparece neste agente'])
    expect(gone).toEqual([{ id: 'x', name: 'Antigo' }])
    expect(goneToast('Antigo', true)).toBe('O mural "Antigo" foi excluído')
    expect(goneToast('Antigo', false)).toBe('O mural "Antigo" não está mais neste agente')
  })
})

describe('autor', () => {
  it('dono pela tela, pelo Agente Opex, pelo Maddox, por token, agente e sem registro', () => {
    expect(muralAuthorPhrase({ kind: 'owner' })).toBe('por você')
    expect(muralAuthorPhrase({ kind: 'owner', via: 'opex' })).toBe('pelo Agente Opex')
    expect(muralAuthorPhrase({ kind: 'owner', via: 'maddox' })).toBe('pelo Maddox')
    expect(muralAuthorPhrase({ kind: 'owner', via: 'token', tokenName: 'CI' })).toBe('por um token (CI)')
    expect(muralAuthorPhrase({ kind: 'agent', agentId: A, agentName: 'Agente X', runId: null, sessionId: null })).toBe('por Agente X')
    expect(muralAuthorPhrase(null)).toBe('por autor não registrado')
  })
})
