import { describe, expect, it } from 'vitest'
import { compactToolResults, planHistoryCut, settleMemorySnapshot, stableHistory, type StoredTurnRow } from '@/features/opex-agent/history'
import { trimRoutineHistory } from '@/features/routine-agents/history'
import { createStepRecorder, promptChanges, promptStateOf, summarizeToolStats } from '@/features/opex-agent/server/turn-metrics'
import type { OpexTurnToolStats } from '@/lib/db/models/Opex'

/**
 * OPE-267 (D9/D10): o histórico enviado tem prefixo estável entre turnos (corte com histerese, contexto do turno
 * gravado na mensagem, raciocínio só para o mesmo provedor) e as métricas do turno guardam só números e hashes.
 */

const user = (seq: number, text: string, turnContext: string | null = `Contexto ${seq}`): StoredTurnRow => ({ seq, role: 'user', modelMessages: [{ role: 'user', content: text }], turnContext })
const assistant = (seq: number, text: string, model = 'anthropic/claude'): StoredTurnRow => ({ seq, role: 'assistant', model, modelMessages: [{ role: 'assistant', content: [{ type: 'reasoning', text: 'pensei' }, { type: 'text', text }] }] })

describe('prefixo estável do histórico', () => {
  it('o turno N+1 começa exatamente com o que o turno N enviou', () => {
    const turnN = [user(1, 'Olá'), assistant(2, 'Oi!'), user(3, 'Tudo bem?')]
    const turnN1 = [...turnN, assistant(4, 'Tudo.'), user(5, 'E aí?')]
    const sentN = stableHistory(turnN, null, 'anthropic')
    const sentN1 = stableHistory(turnN1, null, 'anthropic')
    expect(JSON.stringify(sentN1.slice(0, sentN.length))).toBe(JSON.stringify(sentN))
    expect(sentN[0]).toEqual({ role: 'user', content: [{ type: 'text', text: 'Olá' }, { type: 'text', text: '(Contexto 1)' }] })
  })

  it('raciocínio passado volta só para o mesmo provedor que o gerou (e nunca na Anthropic)', () => {
    const rows = [user(1, 'Olá'), assistant(2, 'Oi!', 'openai/gpt-x')]
    const same = stableHistory(rows, null, 'openai')[1] as { content: { type: string }[] }
    const other = stableHistory(rows, null, 'gemini')[1] as { content: { type: string }[] }
    expect(same.content.map((part) => part.type)).toEqual(['reasoning', 'text'])
    expect(other.content.map((part) => part.type)).toEqual(['text'])
  })

  it('corte com histerese: parado enquanto cabe; ao estourar, volta para cerca de metade e grava o resumo', () => {
    const rows = Array.from({ length: 10 }, (_, index) => (index % 2 ? assistant(index + 1, 'x'.repeat(90)) : user(index + 1, 'y'.repeat(90))))
    expect(planHistoryCut(rows, null, 'resumo', 1_000_000)).toEqual({ cut: null, moved: false })
    const moved = planHistoryCut(rows, null, ' resumo ', 1_000, 0.5)
    expect(moved.moved).toBe(true)
    expect(moved.cut).toMatchObject({ summary: 'resumo' })
    expect(rows.find((row) => row.seq === moved.cut!.fromSeq)!.role).toBe('user')
    // Borda: com o corte gravado e o que vem depois cabendo no orçamento, o corte não anda.
    expect(planHistoryCut([...rows, user(11, 'z')], moved.cut, 'resumo novo', 1_000, 0.5)).toEqual({ cut: moved.cut, moved: false })
    const sent = stableHistory(rows, moved.cut, 'anthropic') as { content: unknown }[]
    expect(String(sent[0]!.content)).toContain('Resumo da sessão até o corte: resumo')
  })

  it('compactação mantém os resultados da busca de ferramentas e os pequenos', () => {
    const big = { type: 'json', value: 'x'.repeat(5_000) }
    const tool = { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'a', toolName: 'ferramentas_buscar', output: big }, { type: 'tool-result', toolCallId: 'b', toolName: 'ferramenta_executar', output: big }, { type: 'tool-result', toolCallId: 'c', toolName: 'list_tasks', output: { type: 'json', value: 'ok' } }] }
    const [compacted] = compactToolResults([tool], new Map([['b', 'list_logs']])) as { content: { output: unknown }[] }[]
    expect(compacted!.content[0]!.output).toBe(big)
    expect(compacted!.content[1]!.output).toEqual({ type: 'text', value: 'resultado de list_logs omitido; consulte de novo se precisar' })
    expect(compacted!.content[2]!.output).toEqual({ type: 'json', value: 'ok' })
  })
})

describe('revisão da OPE-267', () => {
  it('F8: um único turno maior que o orçamento não move o corte nem troca o resumo', () => {
    const rows = [user(1, 'y'.repeat(5_000)), assistant(2, 'x'.repeat(5_000))]
    expect(planHistoryCut(rows, null, 'resumo', 1_000, 0.5)).toEqual({ cut: null, moved: false })
    const cut = { fromSeq: 3, summary: 'antigo', compactBeforeSeq: null }
    const later = [...rows, user(3, 'z'.repeat(5_000)), assistant(4, 'w'.repeat(5_000))]
    expect(planHistoryCut(later, cut, 'novo', 1_000, 0.5)).toEqual({ cut, moved: false })
  })

  it('F7: leitura de memórias que falhou conserva o último bloco válido e pede nova leitura', () => {
    const previous = { block: '## Memórias boas', readAt: new Date(0), ok: true, counts: { titles: 1, overflow: 0 } }
    const failed = settleMemorySnapshot(previous, { block: '', ok: false, counts: null })
    expect(failed).toMatchObject({ block: '## Memórias boas', kept: true, save: { block: '## Memórias boas', ok: false } })
    const fresh = settleMemorySnapshot(failed.save, { block: '## Novas', ok: true, counts: null })
    expect(fresh).toMatchObject({ block: '## Novas', kept: false, save: { block: '## Novas', ok: true } })
    // Borda: sem bloco anterior, vale o que a leitura trouxe (e a leitura é refeita no próximo turno).
    expect(settleMemorySnapshot(null, { block: '', ok: false, counts: null }).save).toMatchObject({ block: '', ok: false })
  })

  it('F5: histórico do rotineiro tem histerese — cabendo, a ativação seguinte só acrescenta ao fim', () => {
    const activation = (index: number, size: number) => [
      { role: 'user', content: `ativação ${index} ${'y'.repeat(size)}` },
      { role: 'assistant', content: [{ type: 'tool-call', toolCallId: `t${index}`, toolName: 'list_logs', input: {} }] },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: `t${index}`, toolName: 'list_logs', output: { type: 'json', value: 'x'.repeat(size) } }] },
    ]
    const three = [0, 1, 2].flatMap((index) => activation(index, 100))
    const four = [...three, ...activation(3, 100)]
    const sent = trimRoutineHistory(three, 100_000)
    expect(JSON.stringify(trimRoutineHistory(four, 100_000).slice(0, sent.length))).toBe(JSON.stringify(sent))
    // Estourou: a primeira ativação fica, o aviso conta as omitidas e cai para cerca de metade do orçamento.
    const many = Array.from({ length: 12 }, (_, index) => activation(index, 1_000)).flat()
    const trimmed = trimRoutineHistory(many, 10_000) as { role: string; content: unknown }[]
    expect(String(trimmed[0]!.content)).toContain('ativação 0')
    expect(String(trimmed[3]!.content)).toMatch(/^\(Contexto: \d+ ativações intermediárias/)
    expect(JSON.stringify(trimmed).length).toBeLessThan(10_000)
    // Próxima ativação cabendo: o corte não anda (o começo é o mesmo) e o aviso não é recontado.
    const next = trimRoutineHistory([...trimmed, ...activation(12, 100)], 10_000)
    expect(JSON.stringify(next.slice(0, trimmed.length))).toBe(JSON.stringify(trimmed))
    // Novo corte: soma as omitidas do aviso anterior.
    const omittedBefore = Number(/(\d+) ativações/.exec(String(trimmed[3]!.content))![1])
    const recut = trimRoutineHistory([...trimmed, ...Array.from({ length: 8 }, (_, index) => activation(20 + index, 1_000)).flat()], 10_000) as { content: unknown }[]
    expect(Number(/(\d+) ativações/.exec(String(recut[3]!.content))![1])).toBeGreaterThan(omittedBefore)
  })

  it('F5 (rodada 2): primeira ativação dominada por resultados grandes é compactada no corte e o corte para de andar', () => {
    const results = (index: number, count: number, size: number) => [
      { role: 'assistant', content: Array.from({ length: count }, (_, call) => ({ type: 'tool-call', toolCallId: `t${index}-${call}`, toolName: 'list_logs', input: {} })) },
      { role: 'tool', content: Array.from({ length: count }, (_, call) => ({ type: 'tool-result', toolCallId: `t${index}-${call}`, toolName: 'list_logs', output: { type: 'json', value: 'x'.repeat(size) } })) },
    ]
    const activation = (index: number, count: number, size: number) => [{ role: 'user', content: `ativação ${index}` }, ...results(index, count, size)]
    // Disparo com ~39 mil caracteres em resultados; retomadas de ~2 mil; orçamento de 40 mil.
    let history = trimRoutineHistory([...activation(0, 13, 3_000), ...activation(1, 1, 2_000), ...activation(2, 1, 2_000)], 40_000) as { role: string; content: unknown }[]
    expect(JSON.stringify(history).length).toBeLessThan(40_000)
    // Disparo e pares chamada/resultado preservados (só os resultados compactados).
    expect(String(history[0]!.content)).toBe('ativação 0')
    const firstResults = history[2]!.content as { toolCallId: string; output: { type: string } }[]
    expect(firstResults).toHaveLength(13)
    expect(firstResults[0]!.output.type).toBe('text')
    // As retomadas seguintes só acrescentam ao fim: o começo (e o aviso) não muda.
    for (let index = 3; index < 6; index++) {
      const next = trimRoutineHistory([...history, ...activation(index, 1, 2_000)], 40_000) as typeof history
      expect(JSON.stringify(next.slice(0, history.length))).toBe(JSON.stringify(history))
      history = next
    }
  })

  it('F14 (rodada 3): a primeira ativação só é compactada quando já há duas ativações depois dela', () => {
    const activation = (index: number, size: number) => [
      { role: 'user', content: `ativação ${index}` },
      { role: 'assistant', content: [{ type: 'tool-call', toolCallId: `t${index}`, toolName: 'list_logs', input: {} }] },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: `t${index}`, toolName: 'list_logs', output: { type: 'json', value: 'x'.repeat(size) } }] },
    ]
    const outputOf = (messages: unknown[], index: number) => ((messages[index] as { content: { output: { type: string } }[] }).content[0]!.output.type)
    // Exatamente duas: a segunda estoura o orçamento, mas a primeira é uma das duas mais recentes e fica inteira.
    const two = trimRoutineHistory([...activation(0, 6_000), ...activation(1, 6_000)], 10_000)
    expect(outputOf(two, 2)).toBe('json')
    // Três: agora a primeira já tem duas depois dela e é compactada.
    const three = trimRoutineHistory([...activation(0, 6_000), ...activation(1, 6_000), ...activation(2, 6_000)], 10_000)
    expect(outputOf(three, 2)).toBe('text')
    // Rodada 4: a penúltima e a última continuam presentes, com os resultados originais (o alvo não as corta).
    expect(three).toHaveLength(9)
    expect(three.slice(3)).toEqual([...activation(1, 6_000), ...activation(2, 6_000)])
    // Com quatro, a segunda (antes das duas últimas) sai pelo alvo e entra o aviso.
    const four = trimRoutineHistory([...activation(0, 6_000), ...activation(1, 6_000), ...activation(2, 6_000), ...activation(3, 6_000)], 10_000)
    expect(four.slice(-6)).toEqual([...activation(2, 6_000), ...activation(3, 6_000)])
    expect(JSON.stringify(four)).toContain('1 ativações intermediárias')
  })

  it('F12 (rodada 2): bloco de memórias de outro escopo não serve de reserva', () => {
    const previous = { block: '## Canal arquivado', readAt: new Date(0), ok: true, counts: null, scope: 'a' }
    expect(settleMemorySnapshot(previous, { block: '', ok: false, counts: null, scope: 'b' })).toMatchObject({ block: '', kept: false, save: { scope: 'b', ok: false } })
    expect(settleMemorySnapshot(previous, { block: '', ok: false, counts: null, scope: 'a' })).toMatchObject({ block: '## Canal arquivado', kept: true })
  })
})

describe('métricas do turno', () => {
  it('estado do prompt: só hashes; primeiro turno não conta mudança, depois aponta o motivo', () => {
    const base = { instructions: 'Seja útil', memories: 'm', catalog: 'c', tools: ['a', 'b'] }
    const first = promptStateOf(base)
    expect(JSON.stringify(first)).not.toContain('Seja útil')
    expect(promptChanges(null, first)).toEqual({ ferramentasMudaram: false, instrucoesMudaram: false, motivosMudanca: [] })
    expect(promptChanges(first, promptStateOf(base)).motivosMudanca).toEqual([])
    expect(promptChanges(first, promptStateOf({ ...base, tools: ['a'] }))).toEqual({ ferramentasMudaram: true, instrucoesMudaram: false, motivosMudanca: ['ferramentas'] })
  })

  it('etapas: primeiro trecho, primeiro texto e tokens de cache por etapa', () => {
    let now = 0
    const recorder = createStepRecorder(() => now)
    recorder.start()
    now = 100
    recorder.chunk()
    now = 250
    recorder.text()
    now = 400
    recorder.finish({ inputTokens: 1_000, outputTokens: 50, inputTokenDetails: { cacheReadTokens: 800, cacheWriteTokens: 100 } } as never)
    expect(recorder.steps()).toEqual([expect.objectContaining({ durationMs: 400, firstChunkMs: 100, firstTextMs: 250, cacheReadTokens: 800, cacheWriteTokens: 100, outputTokens: 50 })])
  })

  it('relatório compara os modos: taxa de cache, buscas por turno e turnos com prompt mudado', () => {
    const step = (input: number, cacheRead: number, firstTextMs: number | null = 300) => ({ durationMs: 1, firstChunkMs: 1, firstTextMs, inputTokens: input, cacheReadTokens: cacheRead, cacheWriteTokens: 0, reasoningTokens: 0, outputTokens: 1 })
    const row = (mode: 'dynamic' | 'full', tools: number, steps: ReturnType<typeof step>[], buscas = 0, motivos: string[] = []): OpexTurnToolStats => ({ mode, tools, buscas, execucoes: 0, execucoesInvalidas: 0, ferramentasMudaram: false, instrucoesMudaram: false, motivosMudanca: motivos, steps })
    const [dynamic, full] = summarizeToolStats([row('full', 120, [step(10_000, 0)]), row('dynamic', 12, [step(1_000, 800), step(1_000, 900, null)], 1), row('dynamic', 12, [step(2_000, 0)], 0, ['memorias'])])
    expect(dynamic).toMatchObject({ mode: 'dynamic', turns: 2, steps: 3, toolsMedian: 12, inputTokens: 4_000, cacheReadTokens: 1_700, buscasPorTurno: 0.5, turnosComMudanca: 1, firstTextMsMedian: 300 })
    expect(dynamic!.cacheHitRate).toBeCloseTo(0.425)
    expect(full).toMatchObject({ mode: 'full', turns: 1, toolsMedian: 120, cacheHitRate: 0 })
    // Borda: sem tokens de entrada não há taxa.
    expect(summarizeToolStats([row('full', 1, [])])[0]).toMatchObject({ cacheHitRate: null, firstTextMsMedian: null })
  })
})
