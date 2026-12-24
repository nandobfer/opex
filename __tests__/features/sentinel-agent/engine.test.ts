import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Motor do Agente Sentinela (OPE-232): divisão do plano, notas, cards e reaproveitamento (triagem) e o diff
 * lido no host com a tabela de desvios. Provedor, JEV e shell do OpenCode são sempre mockados; falha do
 * provedor vira avaliação `failed` sem lançar.
 */

const mocks = vi.hoisted(() => ({
  score: vi.fn(),
  /** Respostas do redator, na ordem (divisão em itens e depois os cards). */
  queue: [] as string[],
  /** Quando definido, a próxima chamada do redator falha. */
  failRedator: false,
  /** Provedor do redator que falha (fallbacks, D12). */
  failProvider: null as string | null,
  publish: vi.fn(async () => undefined),
  audit: vi.fn(async () => undefined),
  shell: vi.fn(),
  triageModel: null as { docs: Record<string, unknown>[] } | null,
  reviewModel: null as { docs: Record<string, unknown>[] } | null,
  /** Pedidos feitos ao redator (OPE-238: o que foi mandado para explicar). */
  requests: [] as { provider: string; prompt: string; instructions: string }[],
  /** `log.warn` do Sentinela (OPE-239: diagnóstico da leitura do JSON, sem o texto da resposta). */
  warn: vi.fn(),
  /** OPE-244: chamadas que terminam sem `done` nem `error` (como o abort por tempo do `streamAi` real). */
  unfinished: null as ((request: { provider: string; instructions: string }) => boolean) | null,
}))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.audit, AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', APROVAR: 'APROVAR' } }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: mocks.publish }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@/lib/logger', () => ({ loggerFor: () => ({ info: vi.fn(), warn: mocks.warn, error: vi.fn() }), logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client', () => ({ getOpencodeClient: vi.fn(async () => ({})), runOpencodeShell: mocks.shell }))
// O diff é lido inteiro (paginado) pelo `runHostCommandFull`; aqui ele delega ao mesmo dublê do shell.
vi.mock('@/features/sentinel-agent/server/host-shell', () => ({
  runHostCommandFull: vi.fn(async (client: unknown, cwd: string, command: string) => {
    const result = (await mocks.shell(client, cwd, command)) as { exitCode: number | null; output: string }
    return { ...result, status: 'exited', size: result.output.length, truncated: false }
  }),
}))
vi.mock('@/features/sentinel-agent/server/scorer', () => ({ scoreEntries: mocks.score }))
// O redator fala pelo `streamAi`: a fila acima devolve, na ordem, a divisão em itens e os cards.
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/stream', () => ({
  streamAi: async function* streamAi(request: { provider: string; prompt: string; instructions: string }) {
    mocks.requests.push(request)
    if (mocks.failRedator || mocks.failProvider === request.provider) {
      yield { type: 'error', message: 'provedor fora do ar' }
      return
    }
    if (mocks.unfinished?.(request)) return
    yield { type: 'delta', text: mocks.queue.shift() ?? '' }
    yield { type: 'done', usage: { costUsd: 0.01 } }
  },
}))
vi.mock('@/features/sentinel-agent/server/models', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  const triage = memoryModel()
  const review = memoryModel()
  mocks.triageModel = triage
  mocks.reviewModel = review
  return { SentinelTriage: triage, SentinelReview: review, SentinelCalibration: memoryModel(), sentinelDb: vi.fn(async () => undefined) }
})

import { DEFAULT_EXECUTION_SETTINGS, DEFAULT_SENTINEL_POLICY } from '@/features/sentinel-agent/schemas'
import { runPolicy } from '@/features/sentinel-agent/policy'
import { evaluatePlan, hasSavedTriage, runPlanTriage } from '@/features/sentinel-agent/server/triage'
import { evaluateHunks, hasSavedDeviationReview, runDeviationReview } from '@/features/sentinel-agent/server/deviations'
import { failOrphanEvaluations } from '@/features/sentinel-agent/server/decisions'

// OPE-248: o motor recebe só a configuração da execução (modelos, prazo e instruções) e a política com o limiar dela.
const settings = {
  ...DEFAULT_EXECUTION_SETTINGS,
  writer: { provider: 'anthropic' as const, model: 'claude-haiku', variant: null, fallbacks: [] as { model: string; variant: string | null }[] },
  scorer: { provider: 'jev' as const, model: 'jev-latest', variant: null, fallbacks: [] as { model: string; variant: string | null }[] },
}
const policy = runPolicy(DEFAULT_SENTINEL_POLICY, 'triage')
const workbench = { id: 'w1', centralId: 'c1', taskId: 't1', taskCode: 'OPX-1', taskTitle: 'Exportar CSV' }
const PLAN = '# Plano\n\n- A rota `src/app/api/x/route.ts` exige o escopo `api:v1:x`.\n- Criar o botão na tela.\n'
const triageDocs = () => mocks.triageModel!.docs
const reviewDocs = () => mocks.reviewModel!.docs
const split = (items: unknown[]) => JSON.stringify({ items })
const scoreOf = (score: number, extra: Record<string, unknown> = {}) => ({ score, categories: [] as string[], topics: [] as string[], inPlan: extra.inPlan ?? null, reason: extra.reason ?? null })
const cards = (items: unknown[]) => JSON.stringify({ cards: items })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.queue.length = 0
  mocks.failRedator = false
  mocks.failProvider = null
  mocks.unfinished = null
  mocks.requests.length = 0
  triageDocs().length = 0
  reviewDocs().length = 0
})

describe('triagem do plano', () => {
  const input = { settings, policy, taskTitle: 'Exportar CSV', planText: PLAN, previous: [], cards: true, subject: 't1' }

  it('divide, dá a nota e só o item no limiar vira card (recomendada pré-selecionada conta, D8)', async () => {
    mocks.queue.push(split([{ excerpt: 'A rota `src/app/api/x/route.ts` exige o escopo `api:v1:x`.', summary: 'Escopo da rota' }, { excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.queue.push(cards([{ id: 'I1', question: 'Qual escopo?', kind: 'single', options: [{ label: 'api:v1:x' }, { label: 'api:v1:*' }], recommended: [0] }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(85, { reason: 'Muda o contrato público' })], ['I2', scoreOf(20)]]))
    const items = await evaluatePlan(input, { costUsd: 0 })
    expect(items.map((item) => [item.id, item.score, item.decision?.status ?? null])).toEqual([['I1', 85, 'answered'], ['I2', 20, null]])
    expect(items[0]!.decision).toMatchObject({ question: 'Qual escopo?', recommendedIds: ['o1'], answer: { optionIds: ['o1'], source: 'recommended' } })
    expect(items[0]).toMatchObject({ heading: 'Plano', paths: ['src/app/api/x/route.ts'], reason: 'Muda o contrato público' })
  })

  it('tema ou caminho obrigatório vira decisão mesmo com nota baixa (D9)', async () => {
    mocks.queue.push(split([{ excerpt: 'A rota `src/app/api/x/route.ts` exige o escopo `api:v1:x`.', summary: 'Escopo' }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(5)]]))
    const items = await evaluatePlan({ ...input, cards: false, policy: { ...policy, alwaysOwner: { topics: [], paths: ['src/app/api/**'] } } }, { costUsd: 0 })
    expect(items[0]).toMatchObject({ forcedBy: 'path', score: 5, reason: 'Caminho que sempre exige o dono (src/app/api/**)' })
  })

  it('redator sem cards: entra o card de resposta livre de reserva', async () => {
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(90)]]))
    const failing = { ...mocks, failCards: true }
    void failing
    // A segunda chamada do redator (os cards) responde algo que não é JSON.
    mocks.queue.push('não é json')
    const items = await evaluatePlan(input, { costUsd: 0 })
    expect(items[0]!.decision).toMatchObject({ kind: 'free', status: 'pending', answer: null })
  })

  it('OPE-244 (D1): redator dos cards termina sem concluir (tempo esgotado) → o fallback redige os cards com opções', async () => {
    const isCards = (request: { instructions: string }) => request.instructions.includes('CARD DE DECISÃO')
    mocks.unfinished = (request) => request.provider === 'anthropic' && isCards(request)
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.queue.push(cards([{ id: 'I1', question: 'Qual botão?', kind: 'single', options: [{ label: 'A' }, { label: 'B' }], recommended: [0] }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(90)]]))
    const withFallback = { ...settings, writer: { ...settings.writer, fallbacks: [{ model: 'openai/gpt-5', variant: null }] } }
    const usage: { costUsd: number; switches?: unknown[] } = { costUsd: 0 }
    const items = await evaluatePlan({ ...input, settings: withFallback }, usage)
    expect(items[0]!.decision).toMatchObject({ question: 'Qual botão?', kind: 'single', options: [{ id: 'o1', label: 'A' }, { id: 'o2', label: 'B' }], recommendedIds: ['o1'] })
    expect(mocks.requests.filter(isCards).map((request) => request.provider)).toEqual(['anthropic', 'openai'])
    expect(usage.switches).toEqual([expect.objectContaining({ part: 'writer', from: 'anthropic/claude-haiku', to: 'openai/gpt-5', reason: 'o provedor encerrou a resposta sem concluir' })])
  })

  it('OPE-244: corrente esgotada nos cards (todos sem concluir) → card de resposta livre de reserva, como antes', async () => {
    mocks.unfinished = (request) => request.instructions.includes('CARD DE DECISÃO')
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(90)]]))
    const withFallback = { ...settings, writer: { ...settings.writer, fallbacks: [{ model: 'openai/gpt-5', variant: null }] } }
    const items = await evaluatePlan({ ...input, settings: withFallback }, { costUsd: 0 })
    expect(items[0]!.decision).toMatchObject({ kind: 'free', options: [], status: 'pending' })
  })

  it('item com trecho que não existe no plano é descartado', async () => {
    mocks.queue.push(split([{ excerpt: 'Frase inventada pelo redator.', summary: 'x' }, { excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(10)]]))
    const items = await evaluatePlan({ ...input, cards: false }, { costUsd: 0 })
    expect(items).toHaveLength(1)
  })

  it('D12: o redator principal falha no provedor e o fallback divide o plano; a troca fica gravada e volta no resultado', async () => {
    mocks.failProvider = 'anthropic'
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(10)]]))
    const withFallback = { ...settings, writer: { ...settings.writer, fallbacks: [{ model: 'openai/gpt-5', variant: null }] } }
    const result = await runPlanTriage({ workbench, settings: withFallback, policy, planVersion: 1, planText: PLAN, autoImplement: false })
    expect(result.kind).toBe('review')
    expect(result.switches).toEqual([expect.objectContaining({ part: 'writer', from: 'anthropic/claude-haiku', to: 'openai/gpt-5', reason: 'provedor fora do ar' })])
    expect(triageDocs()[0]!.modelSwitches).toEqual(result.switches)
  })

  it.each([
    ['no-json', 'resposta sem JSON', 'Não consegui dividir o plano. RESPOSTA-SECRETA'],
    ['invalid-json', 'JSON inválido', '{"items":[{"excerpt":"RESPOSTA-SECRETA","summary":"x"'],
    ['schema', 'JSON fora do formato esperado', '{"itens":[{"excerpt":"RESPOSTA-SECRETA"}]}'],
  ])('OPE-239: sem a lista de itens (%s), a triagem falha com o motivo e o log leva só o diagnóstico', async (reason, label, answer) => {
    mocks.queue.push(answer)
    const result = await runPlanTriage({ workbench, settings, policy, planVersion: 1, planText: PLAN, autoImplement: false })
    expect(result.kind === 'failed' && result.message).toContain(`O redator do Agente Sentinela respondeu sem a lista de itens do plano (${label})`)
    const warned = mocks.warn.mock.calls.find(([, message]) => message === '[sentinela] resposta do redator sem a lista de itens do plano')
    expect(warned?.[0]).toMatchObject({ subject: 't1', reason, length: answer.length })
    expect(warned?.[0]).toHaveProperty('candidates')
    expect(warned?.[0]).toHaveProperty('invalid')
    expect(warned?.[0]).toHaveProperty('issues')
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('RESPOSTA-SECRETA')
  })

  it('OPE-239: cards fora do formato registram o diagnóstico (sem o texto) e usam o card livre', async () => {
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.queue.push('Sem cards hoje. RESPOSTA-SECRETA')
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(90)]]))
    const items = await evaluatePlan(input, { costUsd: 0 })
    expect(items[0]!.decision).toMatchObject({ kind: 'free' })
    const warned = mocks.warn.mock.calls.find(([, message]) => String(message).includes('sem os cards'))
    expect(warned?.[0]).toMatchObject({ subject: 't1', reason: 'no-json', candidates: 0, invalid: 0, issues: [] })
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('RESPOSTA-SECRETA')
  })

  it('OPE-239: a resposta real com crases dentro das strings segue a triagem', async () => {
    mocks.queue.push(`\u00a72\u00a7 ${split([{ excerpt: 'Criar o botão na tela.', summary: 'Bloco ```diff e `{`' }])}`)
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(10)]]))
    const items = await evaluatePlan({ ...input, cards: false }, { costUsd: 0 })
    expect(items.map((item) => [item.id, item.summary])).toEqual([['I1', 'Bloco ```diff e `{`']])
    expect(mocks.warn).not.toHaveBeenCalled()
  })

  it('falha do provedor vira triagem "failed", sem auditoria e sem lançar', async () => {
    mocks.failRedator = true
    const result = await runPlanTriage({ workbench, settings, policy, planVersion: 1, planText: PLAN, autoImplement: false })
    expect(result).toMatchObject({ kind: 'failed' })
    expect(result.kind === 'failed' && result.message).toContain('provedor fora do ar')
    expect(triageDocs()[0]).toMatchObject({ state: 'failed', outcome: 'failed' })
    expect(mocks.audit).not.toHaveBeenCalled()
  })

  it('sem decisões e aprovação automática: implementa sozinho; com decisão: para na revisão', async () => {
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(10)]]))
    expect(await runPlanTriage({ workbench, settings, policy, planVersion: 1, planText: PLAN, autoImplement: true })).toMatchObject({ kind: 'implement' })
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.queue.push(cards([{ id: 'I1', question: 'Qual botão?', kind: 'single', options: [{ label: 'A' }, { label: 'B' }] }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(95)]]))
    expect(await runPlanTriage({ workbench, settings, policy, planVersion: 2, planText: PLAN, autoImplement: true })).toMatchObject({ kind: 'review' })
  })

  it('OPE-235: com `onText`, cada chamada do redator vira um bloco ao vivo (divisão e cards) e o custo volta no resultado', async () => {
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.queue.push(cards([{ id: 'I1', question: 'Qual botão?', kind: 'single', options: [{ label: 'A' }, { label: 'B' }], recommended: [0] }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(90)]]))
    const chunks: string[] = []
    const result = await runPlanTriage({ workbench, settings, policy, planVersion: 1, planText: PLAN, autoImplement: false, onText: (text) => chunks.push(text) })
    const output = chunks.join('')
    expect(output).toContain('**Dividindo o plano em itens** · `anthropic/claude-haiku`')
    expect(output).toContain('**Redigindo os cards de decisão**')
    expect(output).toContain('"summary":"Botão"')
    expect(output.indexOf('Dividindo')).toBeLessThan(output.indexOf('Redigindo'))
    // A cadeia do redator leva o mesmo destino até quem dá a nota.
    expect((mocks.score.mock.calls[0]![0] as { onText?: unknown }[])[0]!.onText).toBeTypeOf('function')
    expect(result.costUsd).toBeCloseTo(0.02)
  })

  it('OPE-235: falha do redator fecha o bloco e o custo segue no resultado da falha', async () => {
    mocks.failRedator = true
    const chunks: string[] = []
    const result = await runPlanTriage({ workbench, settings, policy, planVersion: 1, planText: PLAN, autoImplement: false, onText: (text) => chunks.push(text) })
    expect(result.kind).toBe('failed')
    expect(result.costUsd).toBe(0)
    expect(chunks.at(-1)).toBe('\n````\n')
  })

  it('a versão nova reaproveita a resposta do mesmo trecho', async () => {
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.queue.push(cards([{ id: 'I1', question: 'Qual botão?', kind: 'single', options: [{ label: 'A' }, { label: 'B' }], recommended: [0] }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(90)]]))
    await runPlanTriage({ workbench, settings, policy, planVersion: 1, planText: PLAN, autoImplement: false })
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    const second = await runPlanTriage({ workbench, settings, policy, planVersion: 2, planText: PLAN, autoImplement: false })
    expect(second).toMatchObject({ kind: 'review', counts: { total: 0 } })
    expect(triageDocs()[1]).toMatchObject({ items: [{ decision: { status: 'reused', reusedFrom: { planVersion: 1 } } }] })
  })
})

describe('conferência de desvios', () => {
  const hunk = { file: 'src/app/api/x/route.ts', oldStart: 1, oldLines: 1, newStart: 1, newLines: 4, text: '+x', hash: 'h1' }
  const diffOutput = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,2 @@\n ctx\n+nova linha\n'
  const shellWith = (head: string, diff = diffOutput) => mocks.shell.mockImplementation(async (_client: unknown, _cwd: string, command: string) => ({ exitCode: 0, output: String(command).includes('rev-parse') ? `${head}\n` : diff }))

  it('cenário da OPE-234: diff grande (> 20.000 caracteres) com o último arquivo cortado é avaliado, sem falhar', async () => {
    const files = Array.from({ length: 12 }, (_, index) => `diff --git a/src/f${index}.ts b/src/f${index}.ts\n--- a/src/f${index}.ts\n+++ b/src/f${index}.ts\n@@ -1,1 +1,61 @@\n ctx\n${Array.from({ length: 60 }, (__, line) => `+linha ${line} ${'x'.repeat(40)}`).join('\n')}\n`).join('')
    const cut = files.slice(0, files.lastIndexOf('+linha 30'))
    expect(cut.length).toBeGreaterThan(20_000)
    shellWith('abc', cut)
    mocks.score.mockImplementation(async (_chain: unknown, entries: { id: string }[]) => new Map(entries.map((entry) => [entry.id, scoreOf(10)])))
    const result = await runDeviationReview({ workbench, settings, policy, worktree: '/w', baseRef: 'origin/main', sinceSha: null, planVersion: 1, planText: PLAN })
    expect(result.kind).toBe('proceed')
    expect(reviewDocs()[0]).toMatchObject({ state: 'done', unreadableFiles: ['src/f11.ts'] })
    expect(result.kind !== 'failed' && result.message).toContain('1 arquivo(s) do diff não lido(s)')
  })

  it('nota alta e não previsto no plano é desvio; previsto (> 0,7) só sinaliza', async () => {
    mocks.score.mockResolvedValue(new Map([['H1', scoreOf(90, { inPlan: 0.1 })], ['H2', scoreOf(90, { inPlan: 0.9 })]]))
    const hunks = await evaluateHunks({ settings, policy, taskTitle: 'x', planText: PLAN, hunks: [hunk, { ...hunk, file: 'src/b.ts', hash: 'h2' }], approved: new Set(), subject: 't1' }, { costUsd: 0 })
    expect(hunks.map((entry) => entry.cls)).toEqual(['deviation', 'flag'])
  })

  it('modo Pausar para; modo Só sinalizar segue com a mensagem', async () => {
    shellWith('abc123')
    mocks.score.mockResolvedValue(new Map([['H1', scoreOf(95, { inPlan: 0.1 })]]))
    const blocked = await runDeviationReview({ workbench, settings, policy, worktree: '/w', baseRef: 'origin/main', sinceSha: null, planVersion: 1, planText: PLAN })
    expect(blocked).toMatchObject({ kind: 'blocked', headSha: 'abc123', counts: { deviations: 1 } })
    expect(reviewDocs()[0]).toMatchObject({ scope: 'full', headSha: 'abc123', outcome: 'blocked' })
    const flagged = await runDeviationReview({ workbench, settings, policy: { ...policy, deviationMode: 'flag' }, worktree: '/w', baseRef: 'origin/main', sinceSha: null, planVersion: 1, planText: PLAN })
    expect(flagged).toMatchObject({ kind: 'proceed', counts: { deviations: 1 } })
    expect(flagged.kind === 'proceed' && flagged.message).toContain('Só sinalizar')
  })

  it('OPE-235: com `onText`, a conferência mostra o diff lido e repassa o destino a quem dá a nota', async () => {
    shellWith('abc123')
    mocks.score.mockResolvedValue(new Map([['H1', scoreOf(10)]]))
    const chunks: string[] = []
    const result = await runDeviationReview({ workbench, settings, policy, worktree: '/w', baseRef: 'origin/main', sinceSha: null, planVersion: 1, planText: PLAN, onText: (text) => chunks.push(text) })
    expect(chunks.join('')).toContain('Diff lido: 1 trecho em 1 arquivo.')
    expect((mocks.score.mock.calls[0]![0] as { onText?: unknown }[])[0]!.onText).toBeTypeOf('function')
    expect(result.costUsd).toBe(0)
  })

  it('correção do Adversário avalia só desde o head já avaliado', async () => {
    shellWith('def456', '')
    mocks.score.mockResolvedValue(new Map())
    const result = await runDeviationReview({ workbench, settings, policy, worktree: '/w', baseRef: 'origin/main', sinceSha: 'abc123', planVersion: 1, planText: PLAN })
    expect(result).toMatchObject({ kind: 'proceed', counts: { hunks: 0 } })
    expect(mocks.shell.mock.calls.some(([, , command]) => String(command).includes("'abc123..HEAD'"))).toBe(true)
    expect(reviewDocs()[0]).toMatchObject({ scope: 'fix', baseRef: 'abc123' })
  })

  it('trecho já aprovado ("Manter") em conferência anterior não volta a parar', async () => {
    shellWith('ff99')
    mocks.score.mockResolvedValue(new Map([['H1', scoreOf(100, { inPlan: 0 })]]))
    await runDeviationReview({ workbench, settings, policy, worktree: '/w', baseRef: 'origin/main', sinceSha: null, planVersion: 1, planText: PLAN })
    const first = reviewDocs()[0]!
    ;(first.hunks as Record<string, unknown>[])[0]!.answer = { answer: 'keep', text: null, answeredAt: 'x' }
    const again = await runDeviationReview({ workbench, settings, policy, worktree: '/w', baseRef: 'origin/main', sinceSha: null, planVersion: 1, planText: PLAN })
    expect(again).toMatchObject({ kind: 'proceed', counts: { deviations: 0 } })
    expect((reviewDocs()[1]!.hunks as Record<string, unknown>[])[0]).toMatchObject({ cls: 'carried' })
  })

  it('falha do shell vira avaliação "failed", sem lançar', async () => {
    mocks.shell.mockRejectedValue(new Error('shell fora do ar'))
    const result = await runDeviationReview({ workbench, settings, policy, worktree: '/w', baseRef: 'origin/main', sinceSha: null, planVersion: 1, planText: PLAN })
    expect(result).toMatchObject({ kind: 'failed' })
    expect(reviewDocs()[0]).toMatchObject({ state: 'failed' })
  })
})

describe('revisão adversária da OPE-232 (rodada 1)', () => {
  const runReview = () => runDeviationReview({ workbench, settings, policy, worktree: '/w', baseRef: 'origin/main', sinceSha: null, planVersion: 1, planText: PLAN })

  it('F3: git diff com erro é falha da conferência, não "sem desvios"', async () => {
    mocks.shell.mockImplementation(async (_client: unknown, _cwd: string, command: string) => (String(command).includes('rev-parse') ? { exitCode: 0, output: 'abc\n' } : { exitCode: 128, output: "fatal: bad revision 'origin/main...HEAD'" }))
    const result = await runReview()
    expect(result).toMatchObject({ kind: 'failed' })
    expect(result.message).toContain('git diff falhou')
    expect(reviewDocs()[0]).toMatchObject({ state: 'failed', outcome: 'failed' })
    expect(mocks.score).not.toHaveBeenCalled()
  })

  it('F3: worktree ausente (rev-parse falha) é falha da conferência', async () => {
    mocks.shell.mockResolvedValue({ exitCode: 1, output: 'cd: no such file or directory' })
    expect(await runReview()).toMatchObject({ kind: 'failed' })
  })

  it('F3: saída que não é diff é falha; diff vazio de verdade segue sem desvios', async () => {
    mocks.shell.mockImplementation(async (_client: unknown, _cwd: string, command: string) => ({ exitCode: 0, output: String(command).includes('rev-parse') ? 'abc\n' : 'warning: algo inesperado\n' }))
    expect(await runReview()).toMatchObject({ kind: 'failed' })
    mocks.shell.mockImplementation(async (_client: unknown, _cwd: string, command: string) => ({ exitCode: 0, output: String(command).includes('rev-parse') ? 'abc\n' : '' }))
    mocks.score.mockResolvedValue(new Map())
    expect(await runReview()).toMatchObject({ kind: 'proceed', counts: { hunks: 0 } })
  })

  it('F4: trecho do diff sem nota fica contado e avisado (não some como "sem desvios")', async () => {
    mocks.shell.mockImplementation(async (_client: unknown, _cwd: string, command: string) => ({ exitCode: 0, output: String(command).includes('rev-parse') ? 'abc\n' : 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,2 @@\n ctx\n+nova linha\n' }))
    mocks.score.mockResolvedValue(new Map([['H1', { score: null, categories: [], topics: [], inPlan: null, reason: null }]]))
    const result = await runReview()
    expect(result).toMatchObject({ kind: 'proceed', note: expect.stringContaining('1 trecho(s) do diff sem nota') })
    expect(result.message).toContain('Não avaliados')
  })

  it('F4: itens descartados, além do limite e sem nota ficam contados na triagem', async () => {
    const excerpts = Array.from({ length: 41 }, (_, index) => `Linha ${index} do plano.`)
    const plan = `# Plano\n\n${excerpts.join('\n')}\n`
    mocks.queue.push(split([...excerpts.map((excerpt) => ({ excerpt, summary: 'x' })), { excerpt: 'Frase inventada.', summary: 'y' }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(10)]]))
    const result = await runPlanTriage({ workbench, settings, policy, planVersion: 1, planText: plan, autoImplement: false })
    expect(result).toMatchObject({ kind: 'review', note: expect.stringContaining('39 item(ns) sem nota') })
    expect(triageDocs()[0]).toMatchObject({ coverage: { proposed: 42, discarded: 1, cut: 1, pathItems: 0 } })
    expect(result.kind !== 'failed' && result.note).toContain('1 item(ns) do redator descartado(s)')
    expect(result.kind !== 'failed' && result.note).toContain('1 item(ns) além do limite')
  })

  it('F4: caminho obrigatório citado no plano e fora dos itens do redator vira decisão mesmo assim', async () => {
    const plan = '# Plano\n\n- Criar o botão na tela.\n- Ajustar `src/lib/auth/session.ts` para o novo papel.\n'
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.queue.push(cards([]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(10)], ['I2', scoreOf(10)]]))
    const items = await evaluatePlan({ ...{ settings, taskTitle: 'x', previous: [], cards: true, subject: 't1' }, policy: { ...policy, alwaysOwner: { topics: [], paths: ['src/lib/auth/**'] } }, planText: plan }, { costUsd: 0 })
    expect(items).toHaveLength(2)
    expect(items[1]).toMatchObject({ forcedBy: 'path', paths: ['src/lib/auth/session.ts'], summary: 'Trecho do plano que cita src/lib/auth/session.ts' })
    expect(items[1]!.decision).not.toBeNull()
  })
})

describe('OPE-238: o redator explica os desvios', () => {
  const twoFiles = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,2 @@\n ctx\n+API_KEY=sk-abcdefghijklmnopqrstu\n' + 'diff --git a/src/b.ts b/src/b.ts\n--- a/src/b.ts\n+++ b/src/b.ts\n@@ -1,1 +1,2 @@\n ctx\n+outra linha\n'
  const shell = () => mocks.shell.mockImplementation(async (_client: unknown, _cwd: string, command: string) => ({ exitCode: 0, output: String(command).includes('rev-parse') ? 'abc\n' : twoFiles }))
  const explained = (items: unknown[]) => JSON.stringify({ items })
  const review = (extra: Partial<Parameters<typeof runDeviationReview>[0]> = {}) => runDeviationReview({ workbench, settings, policy, worktree: '/w', baseRef: 'origin/main', sinceSha: null, planVersion: 1, planText: PLAN, ...extra })
  const writerRequests = () => mocks.requests.filter((request) => request.instructions.includes('DESVIO'))

  beforeEach(() => {
    shell()
    // H1 é desvio; H2 é previsto no plano (flag) e não passa pelo redator (R1).
    mocks.score.mockResolvedValue(new Map([['H1', scoreOf(90, { inPlan: 0.1 })], ['H2', scoreOf(90, { inPlan: 0.9 })]]))
  })

  it('caminho feliz: o desvio ganha a explicação gravada, só os desvios vão ao redator e o custo é somado', async () => {
    mocks.queue.push(explained([{ id: 'H1', planned: 'O plano não falava disso.', changed: 'Passou a ler a chave.', effect: 'A rota exige configuração nova.' }]))
    const chunks: string[] = []
    const result = await review({ onText: (text) => chunks.push(text) })
    expect(result).toMatchObject({ kind: 'blocked', note: null })
    const hunks = reviewDocs()[0]!.hunks as Record<string, unknown>[]
    expect(hunks[0]!.explanation).toEqual({ planned: 'O plano não falava disso.', changed: 'Passou a ler a chave.', effect: 'A rota exige configuração nova.' })
    expect(hunks[1]!.explanation).toBeUndefined()
    const [request] = writerRequests()
    expect(writerRequests()).toHaveLength(1)
    expect(request!.prompt).toContain('## H1 · src/a.ts')
    expect(request!.prompt).not.toContain('## H2')
    // O plano aprovado vai no pedido e o diff já sai sem o valor do segredo (critério 7).
    expect(request!.prompt).toContain('# Plano aprovado')
    expect(request!.prompt).not.toContain('sk-abcdefghijklmnopqrstu')
    expect(chunks.join('')).toContain('**Explicando os desvios — lote 1 de 1** · `anthropic/claude-haiku`')
    expect(result.costUsd).toBeCloseTo(0.01)
  })

  it('o redator falha: a conferência conclui, o desvio fica sem explicação e o aviso vai na mensagem', async () => {
    mocks.failRedator = true
    const result = await review()
    expect(result.kind).toBe('blocked')
    expect(reviewDocs()[0]).toMatchObject({ state: 'done', outcome: 'blocked' })
    expect((reviewDocs()[0]!.hunks as Record<string, unknown>[])[0]!.explanation).toBeNull()
    expect(result.kind !== 'failed' && result.note).toBe('O redator não explicou 1 desvio(s); esses cards mostram só o motivo da nota.')
    expect(result.message).toContain('O redator não explicou 1 desvio(s)')
    // OPE-249: a Saída da IA só tem o card curto; o aviso aponta para a aba Sentinela.
    expect(result.message).toContain('Decida na aba Sentinela.')
    expect(result.message).not.toContain('cards abaixo')
  })

  it('resposta fora do formato também conta como desvio sem explicação', async () => {
    mocks.queue.push('não é json RESPOSTA-SECRETA')
    const result = await review()
    expect(result.kind !== 'failed' && result.note).toContain('O redator não explicou 1 desvio(s)')
    // OPE-239: o log leva só o diagnóstico da leitura, nunca o texto da resposta.
    const warned = mocks.warn.mock.calls.find(([, message]) => String(message).includes('sem as explicações'))
    expect(warned?.[0]).toMatchObject({ subject: 't1', reason: 'no-json', candidates: 0, invalid: 0, issues: [] })
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('RESPOSTA-SECRETA')
  })

  it('D12: o principal do redator falha e o fallback explica; a troca fica gravada', async () => {
    mocks.failProvider = 'anthropic'
    mocks.queue.push(explained([{ id: 'H1', planned: 'a', changed: 'b', effect: 'c' }]))
    const withFallback = { ...settings, writer: { ...settings.writer, fallbacks: [{ model: 'openai/gpt-5', variant: null }] } }
    const result = await review({ settings: withFallback })
    expect(result.switches).toEqual([expect.objectContaining({ part: 'writer', from: 'anthropic/claude-haiku', to: 'openai/gpt-5' })])
    expect((reviewDocs()[0]!.hunks as Record<string, unknown>[])[0]!.explanation).toEqual({ planned: 'a', changed: 'b', effect: 'c' })
  })

  it('modo Só sinalizar e correção do Adversário também explicam', async () => {
    mocks.queue.push(explained([{ id: 'H1', planned: 'a', changed: 'b', effect: 'c' }]))
    await review({ policy: { ...policy, deviationMode: 'flag' } })
    mocks.queue.push(explained([{ id: 'H1', planned: 'a', changed: 'b', effect: 'c' }]))
    await review({ sinceSha: 'abc' })
    expect(reviewDocs().map((doc) => [doc.scope, doc.mode, (doc.hunks as Record<string, unknown>[])[0]!.explanation])).toEqual([
      ['full', 'flag', { planned: 'a', changed: 'b', effect: 'c' }],
      ['fix', 'pause', { planned: 'a', changed: 'b', effect: 'c' }],
    ])
  })

  it('sem desvio, o redator não é chamado; a calibração (evaluateHunks) também não chama', async () => {
    mocks.score.mockResolvedValue(new Map([['H1', scoreOf(10)], ['H2', scoreOf(90, { inPlan: 0.9 })]]))
    expect(await review()).toMatchObject({ kind: 'proceed', note: null })
    mocks.score.mockResolvedValue(new Map([['H1', scoreOf(90, { inPlan: 0.1 })]]))
    await evaluateHunks({ settings, policy, taskTitle: 'x', planText: PLAN, hunks: [{ file: 'src/a.ts', oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, text: '+x', hash: 'h' }], approved: new Set(), subject: 't1' }, { costUsd: 0 })
    expect(mocks.requests).toHaveLength(0)
  })

  it('mesa cancelada durante a explicação: a conferência falha como antes', async () => {
    const controller = new AbortController()
    mocks.score.mockImplementation(async () => {
      controller.abort()
      return new Map([['H1', scoreOf(90, { inPlan: 0.1 })]])
    })
    const result = await review({ signal: controller.signal })
    expect(result.kind).toBe('failed')
    expect(reviewDocs()[0]).toMatchObject({ state: 'failed' })
  })
})

describe('OPE-248: execuções separadas e conferência contra o que foi decidido', () => {
  const diffOutput = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,2 @@\n ctx\n+nova linha\n'
  const shellWith = (head: string) => mocks.shell.mockImplementation(async (_client: unknown, _cwd: string, command: string) => ({ exitCode: 0, output: String(command).includes('rev-parse') ? `${head}\n` : diffOutput }))
  const runReview = (extra: Partial<Parameters<typeof runDeviationReview>[0]> = {}) => runDeviationReview({ workbench, settings, policy, worktree: '/w', baseRef: 'origin/main', sinceSha: null, planVersion: 1, planText: PLAN, ...extra })
  const scored = (score: number, inPlan: number, categories: string[] = []) => new Map([['H1', { score, categories, topics: [], inPlan, reason: null }]])
  const answered = { id: 'd-I1', question: 'Qual escopo?', context: null, kind: 'single', options: [{ id: 'o1', label: 'api:v1:x', description: null }, { id: 'o2', label: 'api:v1:*', description: null }], recommendedIds: ['o1'], answer: { optionIds: ['o2'], otherText: null, freeText: null, source: 'owner', answeredAt: null }, status: 'answered', reusedFrom: null }

  it('cada execução consome pela própria origem e feature do JEV (D4) e grava o redator e o limiar dela', async () => {
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(10)]]))
    await runPlanTriage({ workbench, settings, policy, planVersion: 1, planText: PLAN, autoImplement: false })
    const triageChain = mocks.score.mock.calls[0]![0] as { origin: string; decisionFeature: string }[]
    expect(triageChain[0]).toMatchObject({ origin: 'sentinel-agent-triage', decisionFeature: 'sentinel-agent-triage-score' })
    expect(mocks.requests[0]).toMatchObject({ consumption: { origin: 'sentinel-agent-triage' } })
    expect(triageDocs()[0]).toMatchObject({ writer: 'anthropic/claude-haiku', scorer: 'jev/jev-latest', threshold: 70 })

    shellWith('abc')
    mocks.score.mockResolvedValue(scored(10, 0.9))
    await runReview({ policy: { ...policy, threshold: 85 } })
    const reviewChain = mocks.score.mock.calls[1]![0] as { origin: string; decisionFeature: string }[]
    expect(reviewChain[0]).toMatchObject({ origin: 'sentinel-agent-review', decisionFeature: 'sentinel-agent-review-score' })
    expect(reviewDocs()[0]).toMatchObject({ writer: 'anthropic/claude-haiku', threshold: 85 })
  })

  it('regra 1: a nota da conferência recebe as decisões do dono na triagem da versão aprovada (estado do JEV e contexto)', async () => {
    triageDocs().push({ _id: 'tr1', workbenchId: 'w1', planVersion: 1, state: 'done', createdAt: new Date(), items: [{ id: 'I1', excerpt: 'A rota exige o escopo.', summary: 'Escopo', decision: answered, decidedIn: null }] })
    shellWith('abc')
    mocks.score.mockResolvedValue(scored(10, 0.9))
    await runReview()
    const [, entries, options] = mocks.score.mock.calls[0]! as [unknown, { state: { decisoesDoDono: string } }[], { context: string; deviation: boolean }]
    const reference = '- Qual escopo? → api:v1:* (trecho: "A rota exige o escopo.")'
    expect(entries[0]!.state.decisoesDoDono).toBe(reference)
    expect(options).toMatchObject({ deviation: true })
    expect(options.context).toContain(`# Decisões do dono\n${reference}`)
  })

  it('sem triagem da versão (execução desligada ou mesa antiga), a referência é só o plano', async () => {
    triageDocs().push({ _id: 'tr0', workbenchId: 'w1', planVersion: 2, state: 'done', createdAt: new Date(), items: [{ id: 'I1', excerpt: 'x', summary: 'x', decision: answered, decidedIn: null }] })
    shellWith('abc')
    mocks.score.mockResolvedValue(scored(10, 0.9))
    await runReview()
    const [, entries] = mocks.score.mock.calls[0]! as [unknown, { state: { decisoesDoDono: string } }[]]
    expect(entries[0]!.state.decisoesDoDono).toBe('(nenhuma)')
  })

  it('critério 4 (D5): nota alta com cobertura incerta e sem categoria sensível não para a mesa', async () => {
    shellWith('abc')
    mocks.score.mockResolvedValue(scored(100, 0.5))
    const result = await runReview()
    expect(result).toMatchObject({ kind: 'proceed', counts: { deviations: 0, flagged: 1 } })
    expect(mocks.requests).toHaveLength(0)
  })

  it('critério 5: regra de negócio (ou o que não decorre do decidido) continua parando, com a explicação recebendo as decisões', async () => {
    triageDocs().push({ _id: 'tr1', workbenchId: 'w1', planVersion: 1, state: 'done', createdAt: new Date(), items: [{ id: 'I1', excerpt: 'A rota exige o escopo.', summary: 'Escopo', decision: answered, decidedIn: null }] })
    shellWith('abc')
    mocks.score.mockResolvedValue(scored(100, 0.5, ['businessRule']))
    mocks.queue.push(JSON.stringify({ items: [{ id: 'H1', planned: 'Decorre da decisão: Qual escopo? → api:v1:*', changed: 'Mudou a regra', effect: 'Outro efeito' }] }))
    const result = await runReview()
    expect(result).toMatchObject({ kind: 'blocked', counts: { deviations: 1 } })
    expect(mocks.requests[0]!.prompt).toContain('# Decisões do dono\n- Qual escopo? → api:v1:*')
    expect((reviewDocs()[0]!.hunks as { explanation: { planned: string } }[])[0]!.explanation.planned).toBe('Decorre da decisão: Qual escopo? → api:v1:*')
    shellWith('abc')
    mocks.score.mockResolvedValue(scored(100, 0.1))
    expect(await runReview()).toMatchObject({ kind: 'blocked' })
  })
})

describe('OPE-281: avaliação que terminou antes de o Opex reiniciar', () => {
  const since = () => new Date(Date.now() - 60_000)
  const triage = (extra: Partial<Parameters<typeof runPlanTriage>[0]> = {}) => runPlanTriage({ workbench, settings, policy, planVersion: 1, planText: PLAN, autoImplement: false, ...extra })

  it('triagem: aplica o resultado gravado; de outra versão do plano, avalia de novo', async () => {
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    mocks.score.mockResolvedValue(new Map([['I1', scoreOf(10)]]))
    const first = await triage()
    const calls = mocks.requests.length
    expect(await Promise.all([hasSavedTriage('w1', 1, since()), hasSavedTriage('w1', 2, since()), hasSavedTriage('w1', null, since())])).toEqual([true, false, false])
    const again = await triage({ resumeSince: since() })
    expect(again).toMatchObject({ kind: first.kind, message: first.message, triageId: (first as { triageId: string }).triageId })
    expect(mocks.requests).toHaveLength(calls)
    mocks.queue.push(split([{ excerpt: 'Criar o botão na tela.', summary: 'Botão' }]))
    await triage({ planVersion: 2, resumeSince: since() })
    expect(mocks.requests.length).toBeGreaterThan(calls)
    expect(triageDocs()).toHaveLength(2)
  })

  it('conferência: aplica o resultado gravado sem ler o diff de novo', async () => {
    mocks.shell.mockResolvedValue({ exitCode: 0, output: '' })
    const review = (resumeSince: Date | null) => runDeviationReview({ workbench, settings, policy, worktree: '/w', baseRef: 'origin/main', sinceSha: null, planVersion: 1, planText: PLAN, resumeSince })
    const first = await review(null)
    const calls = mocks.shell.mock.calls.length
    expect(await Promise.all([hasSavedDeviationReview('w1', since()), hasSavedDeviationReview('w1', new Date(Date.now() + 60_000))])).toEqual([true, false])
    const again = await review(since())
    expect(again).toMatchObject({ kind: first.kind, reviewId: (first as { reviewId: string }).reviewId, message: first.message })
    expect(mocks.shell.mock.calls).toHaveLength(calls)
    expect(reviewDocs()).toHaveLength(1)
  })

  it('encerrar a avaliação órfã não derruba a que foi refeita depois', async () => {
    const boot = new Date()
    triageDocs().push({ _id: 'velha', workbenchId: 'w1', state: 'running', startedAt: new Date(boot.getTime() - 60_000) }, { _id: 'refeita', workbenchId: 'w1', state: 'running', startedAt: new Date(boot.getTime() + 1_000) })
    await failOrphanEvaluations('w1', 'O app reiniciou', boot)
    expect(triageDocs().map((doc) => doc.state)).toEqual(['failed', 'running'])
  })
})
