import { describe, expect, it } from 'vitest'
import { routineInstructions, type RoutineInstructionInput } from '@/features/routine-agents/run-prompt'
import { routineChatInstructions } from '@/features/routine-agents/chat'

/**
 * Murais nas instruções (OPE-255): só o catálogo (id, nome e descrição) e o contrato do layout, estáveis entre
 * execuções (cache de prompt, OPE-204); dados e layout só entram quando o agente lê.
 */

const base: RoutineInstructionInput = {
  name: 'Agente Candidatador',
  objective: 'Candidatar',
  instructions: '',
  engine: 'opex',
  confirmIrreversible: true,
  maxLiveWaitMinutes: null,
  memoryBlock: '',
  toolPrefix: '',
  warnings: [],
}
const catalog = [
  { id: 'a'.repeat(24), name: 'Candidaturas', description: 'Kanban das candidaturas' },
  { id: 'b'.repeat(24), name: 'Resumo', description: '' },
]

describe('seção Murais das instruções', () => {
  it('a mesma configuração gera instruções idênticas byte a byte, com o catálogo na ordem recebida', () => {
    const one = routineInstructions({ ...base, murals: { catalog } })
    const two = routineInstructions({ ...base, murals: { catalog: catalog.map((item) => ({ ...item })) } })
    expect(one).toBe(two)
    expect(one.indexOf('- Candidaturas')).toBeLessThan(one.indexOf('- Resumo'))
    expect(one).toContain(`- Candidaturas (id ${'a'.repeat(24)}) — Kanban das candidaturas`)
    expect(one).toContain(`- Resumo (id ${'b'.repeat(24)})`)
  })

  it('entra depois das skills e antes dos avisos e das memórias', () => {
    const text = routineInstructions({ ...base, skillsBlock: '## Skills disponíveis\n- x', warnings: ['Aviso X'], memoryBlock: 'MEM', murals: { catalog } })
    expect(text.indexOf('## Skills disponíveis')).toBeLessThan(text.indexOf('## Murais'))
    expect(text.indexOf('## Murais')).toBeLessThan(text.indexOf('## Avisos'))
    expect(text.indexOf('## Avisos')).toBeLessThan(text.indexOf('## Memórias'))
  })

  it('explica o contrato do layout: SDK, tema, isolamento e limites', () => {
    const text = routineInstructions({ ...base, murals: { catalog: [] } })
    expect(text).toContain('Você ainda não tem murais.')
    for (const piece of ['opex.onChange', 'opex.update', 'opex.resize', 'opex.open', 'sem rede', 'localStorage', 'Imagens externas', 'bg-card', 'hsl(var(--primary))', '100 mil', 'read_mural_errors']) expect(text).toContain(piece)
  })

  it('no motor OpenCode os nomes levam o prefixo da execução', () => {
    const text = routineInstructions({ ...base, engine: 'opencode', toolPrefix: 'rotina_ab_', murals: { catalog } })
    for (const name of ['create_mural', 'read_mural_data', 'update_mural_data', 'write_mural_layout', 'edit_mural_layout', 'read_mural_errors']) expect(text).toContain(`rotina_ab_${name}`)
  })

  it('sem murais informados, a seção não entra (compatível)', () => {
    expect(routineInstructions(base)).not.toContain('## Murais')
  })

  it('a conversa leva o mesmo catálogo e contrato', () => {
    const text = routineChatInstructions({ memoryBlock: 'MEM', murals: { catalog } })
    expect(text).toContain('## Murais')
    expect(text).toContain('- Candidaturas (id')
  })
})
