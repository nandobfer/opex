import { describe, expect, it } from 'vitest'
import { applyMuralPatch, getAtPointer, muralJsonBytes, MuralPatchError, type MuralJson } from '@/features/routine-agents/murals/patch'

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

  it('orçamento de tamanho: cópias que dobram a cada passo param no primeiro estouro, antes de materializar, sem mexer no original', () => {
    const original: MuralJson = { lista: [{ texto: 'x'.repeat(1_000) }] }
    const snapshot = JSON.stringify(original)
    // Cada cópia leva a coleção inteira, inclusive as cópias anteriores: sem orçamento, 2^60 itens.
    const ops = Array.from({ length: 60 }, () => ({ op: 'copy' as const, from: '/lista', path: '/lista/-' }))
    const started = Date.now()
    let error: unknown
    try {
      applyMuralPatch(original, ops, { maxSize: 64 * 1024 })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(MuralPatchError)
    expect((error as MuralPatchError).code).toBe('MURAL_DATA_TOO_LARGE')
    expect((error as Error).message).toContain('64 KB')
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(JSON.stringify(original)).toBe(snapshot)
  })

  it('o orçamento padrão é o limite dos dados do mural, e remover devolve espaço', () => {
    const big = 'x'.repeat(300 * 1024)
    expect(() => applyMuralPatch({}, [{ op: 'add', path: '/a', value: big }, { op: 'copy', from: '/a', path: '/b' }])).toThrow(expect.objectContaining({ code: 'MURAL_DATA_TOO_LARGE', index: 1 }))
    expect(Object.keys(applyMuralPatch({}, [{ op: 'add', path: '/a', value: big }, { op: 'remove', path: '/a' }, { op: 'add', path: '/b', value: big }]) as object)).toEqual(['b'])
  })

  it('substituição perto do teto: troca um valor de 300 KiB por outro de 300 KiB (o resultado cabe em 512 KiB)', () => {
    const data = { texto: 'a'.repeat(300 * 1024) }
    const next = applyMuralPatch(data, [{ op: 'replace', path: '/texto', value: 'b'.repeat(300 * 1024) }])
    expect((next as { texto: string }).texto[0]).toBe('b')
    // Na raiz e em lista, também desconta o valor trocado.
    expect(() => applyMuralPatch(data, [{ op: 'replace', path: '', value: { outro: 'c'.repeat(300 * 1024) } }])).not.toThrow()
    expect(() => applyMuralPatch({ l: ['a'.repeat(300 * 1024)] }, [{ op: 'replace', path: '/l/0', value: 'd'.repeat(300 * 1024) }])).not.toThrow()
    expect(() => applyMuralPatch(data, [{ op: 'add', path: '/texto', value: 'e'.repeat(300 * 1024) }])).not.toThrow()
  })

  it('o teto é exato em bytes UTF-8 do JSON, com chaves e separadores', () => {
    // {"a":"<L>"} = L + 8 bytes; é ocupa 2 bytes.
    expect(() => applyMuralPatch({}, [{ op: 'add', path: '/a', value: 'x'.repeat(992) }], { maxSize: 1_000 })).not.toThrow()
    expect(() => applyMuralPatch({}, [{ op: 'add', path: '/a', value: 'x'.repeat(993) }], { maxSize: 1_000 })).toThrow(expect.objectContaining({ code: 'MURAL_DATA_TOO_LARGE' }))
    expect(() => applyMuralPatch({}, [{ op: 'add', path: '/a', value: 'é'.repeat(496) }], { maxSize: 1_000 })).not.toThrow()
    expect(() => applyMuralPatch({}, [{ op: 'add', path: '/a', value: 'é'.repeat(497) }], { maxSize: 1_000 })).toThrow(expect.objectContaining({ code: 'MURAL_DATA_TOO_LARGE' }))
    // Segunda chave: vírgula + "b": + valor (988 + 6 = 994).
    const base = { a: 'x'.repeat(980) }
    expect(muralJsonBytes(base)).toBe(988)
    expect(() => applyMuralPatch(base, [{ op: 'add', path: '/b', value: 1 }], { maxSize: 994 })).not.toThrow()
    expect(() => applyMuralPatch(base, [{ op: 'add', path: '/b', value: 12 }], { maxSize: 994 })).toThrow(expect.objectContaining({ code: 'MURAL_DATA_TOO_LARGE' }))
    // Remover devolve o espaço (chave e vírgula inclusive) e mover não cresce.
    expect(() => applyMuralPatch(base, [{ op: 'remove', path: '/a' }, { op: 'add', path: '/c', value: 'y'.repeat(985) }], { maxSize: 993 })).not.toThrow()
    expect(() => applyMuralPatch(base, [{ op: 'move', from: '/a', path: '/z' }], { maxSize: 988 })).not.toThrow()
  })

  it('a chave JSON `__proto__` vira propriedade própria: grava, relê, serializa e não polui o protótipo', () => {
    const next = applyMuralPatch({ registros: {} }, [{ op: 'add', path: '/registros/__proto__', value: { id: 'r1' } }])
    expect(getAtPointer(next, '/registros/__proto__')).toEqual({ id: 'r1' })
    expect(JSON.parse(JSON.stringify(next))).toEqual(JSON.parse('{"registros":{"__proto__":{"id":"r1"}}}'))
    expect(JSON.stringify(next)).toBe('{"registros":{"__proto__":{"id":"r1"}}}')
    expect(({} as Record<string, unknown>).id).toBeUndefined()
    const replaced = applyMuralPatch(JSON.parse('{"__proto__":1}') as MuralJson, [{ op: 'replace', path: '/__proto__', value: 2 }])
    expect(JSON.stringify(replaced)).toBe('{"__proto__":2}')
  })

  it('o seletor [campo=valor] exige propriedade própria (não casa com herdadas)', () => {
    expect(() => applyMuralPatch({ lista: [{}] }, [{ op: 'remove', path: '/lista/[constructor=function Object() { [native code] }]' }])).toThrow(/nenhum item/)
    expect(() => applyMuralPatch({ lista: [{ a: 1 }] }, [{ op: 'remove', path: '/lista/[toString=x]' }])).toThrow(/nenhum item/)
  })

  it('ponteiros com ~1 e ~0 escapados', () => {
    const next = applyMuralPatch({}, [{ op: 'add', path: '/a~1b', value: 1 }, { op: 'add', path: '/c~0d', value: 2 }])
    expect(next).toEqual({ 'a/b': 1, 'c~d': 2 })
  })
})
