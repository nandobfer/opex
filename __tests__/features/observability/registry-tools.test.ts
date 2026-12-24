import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Ferramentas do cadastro da observabilidade (OPE-283): riscos, confirmação, versão exigida e origem da mudança. */

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), archive: vi.fn(), restore: vi.fn(), get: vi.fn() }))
vi.mock('@/features/observability/server/registry-write', () => ({
  createObservabilityProject: mocks.create,
  updateObservabilityProject: mocks.update,
  archiveObservabilityProject: mocks.archive,
  restoreObservabilityProject: mocks.restore,
  getObservabilityProject: mocks.get,
}))

import { OPEX_CLIENT_SERVER_TOOLS } from '@/features/opex-agent/server/client-tools/registry'
import type { OpexToolContext } from '@/features/opex-agent/server/tools/define'
import { observabilityTools } from '@/features/opex-agent/server/tools/observability'

const chat: OpexToolContext = { sessionId: 's1', actorId: 'local', scope: { kind: 'owner' } }
const tool = (name: string) => observabilityTools.find((item) => item.name === name)!
const run = (name: string, input: unknown, context = chat) => tool(name).execute(tool(name).input.parse(input) as never, context)

beforeEach(() => vi.clearAllMocks())

describe('ferramentas do cadastro', () => {
  it('ler não pede confirmação, gravar pede e arquivar é destrutiva', () => {
    expect(observabilityTools.map(({ name, risk, confirmByDefault }) => [name, risk, Boolean(confirmByDefault)])).toEqual([
      ['read_observability', 'read', false],
      ['get_observability_project', 'read', false],
      ['list_observability_sources', 'read', false],
      ['check_observability_project', 'read', false],
      ['create_observability_project', 'write', true],
      ['update_observability_project', 'write', true],
      ['archive_observability_project', 'destructive', false],
      ['restore_observability_project', 'write', true],
    ])
  })

  it('o portal do cliente não recebe nenhuma', () => {
    expect(OPEX_CLIENT_SERVER_TOOLS.filter(({ name }) => name.includes('observability'))).toEqual([])
  })

  it('editar, arquivar e restaurar exigem a versão lida', async () => {
    for (const name of ['update_observability_project', 'archive_observability_project', 'restore_observability_project']) expect(tool(name).input.safeParse({ project: 'loja' }).success).toBe(false)
    await run('archive_observability_project', { project: 'loja', version: 4 })
    expect(mocks.archive).toHaveBeenCalledWith('loja', 4, { id: 'local', name: 'Agente Opex', via: 'agent' })
  })

  it('grava pelo mesmo serviço da tela, só com os campos enviados e com a origem', async () => {
    await run('update_observability_project', { project: 'loja', version: 4, name: 'Loja nova' })
    expect(mocks.update).toHaveBeenLastCalledWith('loja', { version: 4, name: 'Loja nova' }, { id: 'local', name: 'Agente Opex', via: 'agent' })
    await run('update_observability_project', { project: 'loja', version: 4, name: 'X' }, { ...chat, routine: { agentId: 'a1', runId: 'r1' } })
    expect(mocks.update.mock.lastCall![2]).toMatchObject({ name: 'Agente rotineiro', via: 'agent' })
    await run('update_observability_project', { project: 'loja', version: 4, name: 'X' }, { ...chat, sessionId: '', origin: { kind: 'api-token', tokenId: 't1', nome: 'Automação', prefixo: 'mt_sys_x' } })
    expect(mocks.update.mock.lastCall![2]).toMatchObject({ name: 'Token Automação', via: 'token' })
  })

  it('a confirmação diz o que muda e desde quando', () => {
    const { input, summarize } = tool('update_observability_project')
    const text = summarize!(input.parse({ project: 'loja', version: 4, websiteId: null, groups: [{ layer: 'operation', operationLabel: 'op', total: { metric: 'loja_total' } }] }) as never)
    expect(text).toContain('site nenhum')
    expect(text).toContain('loja_total')
    expect(text).toContain('as horas anteriores ficam como estão')
  })

  it('recusa consulta no lugar da métrica antes do serviço', async () => {
    await expect(async () => run('create_observability_project', { project: 'loja', name: 'Loja', groups: [{ layer: 'operation', operationLabel: null, single: 'x', total: { metric: 'rate(loja_total[5m])' } }] })).rejects.toThrow()
    expect(mocks.create).not.toHaveBeenCalled()
  })
})
