import { describe, expect, it } from 'vitest'
import { diffCommand, hunkLines, parseUnifiedDiff } from '@/features/sentinel-agent/diff'
import { headingBefore, itemHash, locateExcerpt, pathsIn } from '@/features/sentinel-agent/plan-items'
import { buildJevScoreQuestions, levelToPercent, parseJevScore, parseTextScores } from '@/features/sentinel-agent/score'
import { explainInstructions, explainPrompt, parseExplanations } from '@/features/sentinel-agent/prompt'
import { EXPLAIN_HUNK_MAX } from '@/features/sentinel-agent/constants'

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
