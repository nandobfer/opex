import { describe, expect, it } from 'vitest'
import { applyTimelineLine, INITIAL_TIMELINE, splitNdjson, type TimelineState } from '@/features/agentic/timeline'
import type { WorkbenchStreamLine } from '@/features/agentic/types'

const ts = '2026-10-09T12:00:00.000Z'
const run = (lines: WorkbenchStreamLine[]): TimelineState => lines.reduce(applyTimelineLine, INITIAL_TIMELINE)

describe('applyTimelineLine', () => {
  it('OPE-188: ready (fim do histórico) não muda a saída', () => {
    const state = run([{ type: 'reset' }, { type: 'text', text: 'x', seq: 1, ts }])
    expect(applyTimelineLine(state, { type: 'ready' })).toBe(state)
  })

  it('espera pelo trabalho em segundo plano (OPE-216): define, zera e some no fim do turno', () => {
    const turn: WorkbenchStreamLine = { type: 'turn', stage: 'planning', title: 'Planejando', agent: 'plan', model: null, seq: 1, ts }
    const waiting = run([{ type: 'reset' }, turn, { type: 'background', subagents: 2, shells: 0, other: 0, seq: 2, ts }])
    expect(waiting.background).toEqual({ subagents: 2, shells: 0, other: 0 })
    expect(applyTimelineLine(waiting, { type: 'background', subagents: 0, shells: 0, other: 0, seq: 3, ts }).background).toBeNull()
    expect(applyTimelineLine(waiting, { type: 'turn-end', outcome: 'succeeded', message: null, durationMs: 1, costUsd: 0, seq: 3, ts }).background).toBeNull()
  })

  it('reset marca carregado; textos seguidos viram um bloco', () => {
    const state = run([{ type: 'reset' }, { type: 'turn', stage: 'planning', title: 'Planejando', agent: 'plan', model: null, seq: 1, ts }, { type: 'text', text: 'Ol', seq: 2, ts }, { type: 'text', text: 'á', seq: 3, ts }])
    expect(state.loaded).toBe(true)
    expect(state.items.map((item) => item.kind)).toEqual(['turn', 'text'])
    expect(state.items[1]).toMatchObject({ text: 'Olá' })
  })

  it('OPE-139: aviso leva as referências de memória; aviso antigo (sem o campo) fica com lista vazia', () => {
    const ref = { kind: 'memory' as const, agentId: 'developer-global' as const, memoryId: 'm_1', action: 'created' as const }
    const state = run([
      { type: 'reset' },
      { type: 'notice', level: 'info', message: 'Memória gravada pelo agente: X', memories: [ref], seq: 1, ts },
      { type: 'notice', level: 'warn', message: 'Aviso antigo', seq: 2, ts },
    ])
    expect(state.items).toEqual([
      { kind: 'notice', key: 'notice-1', level: 'info', message: 'Memória gravada pelo agente: X', memories: [ref] },
      { kind: 'notice', key: 'notice-2', level: 'warn', message: 'Aviso antigo', memories: [] },
    ])
  })

  it('ferramenta é atualizada pelo id (progresso ao vivo e fim)', () => {
    const state = run([
      { type: 'reset' },
      { type: 'tool', id: 't1', name: 'bash', state: 'running', input: 'docker compose up', seq: 1, ts },
      { type: 'tool-progress', id: 't1', output: 'building…', ts },
      { type: 'tool', id: 't1', name: 'bash', state: 'done', output: 'ok', seq: 2, ts },
    ])
    expect(state.items).toHaveLength(1)
    expect(state.items[0]).toMatchObject({ state: 'done', input: 'docker compose up', output: 'ok' })
  })

  it('fim do turno, permissão respondida e pergunta fechada', () => {
    const state = run([
      { type: 'reset' },
      { type: 'turn', stage: 'building', title: 'Subindo', agent: null, model: null, seq: 1, ts },
      { type: 'permission', permission: { id: 'p1', action: 'bash', resources: [], message: null }, seq: 2, ts },
      { type: 'permission-replied', id: 'p1', decision: 'once', seq: 3, ts },
      { type: 'form', form: { id: 'f1', title: 'Pergunta', fields: [] }, seq: 4, ts },
      { type: 'form-closed', id: 'f1', seq: 5, ts },
      { type: 'turn-end', outcome: 'failed', message: 'erro', durationMs: 10, costUsd: 0, seq: 6, ts },
    ])
    expect(state.items[0]).toMatchObject({ kind: 'turn', end: { outcome: 'failed', message: 'erro' } })
    expect(state.items[1]).toMatchObject({ kind: 'permission', decision: 'once' })
    expect(state.items[2]).toMatchObject({ kind: 'form', closed: true })
  })

  it('raciocínio some quando chega texto; um novo reset limpa tudo', () => {
    const thinking = run([{ type: 'reset' }, { type: 'reasoning', ts }])
    expect(thinking.reasoning).toBe(true)
    expect(applyTimelineLine(thinking, { type: 'text', text: 'x', seq: 1, ts }).reasoning).toBe(false)
    expect(applyTimelineLine(run([{ type: 'reset' }, { type: 'text', text: 'x', seq: 1, ts }]), { type: 'reset' }).items).toEqual([])
  })

  it('pergunta/permissão reenviadas (reconexão) atualizam o item pelo id, sem duplicar', () => {
    const state = run([
      { type: 'reset' },
      { type: 'form', form: { id: 'f1', title: 'Pergunta', fields: [] }, seq: 1, ts },
      { type: 'form-closed', id: 'f1', seq: 2, ts },
      { type: 'form', form: { id: 'f1', title: 'Pergunta (relida)', fields: [] }, seq: 3, ts },
      { type: 'permission', permission: { id: 'p1', action: 'bash', resources: [], message: null }, seq: 4, ts },
      { type: 'permission', permission: { id: 'p1', action: 'bash', resources: ['x'], message: null }, seq: 5, ts },
    ])
    expect(state.items).toHaveLength(2)
    expect(state.items[0]).toMatchObject({ kind: 'form', form: { id: 'f1', title: 'Pergunta (relida)' }, closed: false })
    expect(state.items[1]).toMatchObject({ kind: 'permission', permission: { id: 'p1', resources: ['x'] }, decision: null })
  })

  it('Agente Adversário: o veredito vira um item próprio da saída', () => {
    const findings = [{ id: 'F1', severity: 'high' as const, title: 'Erro', file: 'a.ts', line: 1, blocking: true, demotedReason: null }]
    const state = run([{ type: 'reset' }, { type: 'adversarial-verdict', reviewId: 'r1', round: 1, level: 'Equilibrado', summary: 'Um bug', outcome: 'Bloqueou', findings, seq: 1, ts }])
    expect(state.items).toEqual([{ kind: 'adversarial-verdict', key: 'adv-r1', reviewId: 'r1', round: 1, level: 'Equilibrado', summary: 'Um bug', outcome: 'Bloqueou', findings }])
  })
})

describe('splitNdjson', () => {
  it('separa linhas completas e guarda o resto', () => {
    const { lines, rest } = splitNdjson('{"type":"reset"}\n{"type":"ping","ts":"x"}\n{"type":"te')
    expect(lines.map((line) => line.type)).toEqual(['reset', 'ping'])
    expect(rest).toBe('{"type":"te')
  })
})

/** OPE-249 (F1/F2 da revisão adversária): o card curto da conferência nasce no início da rodada e é o mesmo no fim. */
describe('OPE-249: conferência de desvios na saída', () => {
  const turn: WorkbenchStreamLine = { type: 'turn', stage: 'sentinel_review', title: 'Agente Sentinela · conferência de desvios', agent: 'Agente Sentinela', model: null, seq: 1, ts }

  it('o evento do início cria o card (em carregamento) e o do fim o atualiza depois do aviso, sem duplicar', () => {
    const started = run([{ type: 'reset' }, turn, { type: 'sentinel-deviations', reviewId: 'r1', deviations: 0, flagged: 0, running: true, seq: 2, ts }])
    expect(started.items.map((item) => item.kind)).toEqual(['turn', 'sentinel-deviations'])
    // O estado do início chega ao card (em carregamento até a consulta trazer a rodada).
    expect(started.items.at(-1)).toMatchObject({ running: true })
    const done = [
      { type: 'text', text: 'Diff lido', seq: 3, ts },
      { type: 'turn-end', outcome: 'succeeded', message: null, durationMs: 1, costUsd: 0, stage: 'sentinel_review', seq: 4, ts },
      { type: 'notice', level: 'warn', message: 'Decida na aba Sentinela.', seq: 5, ts },
      { type: 'sentinel-deviations', reviewId: 'r1', deviations: 19, flagged: 0, seq: 6, ts },
    ].reduce((state, line) => applyTimelineLine(state, line as WorkbenchStreamLine), started)
    const cards = done.items.filter((item) => item.kind === 'sentinel-deviations')
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ key: 'sentinel-review-r1', deviations: 19 })
    expect(cards[0]).not.toHaveProperty('running')
    expect(done.items.map((item) => item.kind)).toEqual(['turn', 'text', 'notice', 'sentinel-deviations'])
  })

  it('o texto do turno da conferência fica marcado (a tela tira as respostas brutas dos modelos); o dos outros turnos não', () => {
    const review = run([{ type: 'reset' }, turn, { type: 'text', text: 'a', seq: 2, ts }, { type: 'text', text: 'b', seq: 3, ts }])
    expect(review.items.at(-1)).toMatchObject({ kind: 'text', text: 'ab', sentinelReview: true })
    const other = run([{ type: 'reset' }, { ...turn, stage: 'implementing' } as WorkbenchStreamLine, { type: 'text', text: 'a', seq: 2, ts }])
    expect(other.items.at(-1)).not.toHaveProperty('sentinelReview')
  })
})
