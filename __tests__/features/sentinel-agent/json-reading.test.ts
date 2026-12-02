import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseCards, parseExplanations, parseSplit } from '@/features/sentinel-agent/prompt'
import { parseTextScores } from '@/features/sentinel-agent/score'

/**
 * Regressões da OPE-239: o redator copia trechos do plano com cercas de código (```) para dentro das strings do
 * JSON, e a leitura antiga quebrava o texto em ``` ("respondeu sem a lista de itens do plano").
 */

/** Marcação do plugin Magic Context que vaza antes do JSON (`<seção>N<seção> `). */
const mark = (n: number) => `\u00a7${n}\u00a7 `

/** Resposta real do redator na triagem do plano v1 da mesa da OPE-239 (sem as 4 crases da Saída da IA). */
const realSplit = readFileSync(join(__dirname, 'fixtures', 'split-crases-ope-239-v1.txt'), 'utf8')

const items = (result: ReturnType<typeof parseSplit>) => ('items' in result ? result.items : null)

describe('parseSplit com crases dentro das strings', () => {
  it('segundo exemplo: lê os 31 itens da resposta real (prefixo, chaves e escapes dentro das strings)', () => {
    const list = items(parseSplit(mark(2) + realSplit))
    expect(list).toHaveLength(31)
    expect(list![0]!.excerpt).toBe('Criar um **utilitário puro compartilhado** que varre o texto procurando objetos `{…}` com chaves balanceadas. Dentro de um candidato, ele respeita strings JSON e escapes (`\\"`, `\\\\`). Fora dos candidatos, crases e aspas da prosa são ignoradas.')
    expect(list![30]!.summary).toBe('Decisão em aberto D3: manter fora do escopo o isolamento da marcação `\u00a7N\u00a7` do Magic Context nas sessões do Sentinela.')
    expect(list![22]!.excerpt).toContain('bloco ```diff')
  })

  it('primeiro exemplo: excerpt com "bloco ```diff" e com cerca ```ts…```', () => {
    const text = mark(30) + JSON.stringify({ items: [
      { excerpt: 'Mostrar o diff no bloco ```diff do card', summary: 'Diff no card', previousDecisionId: null },
      { excerpt: 'Exemplo:\n```ts\nconst x = { a: 1 }\n```', summary: 'Exemplo de código', previousDecisionId: 'd-I2' },
    ] })
    expect(items(parseSplit(text))).toEqual([
      { excerpt: 'Mostrar o diff no bloco ```diff do card', summary: 'Diff no card', previousDecisionId: null },
      { excerpt: 'Exemplo:\n```ts\nconst x = { a: 1 }\n```', summary: 'Exemplo de código', previousDecisionId: 'd-I2' },
    ])
  })

  it('JSON puro e cerca ```json (3 e 4 crases) continuam funcionando', () => {
    const raw = '{"items":[{"excerpt":"a","summary":"b"}]}'
    for (const text of [raw, '```json\n' + raw + '\n```', 'Segue:\n````json\n' + raw + '\n````']) expect(items(parseSplit(text))).toEqual([{ excerpt: 'a', summary: 'b', previousDecisionId: null }])
  })

  it('sem a lista, devolve o motivo', () => {
    expect(parseSplit('não consegui dividir')).toEqual({ problem: { reason: 'no-json', candidates: 0, invalid: 0, issues: [] } })
    const truncated = parseSplit(mark(2) + realSplit.slice(0, 4000))
    expect('problem' in truncated && truncated.problem.reason).toBe('invalid-json')
  })
})

describe('cards, notas e explicações com crases dentro das strings', () => {
  it('parseCards lê os cards com context e description citando código', () => {
    const text = mark(5) + JSON.stringify({ cards: [
      { id: 'I1', question: 'Qual formato?', context: 'O plano cita ```diff e `{`', kind: 'single', options: [{ label: 'A', description: 'Cerca ```ts\n}\n```' }, { label: 'B' }], recommended: [0] },
    ] })
    const { cards, problem } = parseCards(text)
    expect(problem).toBeNull()
    expect(cards.get('I1')).toMatchObject({ context: 'O plano cita ```diff e `{`', recommendedIds: ['o1'] })
    expect(parseCards('sem json').problem?.reason).toBe('no-json')
  })

  it('parseTextScores lê as notas com reason contendo crases', () => {
    const text = '```json\n' + JSON.stringify({ items: [{ id: 'I1', level: 4, categories: [], topics: [], reason: 'Muda o bloco ```diff e `}`' }] }) + '\n```'
    const { scores, problem } = parseTextScores(text, [], false)
    expect(problem).toBeNull()
    expect(scores.get('I1')).toMatchObject({ score: 75, reason: 'Muda o bloco ```diff e `}`' })
  })

  it('parseExplanations lê as explicações que citam código com cerca', () => {
    const text = JSON.stringify({ items: [{ id: 'H1', planned: 'Nada sobre ```sql', changed: 'Criou ```ts\nfn()\n```', effect: 'Muda `{}`' }] })
    expect(parseExplanations(text).explanations.get('H1')).toEqual({ planned: 'Nada sobre ```sql', changed: 'Criou ```ts\nfn()\n```', effect: 'Muda `{}`' })
  })
})
