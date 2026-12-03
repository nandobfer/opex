import { describe, expect, it } from 'vitest'
import { diffCommand, hunkLines, parseUnifiedDiff } from '@/features/sentinel-agent/diff'
import { headingBefore, itemHash, locateExcerpt, pathsIn } from '@/features/sentinel-agent/plan-items'
import { buildJevScoreQuestions, levelToPercent, parseJevScore, parseTextScores, reasonOf } from '@/features/sentinel-agent/score'
import { decidedEntries, decisionsReferenceText, explainInstructions, explainPrompt, parseExplanations, scoreInstructions } from '@/features/sentinel-agent/prompt'
import { EXPLAIN_HUNK_MAX, REVIEW_SCORE_LEVELS, SCORE_LEVELS } from '@/features/sentinel-agent/constants'

/** Itens do plano, trechos do diff e notas do Agente Sentinela (OPE-232). */

const PLAN = `# Plano

## 3. Abordagem

- A rota \`src/app/api/x/route.ts\` passa a exigir   o escopo \`api:v1:x\`.
- O campo **status** vira enum.
`

describe('itens do plano', () => {
  it('localiza o trecho literal (com tolerância a espaços e marcadores) com offsets e seção', () => {
    const at = locateExcerpt(PLAN, 'A rota `src/app/api/x/route.ts` passa a exigir o escopo `api:v1:x`.')
    expect(at).not.toBeNull()
    expect(PLAN.slice(at!.start, at!.end)).toContain('passa a exigir   o escopo')
    expect(at!.heading).toBe('3. Abordagem')
  })
  it('trecho que não existe no plano é descartado', () => expect(locateExcerpt(PLAN, 'Uma frase inventada pelo redator')).toBeNull())
  it('o hash ignora espaços e caixa e muda com o conteúdo', () => {
    expect(itemHash('O campo **status** vira enum.')).toBe(itemHash('o campo   **status** VIRA enum.'))
    expect(itemHash('O campo status vira enum.')).not.toBe(itemHash('O campo status vira texto.'))
  })
  it('caminhos citados no trecho', () => expect(pathsIn('A rota `src/app/api/x/route.ts` e lib/a.ts')).toEqual(expect.arrayContaining(['src/app/api/x/route.ts', 'lib/a.ts'])))
  it('título mais próximo antes do offset', () => expect(headingBefore(PLAN, PLAN.indexOf('O campo'))).toBe('3. Abordagem'))
})

const diff = (file: string, start: number, body: string) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -${start},2 +${start},3 @@\n ctx\n${body}\n ctx2\n`

describe('trechos do diff', () => {
  it('o hash é estável com mudança de número de linha e espaços e muda com o conteúdo', () => {
    const a = parseUnifiedDiff(diff('src/a.ts', 10, '+const x = 1')).hunks[0]!
    const b = parseUnifiedDiff(diff('src/a.ts', 40, '+const  x = 1 ')).hunks[0]!
    const c = parseUnifiedDiff(diff('src/a.ts', 10, '+const x = 2')).hunks[0]!
    expect(a.hash).toBe(b.hash)
    expect(a.hash).not.toBe(c.hash)
  })
  it('exclui lockfiles e gerados', () => {
    const parsed = parseUnifiedDiff(diff('pnpm-lock.yaml', 1, '+a: 1') + diff('src/b.ts', 1, '+b'))
    expect(parsed.hunks.map((hunk) => hunk.file)).toEqual(['src/b.ts'])
    expect(parsed.excludedFiles).toEqual(['pnpm-lock.yaml'])
  })
  it('acima do teto agrupa por arquivo e marca como cortado', () => {
    const raw = Array.from({ length: 6 }, (_, index) => diff(`src/f${index % 2}.ts`, index * 20 + 1, `+linha ${index}`)).join('')
    const parsed = parseUnifiedDiff(raw, { maxHunks: 3 })
    expect(parsed.truncated).toBe(true)
    expect(parsed.hunks.map((hunk) => hunk.file)).toEqual(['src/f0.ts', 'src/f1.ts'])
  })
  it('o mesmo trecho no diff dos commits e no não commitado não duplica', () => {
    const raw = diff('src/a.ts', 10, '+x') + diff('src/a.ts', 10, '+x')
    expect(parseUnifiedDiff(raw).hunks).toHaveLength(1)
  })
  it('linhas e comando: escopo completo usa a base; correção usa o head avaliado', () => {
    expect(hunkLines({ newStart: 10, newLines: 3, oldStart: 10 })).toBe('L10–12')
    expect(diffCommand({ worktree: '/w', baseRef: 'origin/main', sinceSha: null })).toContain("'origin/main...HEAD'")
    expect(diffCommand({ worktree: '/w', baseRef: 'origin/main', sinceSha: 'abc' })).toContain("'abc..HEAD'")
  })
})

describe('nota', () => {
  it('nível do JEV vira %: 0/25/50/75/100 e valor esperado', () => {
    expect([0, 1, 2, 3, 4].map((level) => levelToPercent(level))).toEqual([0, 25, 50, 75, 100])
    expect(levelToPercent(3.4)).toBe(85)
  })
  it('perguntas do JEV: score + noul por categoria, por tema e "previsto no plano" no desvio', () => {
    const questions = buildJevScoreQuestions({ topics: ['cobrança'], deviation: true })
    expect(questions.level!.type).toBe('score')
    expect(questions.cat_permission!.type).toBe('noul')
    expect(questions.topic_0).toBeDefined()
    expect(questions.inPlan).toBeDefined()
    expect(buildJevScoreQuestions({ topics: [], deviation: false }).inPlan).toBeUndefined()
  })
  it('respostas do JEV → nota, categorias, temas e previsão', () => {
    const result = parseJevScore({ level: { type: 'score', score: 3 } as never, cat_dataModel: { type: 'noul', noul: 0.8 } as never, cat_billing: { type: 'noul', noul: 0.2 } as never, topic_0: { type: 'noul', noul: 0.9 } as never, inPlan: { type: 'noul', noul: 0.1 } as never }, ['cobrança'], true)
    expect(result).toMatchObject({ score: 75, categories: ['dataModel'], topics: ['cobrança'], inPlan: 0.1 })
  })
  it('sem a pergunta principal, a nota falha', () => expect(() => parseJevScore({}, [], false)).toThrow())
  it('JSON do modelo de texto (com cerca) → notas por id', () => {
    const { scores, problem } = parseTextScores('```json\n{"items":[{"id":"I1","level":5,"categories":["permission"],"topics":["Cobrança"],"inPlan":0.2,"reason":"Muda acesso"}]}\n```', ['cobrança'], true)
    expect(scores.get('I1')).toMatchObject({ score: 100, categories: ['permission'], topics: ['cobrança'], inPlan: 0.2, reason: 'Muda acesso' })
    expect(problem).toBeNull()
    const empty = parseTextScores('sem json', [], false)
    expect(empty.scores.size).toBe(0)
    expect(empty.problem?.reason).toBe('no-json')
  })
})

describe('F3 (revisão adversária): diff ilegível nunca vira "sem mudanças"', () => {
  it('saída que não é diff é marcada como ilegível; vazio e só binários não', () => {
    expect(parseUnifiedDiff('fatal: not a git repository').unreadable).toBe(true)
    expect(parseUnifiedDiff('').unreadable).toBe(false)
    expect(parseUnifiedDiff('diff --git a/img.png b/img.png\nindex 1..2 100644\nBinary files a/img.png and b/img.png differ\n').unreadable).toBe(false)
    expect(parseUnifiedDiff(diff('src/a.ts', 1, '+x')).unreadable).toBe(false)
  })

  it('o comando só tolera o código de saída do diff dos arquivos novos', () => {
    const command = diffCommand({ worktree: '/w', baseRef: 'origin/main', sinceSha: null })
    expect(command).toMatch(/git diff [^;]+'origin\/main\.\.\.HEAD' && git diff [^;]+ HEAD && \{/)
  })
})

/** Revisão da prévia (01/12/2026): o diff da OPE-234 (52.982 caracteres) chegava cortado em 20.000 e falhava inteiro. */
describe('diff grande: cada arquivo é lido à parte', () => {
  const bigDiff = (files: number) =>
    Array.from({ length: files }, (_, index) => {
      const body = Array.from({ length: 60 }, (__, line) => `+linha ${line} do arquivo ${index} ${'x'.repeat(30)}`).join('\n')
      return `diff --git a/src/f${index}.ts b/src/f${index}.ts\n--- a/src/f${index}.ts\n+++ b/src/f${index}.ts\n@@ -1,1 +1,61 @@\n ctx\n${body}\n`
    }).join('')

  it('um diff de mais de 20.000 caracteres com vários arquivos lê todos os trechos', () => {
    const raw = bigDiff(12)
    expect(raw.length).toBeGreaterThan(20_000)
    const parsed = parseUnifiedDiff(raw)
    expect(parsed.unreadable).toBe(false)
    expect(parsed.unreadableFiles).toEqual([])
    expect(new Set(parsed.hunks.map((hunk) => hunk.file)).size).toBe(12)
  })

  it('cortado no meio do último trecho: lê os arquivos completos e conta 1 ilegível', () => {
    const raw = bigDiff(12)
    const cut = raw.slice(0, raw.lastIndexOf('+linha 30 do arquivo 11'))
    // Antes (parse do texto inteiro) o corte derrubava a conferência toda.
    const parsed = parseUnifiedDiff(cut)
    expect(parsed.unreadable).toBe(false)
    expect(parsed.unreadableFiles).toEqual(['src/f11.ts'])
    expect(new Set(parsed.hunks.map((hunk) => hunk.file)).size).toBe(11)
  })

  it('saída que não é diff continua ilegível (falha da conferência)', () => {
    const parsed = parseUnifiedDiff('warning: algo inesperado\n')
    expect(parsed.unreadable).toBe(true)
    expect(parsed.unreadableFiles).toEqual([])
  })
})

describe('OPE-238: explicação dos desvios pelo redator', () => {
  const deviation = { id: 'H1', file: 'src/a.ts', oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, text: '+GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz123\n+linha', categories: ['businessRule' as const], topics: [], reason: 'Regra nova', inPlan: 0.5 }

  it('o pedido leva o plano, a categoria e o diff sem o valor do segredo', () => {
    const prompt = explainPrompt({ taskTitle: 'Contas', plan: 'Comparar o refresh.', hunks: [deviation] })
    expect(prompt).toContain('# Plano aprovado\nComparar o refresh.')
    expect(prompt).toContain('## H1 · src/a.ts (L1–2)')
    expect(prompt).toContain('Regra de negócio')
    expect(prompt).toContain('GITHUB_TOKEN=[segredo]')
    expect(prompt).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz123')
  })

  it('o trecho longo é cortado no limite', () => {
    const prompt = explainPrompt({ taskTitle: 'x', plan: 'p', hunks: [{ ...deviation, text: `+${'a'.repeat(EXPLAIN_HUNK_MAX + 500)}` }] })
    expect(prompt).toContain('… (trecho cortado)')
    expect(prompt.length).toBeLessThan(EXPLAIN_HUNK_MAX + 600)
  })

  it('as instruções pedem as três partes, proíbem repetir segredos e levam as instruções do dono', () => {
    const text = explainInstructions('Seja breve.')
    expect(text).toContain('`planned`')
    expect(text).toContain('`changed`')
    expect(text).toContain('`effect`')
    expect(text).toContain('Nunca repita valores')
    expect(text).toContain('Seja breve.')
  })

  it('lê o JSON, descarta o item inválido sozinho e remove segredos da resposta', () => {
    const json = '```json\n' + JSON.stringify({ items: [
      { id: 'H1', planned: 'O plano não falava disso.', changed: 'Passou a usar API_KEY=sk-abcdefghijklmnop123 na chamada.', effect: 'Exige a chave configurada.' },
      { id: 'H2', planned: '', changed: 'x', effect: 'y' },
      { id: 'H3', planned: 'a' },
    ] }) + '\n```'
    const { explanations } = parseExplanations(json)
    expect([...explanations.keys()]).toEqual(['H1'])
    expect(explanations.get('H1')!.changed).toBe('Passou a usar API_KEY=[segredo] na chamada.')
    expect(parseExplanations('não é json').explanations.size).toBe(0)
  })
})

describe('OPE-248: a confer\u00eancia julga contra o que o dono decidiu', () => {
  it('a nota da confer\u00eancia usa a escala pr\u00f3pria e diz que n\u00e3o estar no plano n\u00e3o \u00e9 motivo para nota alta (JEV)', () => {
    const review = buildJevScoreQuestions({ topics: [], deviation: true })
    expect(review.level).toMatchObject({ type: 'score', criteria: [...REVIEW_SCORE_LEVELS] })
    expect((review.level as { instructions: string }).instructions).toContain('N\u00e3o estar escrito no plano N\u00c3O \u00e9 motivo para nota alta')
    expect((review.inPlan as { instructions: string }).instructions).toContain('decorre do plano aprovado ou de uma decis\u00e3o do dono')
  })

  it('crit\u00e9rio 8: a triagem continua com a escala e a pergunta de antes', () => {
    const triage = buildJevScoreQuestions({ topics: [], deviation: false })
    expect(triage.level).toMatchObject({ criteria: [...SCORE_LEVELS], instructions: 'Quanto esta mudan\u00e7a precisa de uma decis\u00e3o humana do dono do produto antes de seguir? Escolha a situa\u00e7\u00e3o que melhor descreve o trecho.' })
    expect(triage).not.toHaveProperty('inPlan')
    expect(scoreInstructions({ topics: [], deviation: false, extra: '' })).not.toContain('DECIDIU')
  })

  it('a nota por modelo de texto da confer\u00eancia recebe o mesmo crit\u00e9rio e a escala pr\u00f3pria', () => {
    const text = scoreInstructions({ topics: [], deviation: true, extra: '' })
    expect(text).toContain('N\u00e3o estar escrito no plano N\u00c3O \u00e9 motivo para nota alta')
    expect(text).toContain(REVIEW_SCORE_LEVELS[1])
    expect(text).toContain('Decis\u00f5es do dono')
  })

  it('o motivo da nota da confer\u00eancia vem da escala da confer\u00eancia', () => {
    expect(reasonOf(25, [], [], true)).toBe(REVIEW_SCORE_LEVELS[1])
    expect(reasonOf(25, [])).toBe(SCORE_LEVELS[1])
    expect(reasonOf(100, ['businessRule'], [], true)).toBe('Decisão nova cara de errar · Regra de negócio')
  })

  const item = (overrides: Record<string, unknown>) => ({ excerpt: 'Trecho  do\nplano', summary: 'Resumo', decision: null, decidedIn: null, ...overrides }) as Parameters<typeof decidedEntries>[0][number]

  it('as decis\u00f5es da triagem viram a refer\u00eancia (respondidas, recomendadas, reaproveitadas e decididas em vN)', () => {
    const answered = { id: 'd1', question: 'Qual escopo?', context: null, kind: 'single', options: [{ id: 'o1', label: 'api:v1:x', description: null }], recommendedIds: ['o1'], answer: { optionIds: ['o1'], otherText: null, freeText: null, source: 'owner', answeredAt: null }, status: 'answered', reusedFrom: null }
    const entries = decidedEntries([item({ decision: answered }), item({ decidedIn: 1, summary: 'Bot\u00e3o na tela' }), item({ decision: { ...answered, answer: null, status: 'pending' } }), item({})])
    expect(entries).toEqual([
      { question: 'Qual escopo?', answer: 'api:v1:x', excerpt: 'Trecho do plano' },
      { question: 'Bot\u00e3o na tela', answer: 'decidido no plano v1', excerpt: 'Trecho do plano' },
    ])
    expect(decisionsReferenceText(entries)).toBe('- Qual escopo? \u2192 api:v1:x (trecho: "Trecho do plano")\n- Bot\u00e3o na tela \u2192 decidido no plano v1 (trecho: "Trecho do plano")')
    expect(decisionsReferenceText([])).toBe('')
  })

  it('a refer\u00eancia \u00e9 cortada no teto, com a contagem do que ficou de fora', () => {
    const many = Array.from({ length: 10 }, (_, index) => ({ question: `Pergunta ${index}`, answer: 'x'.repeat(40), excerpt: '' }))
    const text = decisionsReferenceText(many, 200)
    expect(text.length).toBeLessThan(260)
    expect(text).toMatch(/\u2026 \(\d+ decis\u00e3o\(\u00f5es\) cortada\(s\)\)$/)
  })

  it('a explica\u00e7\u00e3o recebe as decis\u00f5es e s\u00f3 diz "O plano n\u00e3o falava disso." quando nada cobre a mudan\u00e7a', () => {
    const prompt = explainPrompt({ taskTitle: 'T', plan: 'P', decisions: '- Qual escopo? \u2192 api:v1:x', hunks: [] })
    expect(prompt).toContain('# Decis\u00f5es do dono\n- Qual escopo? \u2192 api:v1:x')
    expect(explainPrompt({ taskTitle: 'T', plan: 'P', hunks: [] })).toContain('# Decis\u00f5es do dono\n(nenhuma)')
    const instructions = explainInstructions('')
    expect(instructions).toContain('Decorre da decis\u00e3o')
    expect(instructions).toContain('S\u00f3 quando nem o plano nem as decis\u00f5es falam disso')
  })
})

describe('OPE-248 (F1): a refer\u00eancia usa a decis\u00e3o que o dono respondeu na origem', () => {
  const options = [{ id: 'o1', label: 'A', description: null }, { id: 'o2', label: 'B', description: null }]
  const origin = { id: 'd-v1', question: 'Qual formato?', context: null, kind: 'single', options, recommendedIds: ['o1'], answer: { optionIds: ['o1'], otherText: null, freeText: null, source: 'owner', answeredAt: null }, status: 'answered', reusedFrom: null } as const
  const v1 = { excerpt: 'Exportar em A', summary: 'Formato', hash: 'h1', decision: origin, decidedIn: null }
  const origins = new Map([['tr1', [v1]]])

  it('reaproveitada num card com op\u00e7\u00f5es em outra ordem: vale a resposta da origem (A), n\u00e3o a op\u00e7\u00e3o de mesmo id no card novo', () => {
    // Triagem antiga (antes da corre\u00e7\u00e3o): o card novo inverteu as op\u00e7\u00f5es e copiou o id `o1`.
    const reused = { ...origin, id: 'd-v2', options: [{ id: 'o1', label: 'B', description: null }, { id: 'o2', label: 'A', description: null }], answer: { ...origin.answer, source: 'reused' }, status: 'reused', reusedFrom: { triageId: 'tr1', planVersion: 1 } }
    const entries = decidedEntries([{ excerpt: 'Exportar em A', summary: 'Formato', hash: 'h1', decision: reused, decidedIn: null }] as never, origins as never)
    expect(entries).toEqual([{ question: 'Qual formato?', answer: 'A', excerpt: 'Exportar em A' }])
  })

  it('item "decidido em v1" com o v\u00ednculo leva a pergunta e a resposta da decis\u00e3o de origem', () => {
    const applied = { excerpt: 'Bot\u00e3o Exportar', summary: 'Bot\u00e3o', hash: 'h9', decision: null, decidedIn: 1, decidedFrom: { triageId: 'tr1', decisionId: 'd-v1' } }
    expect(decidedEntries([applied] as never, origins as never)).toEqual([{ question: 'Qual formato?', answer: 'A', excerpt: 'Bot\u00e3o Exportar' }])
  })

  it('item antigo sem o v\u00ednculo (ou origem ausente) continua s\u00f3 com a vers\u00e3o', () => {
    const legacy = { excerpt: 'x', summary: 'Bot\u00e3o', decision: null, decidedIn: 1 }
    expect(decidedEntries([legacy] as never, origins as never)).toEqual([{ question: 'Bot\u00e3o', answer: 'decidido no plano v1', excerpt: 'x' }])
    expect(decidedEntries([{ ...legacy, decidedFrom: { triageId: 'sumiu', decisionId: 'd' } }] as never, origins as never)[0]!.answer).toBe('decidido no plano v1')
  })
})
