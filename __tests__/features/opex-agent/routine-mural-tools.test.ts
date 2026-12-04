import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  service: {
    listMurals: vi.fn(),
    listAllMurals: vi.fn(),
    getMuralSummary: vi.fn(),
    getMuralLayout: vi.fn(),
    getMuralData: vi.fn(),
    createMuralAsOwner: vi.fn(),
    updateMuralAccess: vi.fn(),
    updateMuralData: vi.fn(),
    writeMuralLayout: vi.fn(),
    editMuralLayout: vi.fn(),
    readMuralErrors: vi.fn(),
    listMuralRevisions: vi.fn(),
    restoreMuralRevision: vi.fn(),
    deleteMural: vi.fn(),
  },
  sessionAgent: 'opex' as string | null,
}))

vi.mock('@/features/routine-agents/server/murals/service', () => mocks.service)
vi.mock('@/lib/db/models/Opex', () => ({
  OpexSession: { findById: () => ({ select: () => ({ lean: () => Promise.resolve(mocks.sessionAgent ? { agent: mocks.sessionAgent } : null) }) }) },
}))

import { routineMuralOwnerTools } from '@/features/opex-agent/server/tools/routine-murals'
import { OPEX_TOOLS } from '@/features/opex-agent/server/tools/registry'
import { toolConfirms } from '@/features/opex-agent/tool-tree'
import { maddoxIncludesOwnerTool } from '@/features/maddox-agent/catalog'
import { isRoutineForbiddenToolGroup } from '@/features/routine-agents/constants'
import { ROUTINE_MURAL_TOOLS } from '@/features/routine-agents/constants'
import { MCP_OWNER_DESTRUCTIVE, MCP_OWNER_SCOPE, mcpOwnerGroupScope, mcpOwnerToolDecision } from '@/features/integrations/api-tokens/scopes'

/**
 * Ferramentas de mural do dono no Agente Opex e no Maddox (OPE-256): catálogo do grupo novo, confirmação (excluir é
 * destrutiva; voltar revisão pede confirmação por padrão), fora dos rotineiros, no Maddox, e chamam o serviço real com o
 * ator dono e por onde ele veio (Agente Opex, Maddox ou token).
 */

const MURAL = '1'.repeat(24)
const A = 'a'.repeat(24)
const B = 'b'.repeat(24)
const tool = (name: string) => routineMuralOwnerTools.find((item) => item.name === name)!
const run = (name: string, input: unknown, context: Record<string, unknown> = { sessionId: 's1', actorId: 'local' }) => tool(name).execute(tool(name).input.parse(input), context as never)

const summary = { id: MURAL, name: 'Candidaturas', description: '', order: 0, access: [{ agentId: A, name: 'Agente Candidatador', archived: false }], revision: 2, layoutRevision: 0, layoutEmpty: true, dataBytes: 2, layoutSizes: { html: 0, css: 0, js: 0 }, createdBy: { kind: 'owner' }, lastChange: null, createdAt: '', updatedAt: '' }

const EXPECTED = [
  'list_routine_murals',
  'read_routine_mural',
  'read_routine_mural_data',
  'create_routine_mural',
  'update_routine_mural',
  'update_routine_mural_data',
  'write_routine_mural_layout',
  'edit_routine_mural_layout',
  'read_routine_mural_errors',
  'list_routine_mural_revisions',
  'restore_routine_mural_revision',
  'delete_routine_mural',
]

beforeEach(() => {
  vi.clearAllMocks()
  mocks.sessionAgent = 'opex'
  mocks.service.createMuralAsOwner.mockResolvedValue(summary)
  mocks.service.updateMuralAccess.mockResolvedValue(summary)
  mocks.service.deleteMural.mockResolvedValue({ id: MURAL, name: 'Candidaturas', agentIds: [A, B] })
  mocks.service.writeMuralLayout.mockResolvedValue({ revision: 3, layout: { html: '<p></p>', css: '', js: '' } })
  mocks.service.restoreMuralRevision.mockResolvedValue({ revision: 4, layoutRevision: 4 })
})

describe('catálogo do grupo routine-murals', () => {
  it('as doze ferramentas estão no registro, no grupo novo, sem colidir com as internas do rotineiro', () => {
    expect(routineMuralOwnerTools.map((item) => item.name)).toEqual(EXPECTED)
    for (const name of EXPECTED) expect(OPEX_TOOLS.find((item) => item.name === name)?.group).toBe('routine-murals')
    for (const name of ROUTINE_MURAL_TOOLS) expect(EXPECTED).not.toContain(name)
  })

  it('confirmação: excluir é destrutiva, voltar revisão pede por padrão; escrever layout e mudar acesso não', () => {
    expect(tool('delete_routine_mural').risk).toBe('destructive')
    expect(toolConfirms(tool('delete_routine_mural'), {})).toBe(true)
    expect(toolConfirms(tool('restore_routine_mural_revision'), {})).toBe(true)
    expect(toolConfirms(tool('write_routine_mural_layout'), {})).toBe(false)
    expect(toolConfirms(tool('update_routine_mural'), {})).toBe(false)
    expect(tool('read_routine_mural').risk).toBe('read')
  })

  it('por token, excluir exige mcp:owner:destructive', () => {
    const meta = (name: string) => ({ name, group: tool(name).group, risk: tool(name).risk, confirmByDefault: tool(name).confirmByDefault, alwaysOn: false })
    const groupOnly = [MCP_OWNER_SCOPE, mcpOwnerGroupScope('routine-murals')]
    expect(mcpOwnerToolDecision(groupOnly, meta('delete_routine_mural')).ok).toBe(false)
    expect(mcpOwnerToolDecision([...groupOnly, MCP_OWNER_DESTRUCTIVE], meta('delete_routine_mural')).ok).toBe(true)
    expect(mcpOwnerToolDecision(groupOnly, meta('write_routine_mural_layout')).ok).toBe(true)
  })

  it('chega ao Maddox e fica fora dos agentes rotineiros', () => {
    for (const name of EXPECTED) expect(maddoxIncludesOwnerTool({ name, group: 'routine-murals' })).toBe(true)
    expect(isRoutineForbiddenToolGroup('routine-murals')).toBe(true)
  })
})

describe('chamam o serviço real como o dono', () => {
  it('criar pelo Agente Opex: agentes, nome e o autor "opex" com a conversa', async () => {
    const result = await run('create_routine_mural', { agentes: [A, B], nome: 'Candidaturas' })
    expect(mocks.service.createMuralAsOwner).toHaveBeenCalledWith({ kind: 'owner', userId: 'local', sessionId: 's1', via: 'opex' }, { nome: 'Candidaturas', agentIds: [A, B] })
    expect(result).toMatchObject({ id: MURAL, instrucao: expect.stringContaining('write_routine_mural_layout') })
  })

  it('pelo Maddox, o autor é "maddox"; por token, "token" com o nome', async () => {
    mocks.sessionAgent = 'maddox'
    await run('update_routine_mural', { mural: MURAL, agentes: [B] })
    expect(mocks.service.updateMuralAccess).toHaveBeenCalledWith(expect.objectContaining({ via: 'maddox' }), MURAL, { nome: undefined, descricao: undefined, agentIds: [B] }, undefined)
    await run('write_routine_mural_layout', { mural: MURAL, html: '<p></p>' }, { sessionId: '', actorId: 'local', origin: { kind: 'api-token', tokenId: 't', nome: 'CI', prefixo: 'mt_sys_x' } })
    expect(mocks.service.writeMuralLayout).toHaveBeenCalledWith(expect.objectContaining({ via: 'token', tokenName: 'CI', sessionId: null }), MURAL, { html: '<p></p>', css: undefined, js: undefined }, undefined)
  })

  it('acesso vazio é recusado na entrada (ao menos um agente)', () => {
    expect(() => tool('update_routine_mural').input.parse({ mural: MURAL, agentes: [] })).toThrow()
    expect(() => tool('create_routine_mural').input.parse({ agentes: [], nome: 'X1' })).toThrow()
  })

  it('excluir e voltar revisão devolvem o resultado do serviço', async () => {
    expect(await run('delete_routine_mural', { mural: MURAL })).toEqual({ excluido: MURAL, nome: 'Candidaturas', agentesQuePerderam: 2 })
    expect(await run('restore_routine_mural_revision', { mural: MURAL, revisao: 1 })).toEqual({ revisao: 4, restauradaDe: 1 })
    expect(tool('delete_routine_mural').summarize?.({ mural: MURAL } as never)).toContain('todos os agentes')
  })
})
