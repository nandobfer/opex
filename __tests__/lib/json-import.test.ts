import { describe, expect, it } from 'vitest'
import { describeJsonSyntaxError, EMPTY_JSON_MESSAGE, formatIssuePath, parseJsonText } from '@/lib/json-import'

/** Leitura compartilhada do JSON dos Importar (OPE-237, extraída na OPE-257). */

describe('json-import', () => {
  it('formata o caminho do Zod como agents[1].triggers[0].to', () => {
    expect(formatIssuePath(['agents', 1, 'triggers', 0, 'to'])).toBe('agents[1].triggers[0].to')
    expect(formatIssuePath([3, 'value', 'key'])).toBe('[3].value.key')
    expect(formatIssuePath([])).toBe('')
  })

  it('texto vazio e erro de sintaxe viram erro sem caminho, em pt-BR', () => {
    expect(parseJsonText('   ')).toEqual({ ok: false, errors: [{ path: '', message: EMPTY_JSON_MESSAGE }] })
    const broken = parseJsonText('{ "agents": [')
    expect(broken.ok).toBe(false)
    if (!broken.ok) expect(broken.errors[0]!.message).toMatch(/JSON (inválido|incompleto)/)
    expect(parseJsonText('{"a":1}')).toEqual({ ok: true, value: { a: 1 } })
  })

  it('usa linha e coluna quando o motor informa a posição, e a dica de quem chamou no resto', () => {
    expect(describeJsonSyntaxError('{\n  x', new SyntaxError('Unexpected token x in JSON at position 4'))).toBe('JSON inválido na linha 2, coluna 3')
    expect(describeJsonSyntaxError('?', new SyntaxError('qualquer'), 'Dica própria')).toBe('Dica própria')
  })
})
