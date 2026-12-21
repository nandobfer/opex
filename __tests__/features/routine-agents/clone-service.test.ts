import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/features/engramind/server/instance', async () => (await import('../../helpers/engramind-instance')).instanceMock())
import { createFakeCollection, type FakeCollection } from '../../helpers/fake-collection'

/**
 * Clonar agente rotineiro (OPE-252): o clone copia a configuração, nasce pausado com os agendados
 * desligados (D1), leva extras e bloqueados para o provisionamento (D2) e só os NOMES dos segredos; o
 * original não recebe escrita. Tudo passa pelo mesmo caminho de criação (`createRoutineAgent` não muda).
 */

const holder = vi.hoisted(() => ({
  agents: null as unknown as FakeCollection,
  runs: null as unknown as FakeCollection,
  secrets: null as unknown as FakeCollection,
  audit: [] as { acao: string; entidadeId: string; depois?: Record<string, unknown> }[],
  events: [] as { event: string; payload: Record<string, unknown> }[],
  startProvisioning: vi.fn(async (...args: unknown[]) => void args),
}))
vi.mock('@/lib/db', () => ({
  dbConnect: async () => undefined,
  recordAudit: async (input: { acao: string; entidadeId: string; depois?: Record<string, unknown> }) => void holder.audit.push(input),
  AcaoAuditoria: { EXECUTAR: 'EXECUTAR', CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR' },
}))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: async (event: string, payload: Record<string, unknown>) => void holder.events.push({ event, payload }) }))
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
vi.mock('@/features/routine-agents/server/provisioning', () => ({ startProvisioning: (...args: unknown[]) => holder.startProvisioning(...args) }))
vi.mock('@/features/opex-agent/server/skills/service', () => ({ existingSkillNames: async (names: string[]) => new Set(names.filter((name) => name !== 'sumiu')) }))

import { cloneRoutineAgent, createRoutineAgent, getRoutineAgent, getRoutineClonePreview, listRoutineAgents } from '@/features/routine-agents/server/service'
import { DEFAULT_ROUTINE_AGENT_INPUT, EMPTY_ROUTINE_LIMITS } from '@/features/routine-agents/schemas'
import { routineNameKey } from '@/features/routine-agents/slug'

const triggers = [
  { id: 'a', enabled: true, kind: 'interval', every: 15, unit: 'minutes', from: '08:00', to: '20:00' },
  { id: 'b', enabled: true, kind: 'weekly', days: [1, 3], time: '09:30' },
  { id: 'c', enabled: true, kind: 'webhook' },
]

function seedSource(overrides: Record<string, unknown> = {}) {
  const name = (overrides.name as string) ?? 'Garimpeiro'
  return holder.agents.insert({
    name,
    nameKey: routineNameKey(name),
    slug: 'garimpeiro',
    objective: 'Garimpar vagas',
    instructions: '# Regras',
    generated: { name: false, objective: false },
    engine: 'opencode',
    opex: { provider: 'anthropic', model: 'claude', variant: 'high', enabledTools: ['http_request'], enabledMcpServers: ['browser'], enabledSkills: ['sumiu'] },
    opencode: { model: 'openai/gpt-5', variant: 'low', agent: 'build', fallbacks: [{ model: 'x/y', variant: null }], enabledMcps: ['playwright'], enabledSkills: ['revisar'], httpRequests: true },
    confirmIrreversible: false,
    limits: { ...EMPTY_ROUTINE_LIMITS, concurrency: 2, maxTokens: 5000 },
    triggers: triggers.map((trigger) => ({ trigger, nextAt: new Date(), lastFiredAt: new Date() })),
    status: 'archived',
    provisioning: {
      status: 'ok',
      error: null,
      at: new Date(),
      steps: { identity: true, agent: true, token: true, channels: true, extras: true, workdir: true },
      channels: ['opex', 'agentes/rotineiros/global', 'agentes/rotineiros/garimpeiro'],
      extras: [{ channel: 'experiencia/vagas', name: 'Vagas', reason: 'Catálogo', created: true }],
      blocked: [{ channel: 'pessoal', name: 'Pessoal', at: new Date('2026-11-01') }],
      warnings: [],
    },
    engramindToken: { tokenId: 't', prefix: 'eng_', secret: { iv: 'x' }, issuedAt: new Date() },
    workdir: '/home/x',
    runSeq: 12,
    ...overrides,
  })
}

const snapshot = (doc: unknown) => JSON.parse(JSON.stringify(doc))

beforeEach(() => {
  holder.agents = createFakeCollection()
  holder.runs = Object.assign(createFakeCollection(), { aggregate: async () => [] })
  holder.secrets = createFakeCollection()
  holder.audit = []
  holder.events = []
  holder.startProvisioning.mockClear()
})

describe('cloneRoutineAgent (OPE-252)', () => {
  it('copia a configuração inteira, nasce pausado com os agendados desligados e com extras/bloqueados na semente', async () => {
    const source = seedSource()
    const clone = await cloneRoutineAgent(String(source._id), { name: 'Garimpeiro 2' }, 'local')
    expect(clone).toMatchObject({ name: 'Garimpeiro 2', slug: 'garimpeiro-2', status: 'paused', objective: 'Garimpar vagas', instructions: '# Regras', engine: 'opencode', confirmIrreversible: false })
    // OPE-267: agente salvo antes do campo ganha a entrega padrão (sob demanda).
    expect(clone.opex).toEqual({ ...source.opex, toolLoading: 'dynamic' })
    expect(clone.opencode).toEqual(source.opencode)
    expect(clone.limits).toEqual(source.limits)
    expect(clone.triggers).toEqual([
      { ...triggers[0], enabled: false },
      { ...triggers[1], enabled: false },
      triggers[2],
    ])
    const doc = holder.agents.docs.find((row) => String(row._id) === clone.id)!
    expect(doc.provisioning).toMatchObject({
      status: 'pending',
      steps: { identity: false, agent: false, token: false, channels: false, extras: false, workdir: false },
      channels: [],
      extras: [{ channel: 'experiencia/vagas', name: 'Vagas', reason: 'Catálogo', created: false }],
      blocked: [{ channel: 'pessoal', name: 'Pessoal' }],
    })
    expect(doc.engramindToken).toBeNull()
    expect(doc.workdir).toBeNull()
    expect(doc.runSeq).toBeUndefined()
    expect(holder.startProvisioning).toHaveBeenCalledWith(clone.id, 'create', 'local')
    expect(holder.events).toContainEqual({ event: 'routine-agent-updated', payload: { id: clone.id } })
  })

  it('não escreve no original (inclusive arquivado: o clone nasce fora do arquivo)', async () => {
    const source = seedSource()
    const before = snapshot(source)
    const updateOne = vi.spyOn(holder.agents, 'updateOne')
    const clone = await cloneRoutineAgent(String(source._id), { name: 'Garimpeiro 2' }, 'local')
    expect(clone.status).toBe('paused')
    expect(snapshot(holder.agents.docs.find((row) => String(row._id) === String(source._id)))).toEqual(before)
    expect(updateOne).not.toHaveBeenCalled()
    expect(holder.audit.every((entry) => entry.entidadeId === clone.id)).toBe(true)
  })

  it('recusa nome repetido sem diferenciar maiúsculas e acentos (409)', async () => {
    const source = seedSource({ name: 'Garimpéiro' })
    seedSource({ name: 'Garimpéiro 2', slug: 'garimpeiro-2' })
    await expect(cloneRoutineAgent(String(source._id), { name: 'garimpeiro 2' }, 'local')).rejects.toMatchObject({ status: 409, code: 'ROUTINE_AGENT_NAME_TAKEN' })
    expect(holder.agents.docs).toHaveLength(2)
  })

  it('guarda só os nomes dos segredos e avisa os que faltam até serem cadastrados', async () => {
    const source = seedSource()
    holder.secrets.insert({ agentId: source._id, name: 'LINKEDIN_TOKEN', description: '', value: { ciphertext: 'VALOR-SECRETO' }, allowedHosts: [] })
    holder.secrets.insert({ agentId: source._id, name: 'GUPY_KEY', description: '', value: { ciphertext: 'OUTRO-VALOR' }, allowedHosts: [] })
    const clone = await cloneRoutineAgent(String(source._id), { name: 'Garimpeiro 2' }, 'local')
    expect(clone.missingSecrets).toEqual(['GUPY_KEY', 'LINKEDIN_TOKEN'])
    expect(clone.clonedFrom).toEqual({ id: String(source._id), name: 'Garimpeiro', manualWhilePaused: true })
    const doc = holder.agents.docs.find((row) => String(row._id) === clone.id)!
    expect((doc.clonedFrom as { secretNames: string[] }).secretNames).toEqual(['GUPY_KEY', 'LINKEDIN_TOKEN'])
    expect(holder.secrets.docs).toHaveLength(2)
    const created = holder.audit.find((entry) => entry.entidadeId === clone.id && entry.acao === 'CRIAR')!
    expect(created.depois).toMatchObject({ evento: 'clonar', origem: { id: String(source._id), nome: 'Garimpeiro' }, segredosPendentes: ['GUPY_KEY', 'LINKEDIN_TOKEN'] })
    expect(JSON.stringify([clone, holder.audit, holder.events, doc])).not.toMatch(/VALOR-SECRETO|OUTRO-VALOR/)

    holder.secrets.insert({ agentId: doc._id, name: 'GUPY_KEY', description: '', value: { ciphertext: 'novo' }, allowedHosts: [] })
    expect((await getRoutineAgent(clone.id)).missingSecrets).toEqual(['LINKEDIN_TOKEN'])
    const listed = (await listRoutineAgents('current')).find((agent) => agent.id === clone.id)!
    expect(listed.missingSecrets).toEqual(['LINKEDIN_TOKEN'])
  })

  it('a prévia sugere o primeiro número livre (contando os arquivados) e lista os segredos do original', async () => {
    const source = seedSource({ name: 'Garimpeiro 2' })
    seedSource({ name: 'Garimpeiro 3', slug: 'garimpeiro-3', status: 'archived' })
    holder.secrets.insert({ agentId: source._id, name: 'API_KEY', description: '', value: { ciphertext: 'x' }, allowedHosts: [] })
    const preview = await getRoutineClonePreview(String(source._id))
    expect(preview.suggestedName).toBe('Garimpeiro 4')
    expect(preview.takenNameKeys).toEqual(expect.arrayContaining(['garimpeiro 2', 'garimpeiro 3']))
    expect(preview.secretNames).toEqual(['API_KEY'])
  })

  it('F4: origem que perdeu o nome entre a prévia e a confirmação é recusada (prévia e criação)', async () => {
    const source = seedSource()
    expect((await getRoutineClonePreview(String(source._id))).suggestedName).toBe('Garimpeiro 2')
    await holder.agents.updateOne({ _id: source._id }, { $set: { name: '', nameKey: 'pendente:x' } })
    await expect(cloneRoutineAgent(String(source._id), { name: 'Garimpeiro 2' }, 'local')).rejects.toMatchObject({ status: 409, code: 'ROUTINE_AGENT_NAME_PENDING' })
    await expect(getRoutineClonePreview(String(source._id))).rejects.toMatchObject({ status: 409, code: 'ROUTINE_AGENT_NAME_PENDING' })
    expect(holder.agents.docs).toHaveLength(1)
    expect(holder.startProvisioning).not.toHaveBeenCalled()
  })

  it('F1: o clone nasce com a marca que libera só o disparo manual enquanto pausado', async () => {
    const source = seedSource()
    const clone = await cloneRoutineAgent(String(source._id), { name: 'Garimpeiro 2' }, 'local')
    expect(clone.clonedFrom).toMatchObject({ manualWhilePaused: true })
  })

  it('regressão: criar continua nascendo ativo, sem origem de clone e sem segredos pendentes', async () => {
    const created = await createRoutineAgent({ ...DEFAULT_ROUTINE_AGENT_INPUT, name: 'Novo', objective: 'x', opex: { ...DEFAULT_ROUTINE_AGENT_INPUT.opex, provider: 'anthropic', model: 'claude' } }, 'local')
    expect(created).toMatchObject({ status: 'active', clonedFrom: null, missingSecrets: [] })
    expect(holder.agents.docs[0]!.clonedFrom).toBeUndefined()
    expect(holder.startProvisioning).toHaveBeenCalledWith(created.id, 'create', 'local')
  })
})
