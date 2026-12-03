import { describe, expect, it } from 'vitest'
import { answerDiffers, canApply, canApproveDeviations, canImplement, canReplanDeviations, decisionCounts, deviationCounts, deviationSummary, explanationMissingNote, implementBlock, joinNotes, ownerFacingReason, unreviewedSentence } from '@/features/sentinel-agent/progress'
import { reuseDecisions } from '@/features/sentinel-agent/reuse'
import { decisionsFeedback, deviationsFeedback, humanReviewItems, humanReviewPrSection, parseCards, parseSplit } from '@/features/sentinel-agent/prompt'
import { sentinelCanApply, sentinelCanRetriage, sentinelImplementBlockReason } from '@/features/sentinel-agent/workbench-gate'
import type { PlanDecision, PlanItem, ReviewHunk } from '@/features/sentinel-agent/types'

/** Progresso das decisões (D7, D8), reaproveitamento entre versões, desvios (D10) e textos ao planejador e ao PR. */

const decision = (overrides: Partial<PlanDecision> = {}): PlanDecision => ({
  id: 'd-I1',
  question: 'Qual escopo?',
  context: null,
  kind: 'single',
  options: [
    { id: 'o1', label: 'api:v1:x', description: null },
    { id: 'o2', label: 'api:v1:*', description: null },
  ],
  recommendedIds: ['o1'],
  answer: { optionIds: ['o1'], otherText: null, freeText: null, source: 'recommended', answeredAt: null },
  status: 'answered',
  reusedFrom: null,
  ...overrides,
})

const item = (overrides: Partial<PlanItem> = {}): PlanItem => ({
  id: 'I1', excerpt: 'A rota exige o escopo', summary: 'Escopo', start: 0, end: 10, heading: null, hash: 'h1', score: 80, categories: [], topics: [], paths: [], reason: null, forcedBy: null, decision: decision(), decidedIn: null, ...overrides,
})

const hunk = (overrides: Partial<ReviewHunk> = {}): ReviewHunk => ({
  id: 'H1', file: 'src/a.ts', oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, text: '+x', hash: 'x', score: 90, categories: [], topics: [], inPlan: 0.1, reason: 'Muda acesso', forcedBy: null, cls: 'deviation', answer: null, ...overrides,
})

describe('D8: a recomendada pré-selecionada já conta como decidida', () => {
  it('recomendada conta; resposta livre sem resposta fica pendente', () => {
    const counts = decisionCounts([item(), item({ id: 'I2', decision: decision({ id: 'd-I2', kind: 'free', options: [], recommendedIds: [], answer: null, status: 'pending' }) })])
    expect(counts).toEqual({ total: 2, decided: 1, pending: 1, differs: 0 })
  })
})

describe('D7: Implementar só com todas respondidas e iguais ao plano', () => {
  it('pendente bloqueia', () => expect(implementBlock({ total: 1, decided: 0, pending: 1, differs: 0 })?.code).toBe('SENTINEL_DECISIONS_PENDING'))
  it('resposta diferente bloqueia e libera o Aplicar', () => {
    const counts = decisionCounts([item({ decision: decision({ answer: { optionIds: ['o2'], otherText: null, freeText: null, source: 'owner', answeredAt: 'x' } }) })])
    expect(implementBlock(counts)?.code).toBe('SENTINEL_DECISIONS_CHANGED')
    expect(canApply(counts)).toBe(true)
  })
  it('"Outra resposta" difere do plano', () => expect(answerDiffers(decision({ answer: { optionIds: ['o1'], otherText: 'outra', freeText: null, source: 'owner', answeredAt: 'x' } }))).toBe(true))
  it('todas iguais ao plano: implementa e não aplica', () => {
    const counts = decisionCounts([item()])
    expect(canImplement(counts)).toBe(true)
    expect(canApply(counts)).toBe(false)
    expect(canImplement(null)).toBe(true)
  })
  it('barra da mesa: a regra vale só para a triagem concluída da versão vigente', () => {
    const summary = { applies: true, executions: { triage: true, review: true }, triage: { id: 't', planVersion: 2, state: 'done' as const, outcome: 'review' as const, total: 2, pending: 1, differs: 0 }, review: null }
    expect(sentinelImplementBlockReason(summary, 2)).toContain('1 decisão')
    expect(sentinelImplementBlockReason(summary, 3)).toBeNull()
    expect(sentinelCanApply({ ...summary, triage: { ...summary.triage, pending: 0, differs: 1 } }, 2)).toBe(true)
  })
})

describe('OPE-235: "Tentar a triagem novamente" só com a triagem da versão vigente que falhou', () => {
  const failed = { applies: true, executions: { triage: true, review: true }, triage: { id: 't', planVersion: 2, state: 'failed' as const, outcome: 'failed' as const, total: 0, pending: 0, differs: 0 }, review: null }
  it('triagem vigente que falhou, com o Sentinela aplicado: disponível', () => expect(sentinelCanRetriage(failed, 2)).toBe(true))
  it('casos de borda: sem triagem, versão anterior, em andamento, concluída, Sentinela desligado ou mesa sem plano', () => {
    expect(sentinelCanRetriage({ ...failed, triage: null }, 2)).toBe(false)
    expect(sentinelCanRetriage(failed, 3)).toBe(false)
    expect(sentinelCanRetriage({ ...failed, triage: { ...failed.triage, state: 'running' } }, 2)).toBe(false)
    expect(sentinelCanRetriage({ ...failed, triage: { ...failed.triage, state: 'done' } }, 2)).toBe(false)
    expect(sentinelCanRetriage({ ...failed, applies: false, executions: { triage: false, review: false } }, 2)).toBe(false)
    expect(sentinelCanRetriage({ ...failed, triage: { ...failed.triage, planVersion: 0 } }, 0)).toBe(false)
    expect(sentinelCanRetriage(null, 2)).toBe(false)
  })
})

describe('reaproveitamento entre versões do plano', () => {
  it('mesmo trecho com resposta igual ao plano vira "reused" (não conta)', () => {
    const [next] = reuseDecisions([item({ decision: decision({ answer: null, status: 'pending' }) })], [{ triageId: 'tr1', planVersion: 1, itemHash: 'h1', decision: decision() }])
    expect(next!.decision).toMatchObject({ status: 'reused', reusedFrom: { triageId: 'tr1', planVersion: 1 } })
    expect(decisionCounts([next!]).total).toBe(0)
  })
  it('mesmo trecho com resposta que mudava o plano continua aberto e preenchido', () => {
    const previous = decision({ answer: { optionIds: ['o2'], otherText: null, freeText: null, source: 'owner', answeredAt: 'x' } })
    const [next] = reuseDecisions([item()], [{ triageId: 'tr1', planVersion: 1, itemHash: 'h1', decision: previous }])
    expect(next!.decision).toMatchObject({ status: 'answered', answer: { optionIds: ['o2'], source: 'reused' } })
  })
  it('item que aplica uma decisão anterior (previousDecisionId) não ganha card', () => {
    const [next] = reuseDecisions([item({ hash: 'novo' })], [{ triageId: 'tr1', planVersion: 1, itemHash: 'h1', decision: decision() }], new Map([['I1', 'd-I1']]))
    expect(next).toMatchObject({ decision: null, decidedIn: 1, decidedFrom: { triageId: 'tr1', decisionId: 'd-I1' } })
  })
  it('OPE-248 (F1): o card novo com as opções em outra ordem reaproveita a pergunta e as opções da origem (a resposta continua sendo a mesma opção)', () => {
    const previous = decision()
    const chosen = previous.options.find((option) => option.id === previous.answer!.optionIds[0])!
    const reordered = decision({ answer: null, status: 'pending', options: [...previous.options].reverse().map((option, index) => ({ ...option, id: `o${index + 1}` })) })
    const [next] = reuseDecisions([item({ decision: reordered })], [{ triageId: 'tr1', planVersion: 1, itemHash: 'h1', decision: previous }])
    expect(next!.decision!.status).toBe('reused')
    expect(next!.decision!.options.find((option) => option.id === next!.decision!.answer!.optionIds[0])!.label).toBe(chosen.label)
  })
})

describe('D10: desvios', () => {
  it('"Aprovar e seguir" só sem desvio pedindo mudança; "Enviar ao planejador" com todos respondidos e alguma mudança', () => {
    const kept = deviationCounts([hunk({ answer: { answer: 'keep', text: null, answeredAt: 'x' } })])
    expect(canApproveDeviations(kept)).toBe(true)
    expect(canReplanDeviations(kept)).toBe(false)
    const reverted = deviationCounts([hunk({ answer: { answer: 'revert', text: null, answeredAt: 'x' } }), hunk({ id: 'H2', answer: null })])
    expect(canApproveDeviations(reverted)).toBe(false)
    expect(canReplanDeviations(reverted)).toBe(false)
    expect(canReplanDeviations(deviationCounts([hunk({ answer: { answer: 'other', text: 'faça X', answeredAt: 'x' } })]))).toBe(true)
  })
})

describe('textos do redator, do planejador e do PR', () => {
  it('divisão e cards do redator (ids estáveis, recomendada pelo índice, card inválido descartado)', () => {
    expect(parseSplit('{"items":[{"excerpt":"a","summary":"b"}]}')).toEqual({ items: [{ excerpt: 'a', summary: 'b', previousDecisionId: null }] })
    const { cards } = parseCards('{"cards":[{"id":"I1","question":"Qual?","kind":"single","options":[{"label":"A"},{"label":"B"}],"recommended":[1]},{"id":"I2","question":"Só uma","kind":"single","options":[{"label":"A"}]}]}')
    expect(cards.get('I1')).toMatchObject({ id: 'd-I1', options: [{ id: 'o1' }, { id: 'o2' }], recommendedIds: ['o2'] })
    expect(cards.has('I2')).toBe(false)
  })
  it('decisões ao planejador trazem pergunta, trecho, o que o plano adotava e a resposta', () => {
    const text = decisionsFeedback([item({ decision: decision({ answer: { optionIds: ['o2'], otherText: null, freeText: null, source: 'owner', answeredAt: 'x' } }) })])
    expect(text).toContain('Qual escopo?')
    expect(text).toContain('O plano adotava: api:v1:x')
    expect(text).toContain('Resposta do dono: api:v1:*')
  })
  it('desvios ao planejador trazem arquivo, linhas e a decisão do dono', () => {
    const text = deviationsFeedback([hunk({ answer: { answer: 'revert', text: 'volte ao plano', answeredAt: 'x' } })])
    expect(text).toContain('src/a.ts (L1–2)')
    expect(text).toContain('Reverter ao plano — volte ao plano')
  })
  it('OPE-238 (R2): desvio explicado vai ao planejador só com as três linhas, sem o diff', () => {
    const explanation = { planned: 'O plano não falava disso.', changed: 'Passou a comparar o token de acesso.', effect: 'Contas sem refresh deixam de ser deduplicadas.' }
    const text = deviationsFeedback([hunk({ explanation, answer: { answer: 'keep', text: null, answeredAt: 'x' } })])
    expect(text).toContain('O plano previa: O plano não falava disso.')
    expect(text).toContain('A implementação fez: Passou a comparar o token de acesso.')
    expect(text).toContain('Efeito: Contas sem refresh deixam de ser deduplicadas.')
    expect(text).not.toContain('```diff')
  })
  it('OPE-238: desvio sem explicação (redator falhou ou conferência antiga) continua indo com o diff', () => {
    for (const explanation of [null, undefined]) {
      const text = deviationsFeedback([hunk({ explanation, answer: { answer: 'revert', text: null, answeredAt: 'x' } })])
      expect(text).toContain('```diff')
      expect(text).not.toContain('O plano previa:')
    }
  })
  it('OPE-238/OPE-249: aviso dos desvios sem explicação junto do que ficou sem avaliar (o card mostra o motivo, não o código)', () => {
    expect(explanationMissingNote(0)).toBeNull()
    expect(joinNotes('Não avaliados: x.', explanationMissingNote(2))).toBe('Não avaliados: x. O redator não explicou 2 desvio(s); esses cards mostram só o motivo da nota.')
    expect(joinNotes(null, null)).toBeNull()
  })
  it('Revisão humana: desvios e trechos de nota alta, da maior nota para a menor, e a seção do PR', () => {
    const items = humanReviewItems([hunk({ cls: 'ok', score: 20 }), hunk({ id: 'H2', file: 'src/b.ts', cls: 'flag', score: 75 }), hunk({ id: 'H3', cls: 'carried', score: 95 })], 70)
    expect(items.map((entry) => [entry.file, entry.score, entry.deviation])).toEqual([['src/a.ts', 95, true], ['src/b.ts', 75, false]])
    expect(humanReviewPrSection(items)).toContain('## Revisão humana')
    expect(humanReviewPrSection([])).toBe('')
  })
  it('OPE-249 (P3, dono em 03/12/2026): a tabela do PR continua com arquivo e linhas; o item leva a explicação para a mesa', () => {
    const explanation = { planned: 'Nada.', changed: 'Criou a rota.', effect: 'Grava a posse.' }
    const items = humanReviewItems([hunk({ id: 'H1', cls: 'deviation', score: 100, explanation })], 70)
    expect(items[0]!.explanation).toEqual(explanation)
    const section = humanReviewPrSection(items)
    expect(section).toContain('| Arquivo | Linhas | Nota | Motivo |')
    expect(section).toContain('`src/a.ts`')
    expect(section).toContain(items[0]!.lines)
  })
})

describe('OPE-249: resumo da conferência para o card curto da Saída da IA', () => {
  it('conta avaliados (com nota), aprovados, pedem mudança, para decidir e a maior nota', () => {
    const summary = deviationSummary([
      hunk({ id: 'H1', cls: 'deviation', score: 100, answer: { answer: 'keep', text: null, answeredAt: 'x' } }),
      hunk({ id: 'H2', cls: 'deviation', score: 90, answer: { answer: 'revert', text: null, answeredAt: 'x' } }),
      hunk({ id: 'H3', cls: 'deviation', score: 80, answer: null }),
      hunk({ id: 'H4', cls: 'ok', score: 10 }),
      hunk({ id: 'H5', cls: 'ok', score: null }),
    ])
    expect(summary).toEqual({ evaluated: 4, deviations: 3, approved: 1, changed: 1, pending: 1, topScore: 100 })
  })
  it('sem nenhum trecho com nota, a maior nota é nula', () => {
    expect(deviationSummary([hunk({ score: null, cls: 'ok' })]).topScore).toBeNull()
  })
  it('F3: o motivo de um trecho forçado por caminho perde o caminho da regra na tela; os outros motivos não mudam', () => {
    expect(ownerFacingReason('Caminho que sempre exige o dono (src/lib/auth/**)')).toBe('Caminho que sempre exige o dono')
    expect(ownerFacingReason('Caminho que sempre exige o dono (src/a (b).ts) · Muda o acesso')).toBe('Caminho que sempre exige o dono · Muda o acesso')
    expect(ownerFacingReason('Muda o acesso')).toBe('Muda o acesso')
    expect(ownerFacingReason(null)).toBeNull()
  })
  it('F3 (rodada 2): o motivo do modelo também perde caminhos e linhas (com e sem o prefixo da regra)', () => {
    expect(ownerFacingReason('Caminho que sempre exige o dono (src/lib/auth/session.ts) · Muda a validação em src/lib/auth/session.ts, linha 42')).toBe('Caminho que sempre exige o dono · Muda a validação em um arquivo')
    expect(ownerFacingReason('Remove a regra em src/features/environments/commands.ts L140–161 e em deploy.ts (linhas 406 a 431).')).toBe('Remove a regra em um arquivo e em um arquivo.')
    expect(ownerFacingReason('Cria UnclaimedVolumesNotice.tsx, que vincula volumes.')).toBe('Cria um arquivo, que vincula volumes.')
    // Sem caminho nem linha, nada muda (inclusive "e/ou" e nomes como Next.js).
    expect(ownerFacingReason('Muda e/ou remove a rota do Next.js.')).toBe('Muda e/ou remove a rota do Next.js.')
  })
  it('F3/F8 (rodada 3): "arquivo:linha" some por inteiro; rota HTTP fica; o arquivo do trecho sai mesmo sem extensão', () => {
    expect(ownerFacingReason('Muda a validação em src/lib/auth/session.ts:42')).toBe('Muda a validação em um arquivo')
    expect(ownerFacingReason('Muda a validação em ./src/a.ts:42:5 e em b.tsx#L10-L20.')).toBe('Muda a validação em um arquivo e em um arquivo.')
    expect(ownerFacingReason('Retira a validação do token em GET /api/v1/whoami')).toBe('Retira a validação do token em GET /api/v1/whoami')
    expect(ownerFacingReason('Retira a validação do token em GET /api/v1/whoami, mexendo em src/app/api/v1/whoami/route.ts:12')).toBe('Retira a validação do token em GET /api/v1/whoami, mexendo em um arquivo')
    expect(ownerFacingReason('Troca a imagem base no docker/Dockerfile:3', ['docker/Dockerfile'])).toBe('Troca a imagem base no um arquivo')
  })
  it('F9 (rodada 4): outro arquivo SEM extensão com linha sai; a rota HTTP na mesma frase fica; arquivos da rodada saem mesmo sem linha', () => {
    expect(ownerFacingReason('Remove a exclusão prevista em plugin-sdk/template/gitignore:3 e libera GET /api/v1/whoami')).toBe('Remove a exclusão prevista em um arquivo e libera GET /api/v1/whoami')
    expect(ownerFacingReason('Remove a exclusão em plugin-sdk/template/gitignore e libera GET /api/v1/whoami', ['src/a.ts', 'plugin-sdk/template/gitignore'])).toBe('Remove a exclusão em um arquivo e libera GET /api/v1/whoami')
    // O nome solto de um arquivo sem extensão em minúsculas ("template", "gitignore") não some de frases comuns.
    expect(ownerFacingReason('Muda o template do e-mail', ['plugin-sdk/template'])).toBe('Muda o template do e-mail')
  })
  it('F10 (rodada 5): nome minúsculo sem extensão de um arquivo da rodada sai com a linha anexada; a palavra solta fica', () => {
    const files = ['plugin-sdk/template/gitignore', 'plugin-sdk/template']
    expect(ownerFacingReason('Remove a exclusão prevista em gitignore:3', files)).toBe('Remove a exclusão prevista em um arquivo')
    expect(ownerFacingReason('Muda template#L4 e o gitignore do e-mail', files)).toBe('Muda um arquivo e o gitignore do e-mail')
    expect(ownerFacingReason('Muda o template do e-mail', files)).toBe('Muda o template do e-mail')
  })
  it('F4: Revisão humana só marca como aprovado o desvio mantido pelo dono ou reaproveitado', () => {
    const items = humanReviewItems([
      hunk({ id: 'H1', cls: 'deviation', score: 99, answer: { answer: 'keep', text: null, answeredAt: 'x' } }),
      hunk({ id: 'H2', cls: 'deviation', score: 98, answer: null }),
      hunk({ id: 'H3', cls: 'carried', score: 97 }),
    ], 70)
    expect(items.map((entry) => [entry.score, entry.deviation, entry.approved])).toEqual([[99, true, true], [98, true, false], [97, true, true]])
  })
  it('o que ficou sem avaliar vira uma frase sem nome de arquivo', () => {
    expect(unreviewedSentence(0, 0)).toBeNull()
    expect(unreviewedSentence(3, 1)).toBe('3 trecho(s) ficaram sem nota e 1 arquivo(s) não puderam ser lidos; confira no PR.')
    expect(unreviewedSentence(0, 2)).toBe('2 arquivo(s) não puderam ser lidos; confira no PR.')
  })
})
