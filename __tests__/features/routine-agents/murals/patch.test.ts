import { describe, expect, it } from 'vitest'
import { applyMuralPatch, getAtPointer, MuralPatchError, type MuralJson } from '@/features/routine-agents/murals/patch'

/** Operações nos dados de um mural (OPE-255, D2): JSON Patch + `[campo=valor]`, lote atômico. */

const board = (): MuralJson => ({
  colunas: [
    { id: 'enviada', titulo: 'Candidatura enviada', cards: [{ id: 'c1', vaga: 'Dev' }, { id: 'c2', vaga: 'Tech Lead' }] },
    { id: 'entrevista', titulo: 'Entrevista', cards: [] },
  ],
})

describe('applyMuralPatch', () => {
  it('add acrescenta no fim com "-" e acha a coluna pelo id', () => {
    const next = applyMuralPatch(board(), [{ op: 'add', path: '/colunas/[id=enviada]/cards/-', value: { id: 'c3', vaga: 'QA' } }])
    expect(getAtPointer(next, '/colunas/0/cards/2')).toEqual({ id: 'c3', vaga: 'QA' })
  })

  it('add num índice insere antes e cria chave em objeto', () => {
    const next = applyMuralPatch(board(), [
      { op: 'add', path: '/colunas/0/cards/0', value: { id: 'c0' } },
      { op: 'add', path: '/atualizado', value: '2026-12-04' },
    ])
    expect(getAtPointer(next, '/colunas/0/cards/0/id')).toBe('c0')
    expect(getAtPointer(next, '/atualizado')).toBe('2026-12-04')
  })

  it('move um card entre colunas pelo id, sem depender do índice', () => {
    const next = applyMuralPatch(board(), [{ op: 'move', from: '/colunas/[id=enviada]/cards/[id=c2]', path: '/colunas/[id=entrevista]/cards/-' }])
    expect(getAtPointer(next, '/colunas/0/cards')).toEqual([{ id: 'c1', vaga: 'Dev' }])
    expect(getAtPointer(next, '/colunas/1/cards')).toEqual([{ id: 'c2', vaga: 'Tech Lead' }])
  })

  it('replace, remove, copy e test', () => {
    const next = applyMuralPatch(board(), [
      { op: 'test', path: '/colunas/[id=enviada]/titulo', value: 'Candidatura enviada' },
      { op: 'replace', path: '/colunas/[id=enviada]/titulo', value: 'Enviadas' },
      { op: 'copy', from: '/colunas/0/cards/[id=c1]', path: '/colunas/1/cards/-' },
      { op: 'remove', path: '/colunas/0/cards/[id=c1]' },
    ])
    expect(getAtPointer(next, '/colunas/0/titulo')).toBe('Enviadas')
    expect(getAtPointer(next, '/colunas/0/cards')).toEqual([{ id: 'c2', vaga: 'Tech Lead' }])
    expect(getAtPointer(next, '/colunas/1/cards')).toEqual([{ id: 'c1', vaga: 'Dev' }])
  })

  it('replace na raiz troca tudo', () => {
    expect(applyMuralPatch(board(), [{ op: 'replace', path: '', value: { vazio: true } }])).toEqual({ vazio: true })
  })

  it('o lote é atômico: a falha na 3ª operação não deixa nada aplicado e o original fica intacto', () => {
    const original = board()
    const snapshot = JSON.stringify(original)
    let error: unknown
    try {
      applyMuralPatch(original, [
        { op: 'add', path: '/colunas/0/cards/-', value: { id: 'c9' } },
        { op: 'replace', path: '/colunas/1/titulo', value: 'X' },
        { op: 'remove', path: '/colunas/[id=inexistente]' },
      ])
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(MuralPatchError)
    expect((error as MuralPatchError).index).toBe(2)
    expect((error as MuralPatchError).code).toBe('MURAL_PATCH_INVALID')
    expect((error as Error).message).toContain('Operação 3')
    expect((error as Error).message).toContain('id = "inexistente"')
    expect(JSON.stringify(original)).toBe(snapshot)
  })

  it('test falho dá MURAL_TEST_FAILED', () => {
    expect(() => applyMuralPatch(board(), [{ op: 'test', path: '/colunas/0/titulo', value: 'outro' }])).toThrow(expect.objectContaining({ code: 'MURAL_TEST_FAILED', index: 0 }))
  })

  it('recusa caminhos e operações inválidos com o motivo', () => {
    expect(() => applyMuralPatch(board(), [{ op: 'add', path: 'colunas', value: 1 }])).toThrow(/deve começar com "\/"/)
    expect(() => applyMuralPatch(board(), [{ op: 'replace', path: '/colunas/9', value: 1 }])).toThrow(/fora da lista/)
    expect(() => applyMuralPatch(board(), [{ op: 'replace', path: '/naoexiste', value: 1 }])).toThrow(/use `add`/)
    expect(() => applyMuralPatch(board(), [{ op: 'add', path: '/colunas/[id=enviada]', value: 1 }])).toThrow(/use `replace`/)
    expect(() => applyMuralPatch(board(), [{ op: 'move', from: '/colunas', path: '/colunas/0/x' }])).toThrow(/dentro dele mesmo/)
    expect(() => applyMuralPatch(board(), [{ op: 'add', path: '/x', value: undefined }])).toThrow(/falta `value`/)
  })

  it('ponteiros com ~1 e ~0 escapados', () => {
    const next = applyMuralPatch({}, [{ op: 'add', path: '/a~1b', value: 1 }, { op: 'add', path: '/c~0d', value: 2 }])
    expect(next).toEqual({ 'a/b': 1, 'c~d': 2 })
  })
})
