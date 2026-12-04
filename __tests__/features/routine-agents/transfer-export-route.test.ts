import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/features/engramind/server/instance', async () => (await import('../../helpers/engramind-instance')).instanceMock())
import { createFakeCollection, type FakeCollection } from '../../helpers/fake-collection'

/**
 * Critério de aceite 2 (OPE-257) pela resposta HTTP: `POST /api/routine-agents/export` com o serviço REAL e a persistência
 * em memória. O corpo inteiro da resposta leva o nome do segredo e nunca o valor.
 */

const holder = vi.hoisted(() => ({
  agents: null as unknown as FakeCollection,
  runs: null as unknown as FakeCollection,
  secrets: null as unknown as FakeCollection,
  mcps: null as unknown as FakeCollection,
}))
vi.mock('@/features/auth/server/context', () => ({ requireAdminSession: vi.fn(async () => ({ kind: 'admin' })) }))
vi.mock('@/lib/db', () => ({ dbConnect: async () => undefined, recordAudit: async () => undefined, AcaoAuditoria: { EXECUTAR: 'EXECUTAR', CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR' } }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: async () => undefined }))
vi.mock('@/lib/db/models/RoutineAgent', () => ({
  get RoutineAgent() {
    return holder.agents
  },
  get RoutineRun() {
    return holder.runs
  },
  get RoutineAgentSecret() {
    return holder.secrets
  },
}))
vi.mock('@/lib/db/models/Opex', () => ({
  get OpexMcpServer() {
    return holder.mcps
  },
}))
vi.mock('@/features/routine-agents/server/provisioning', () => ({ startProvisioning: async () => undefined }))

import { POST as EXPORT } from '@/app/api/routine-agents/export/route'
import { EMPTY_ROUTINE_LIMITS } from '@/features/routine-agents/schemas'

const SENTINEL = 'SENTINELA-valor-do-segredo-9f3c'

beforeEach(() => {
  holder.agents = createFakeCollection()
  holder.runs = createFakeCollection()
  holder.secrets = createFakeCollection()
  holder.mcps = createFakeCollection()
})

describe('POST /api/routine-agents/export (servi\u00e7o real)', () => {
  it('o corpo HTTP inteiro tem o nome do segredo e n\u00e3o tem o valor', async () => {
    const agent = holder.agents.insert({
      name: 'Garimpeiro',
      nameKey: 'garimpeiro',
      slug: 'garimpeiro',
      objective: 'Garimpar vagas',
      instructions: '# Regras',
      engine: 'opencode',
      opex: { provider: null, model: '', variant: null, enabledTools: [], enabledMcpServers: [], enabledSkills: [] },
      opencode: { model: 'openai/gpt-5', variant: null, agent: null, fallbacks: [], enabledMcps: [], enabledSkills: [], httpRequests: true },
      confirmIrreversible: true,
      limits: EMPTY_ROUTINE_LIMITS,
      triggers: [],
      status: 'active',
      provisioning: { status: 'ok', steps: {}, channels: [], extras: [], blocked: [], warnings: [] },
      engramindToken: { tokenId: 't', prefix: 'eng_', secret: { iv: SENTINEL } },
    })
    holder.secrets.insert({ agentId: agent._id, name: 'LINKEDIN_TOKEN', value: { iv: 'x', ct: SENTINEL, tag: 't', v: 1 }, description: SENTINEL, allowedHosts: [] })
    const res = await EXPORT(new NextRequest('http://localhost/api/routine-agents/export', { method: 'POST', body: JSON.stringify({ ids: [String(agent._id)] }), headers: { 'content-type': 'application/json' } }), { params: Promise.resolve({}) })
    expect(res.status).toBe(200)
    const body = await res.text()
    expect(body).toContain('LINKEDIN_TOKEN')
    expect(body).not.toContain(SENTINEL)
    expect(JSON.parse(body).data).toMatchObject({ count: 1, skipped: [] })
  })
})
