import { describe, expect, it } from 'vitest'
import { compactToolResults, planHistoryCut, stableHistory, type StoredTurnRow } from '@/features/opex-agent/history'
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
