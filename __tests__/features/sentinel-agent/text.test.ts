import { describe, expect, it } from 'vitest'
import { diffCommand, hunkLines, parseUnifiedDiff } from '@/features/sentinel-agent/diff'
import { headingBefore, itemHash, locateExcerpt, pathsIn } from '@/features/sentinel-agent/plan-items'
import { buildJevScoreQuestions, levelToPercent, parseJevScore, parseTextScores } from '@/features/sentinel-agent/score'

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
    const scores = parseTextScores('```json\n{"items":[{"id":"I1","level":5,"categories":["permission"],"topics":["Cobrança"],"inPlan":0.2,"reason":"Muda acesso"}]}\n```', ['cobrança'], true)
    expect(scores.get('I1')).toMatchObject({ score: 100, categories: ['permission'], topics: ['cobrança'], inPlan: 0.2, reason: 'Muda acesso' })
    expect(parseTextScores('sem json', [], false).size).toBe(0)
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
