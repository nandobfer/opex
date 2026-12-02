import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { extractModelJson, extractModelJsonText, MODEL_JSON_PROBLEM_LABELS, parseModelJson } from '@/lib/ai/model-json'

/** Leitura do JSON das respostas dos modelos (OPE-239): crases e chaves dentro das strings não quebram a leitura. */

/** Marcação de mensagem do plugin Magic Context que vaza antes do JSON (`<seção>N<seção> `). */
const mark = (n: number) => `\u00a7${n}\u00a7 `

const withFences = {
  items: [
    { excerpt: 'Mostrar o bloco ```diff do PR', summary: 'Cerca ```ts\nconst a = 1\n``` citada' },
    { excerpt: '"summary" com ``` no meio', summary: 'ok' },
  ],
}

describe('extractModelJson', () => {
  it('lê o JSON inteiro com crases dentro das strings, sem e com cerca externa', () => {
    const raw = JSON.stringify(withFences)
    expect(extractModelJson(raw)).toEqual(withFences)
    expect(extractModelJson('```json\n' + raw + '\n```')).toEqual(withFences)
    expect(extractModelJson('````json\n' + raw + '\n````')).toEqual(withFences)
  })

  it('chaves desbalanceadas dentro de strings não abrem nem fecham candidatos', () => {
    const value = { a: 'retomar a busca no próximo `{`.', b: 'objetos `{…}`', c: '}', d: { e: '{{' } }
    expect(extractModelJson(JSON.stringify(value))).toEqual(value)
  })

  it('respeita escapes encadeados, inclusive string que termina em barra invertida', () => {
    const value = { a: 'escapes (`\\"`, `\\\\`)', b: 'aspas "x" e \\"y\\"', c: 'termina em \\', d: '}' }
    const raw = JSON.stringify(value)
    expect(raw).toContain('\\\\\\"')
    expect(extractModelJson(raw)).toEqual(value)
  })

  it('aceita texto antes e depois do JSON e chaves soltas na prosa', () => {
    const raw = JSON.stringify(withFences)
    expect(extractModelJson(mark(30) + raw)).toEqual(withFences)
    expect(extractModelJson(mark(2) + raw + '\n\nPronto.')).toEqual(withFences)
    expect(extractModelJson('Segue: use `{x}` e {"quebrado": } antes.\n```json\n' + raw + '\n```\nFim {y}')).toEqual(withFences)
  })

  it('first e last escolhem o primeiro ou o último objeto de nível superior; objetos internos não contam', () => {
    const text = 'feito\n```json\n{"ok": false, "inner": {"ok": "interno"}}\n```\nmais\n```json\n{"ok": true}\n```'
    expect(extractModelJson(text)).toEqual({ ok: false, inner: { ok: 'interno' } })
    expect(extractModelJson(text, { from: 'last' })).toEqual({ ok: true })
    expect(extractModelJson('{"a":{"b":{"c":1}}}', { from: 'last' })).toEqual({ a: { b: { c: 1 } } })
    expect(extractModelJsonText(text, { from: 'last' })).toBe('{"ok": true}')
  })

  it('sem JSON devolve null', () => {
    expect(extractModelJson('sem json')).toBeNull()
    expect(extractModelJsonText('{x}')).toBeNull()
  })
})

describe('parseModelJson', () => {
  const schema = z.object({ items: z.array(z.object({ excerpt: z.string() })) })

  it('devolve o primeiro candidato que valida no schema', () => {
    const result = parseModelJson('{"other":1}\n' + JSON.stringify(withFences), schema)
    expect(result.ok && result.data.items).toHaveLength(2)
  })

  it('diagnóstico: sem JSON, JSON inválido e fora do formato, sem valores da resposta', () => {
    const none = parseModelJson('sem json', schema)
    expect(!none.ok && none.problem).toEqual({ reason: 'no-json', candidates: 0, invalid: 0, issues: [] })

    const truncated = parseModelJson('{"items":[{"excerpt":"a"', schema)
    expect(!truncated.ok && truncated.problem.reason).toBe('invalid-json')
    expect(!truncated.ok && truncated.problem.invalid).toBeGreaterThan(0)

    // JSON cortado depois de itens completos: os itens internos são lidos, mas o motivo continua "JSON inválido".
    const cut = parseModelJson('{"items":[{"excerpt":"a"},{"excerpt":"b"},{"exc', schema)
    expect(!cut.ok && cut.problem).toMatchObject({ reason: 'invalid-json', candidates: 2, invalid: 2 })

    const wrong = parseModelJson('{"items":[{"excerpt":42,"segredo":"sk-123"}]}', schema)
    expect(wrong.ok).toBe(false)
    if (wrong.ok) return
    expect(wrong.problem).toMatchObject({ reason: 'schema', candidates: 1, invalid: 0 })
    expect(wrong.problem.issues).toEqual(['items.0.excerpt:invalid_type'])
    expect(JSON.stringify(wrong.problem)).not.toContain('sk-123')
    expect(JSON.stringify(wrong.problem)).not.toContain('42')
    expect(MODEL_JSON_PROBLEM_LABELS[wrong.problem.reason]).toBe('JSON fora do formato esperado')
  })
})
