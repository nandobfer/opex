import { describe, expect, it } from 'vitest'
import { routineInstructions, type RoutineInstructionInput } from '@/features/routine-agents/run-prompt'
import { routineChatInstructions } from '@/features/routine-agents/chat'
import { MCP_APPROVAL_GUIDANCE } from '@/features/opex-agent/mcp-approval'

/**
 * Regra das aprovações dos MCPs no prompt (OPE-259, recomendação do Google): escolher a ferramenta do pedido e, se a
 * aprovação for negada, parar sem tentar outra ferramenta de escrita. Só entra quando o agente tem MCP liberado.
 */

const base: RoutineInstructionInput = {
  name: 'Acompanhador',
  objective: 'Acompanhar candidaturas',
  instructions: '',
  engine: 'opex',
  confirmIrreversible: false,
  maxLiveWaitMinutes: null,
  memoryBlock: '',
  toolPrefix: '',
  warnings: [],
}

describe('regra das aprovações dos MCPs', () => {
  it('o texto pede a ferramenta certa e proíbe outra escrita depois de uma negação', () => {
    expect(MCP_APPROVAL_GUIDANCE).toContain('Escolha a ferramenta que corresponde diretamente ao pedido')
    expect(MCP_APPROVAL_GUIDANCE).toContain('Não repita a ação nem chame outra ferramenta de escrita')
  })

  it('execução do rotineiro: entra só com MCP liberado, de forma estável', () => {
    expect(routineInstructions({ ...base, mcp: true })).toContain(`## Aprovações dos MCPs\n${MCP_APPROVAL_GUIDANCE}`)
    expect(routineInstructions({ ...base, mcp: true })).toBe(routineInstructions({ ...base, mcp: true }))
    expect(routineInstructions(base)).not.toContain('Aprovações dos MCPs')
  })

  it('conversa com o rotineiro: entra só com MCP liberado', () => {
    expect(routineChatInstructions({ memoryBlock: '', mcp: true })).toContain(MCP_APPROVAL_GUIDANCE)
    expect(routineChatInstructions({ memoryBlock: '' })).not.toContain('Ao usar ferramentas de MCP')
  })
})
