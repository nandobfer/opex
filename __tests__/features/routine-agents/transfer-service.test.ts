import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/features/engramind/server/instance', async () => (await import('../../helpers/engramind-instance')).instanceMock())
import { createFakeCollection, type FakeCollection } from '../../helpers/fake-collection'

/**
 * Exportar e importar agentes rotineiros em JSON (OPE-257): o Exportar leva só os nomes dos segredos e os MCPs pelo
 * slug; a prévia não grava; o Importar cria agentes NOVOS pausados, com os agendados desligados, pelo mesmo caminho do
 * "Novo" (auditoria `CRIAR` com `evento: "importar"`, provisionamento e tempo real) e nunca sobrescreve um existente.
 */

const holder = vi.hoisted(() => ({
  agents: null as unknown as FakeCollection,
  runs: null as unknown as FakeCollection,
  secrets: null as unknown as FakeCollection,
  mcps: null as unknown as FakeCollection,
  audit: [] as { acao: string; entidadeId: string; depois?: Record<string, unknown> }[],
  events: [] as { event: string; payload: Record<string, unknown> }[],
  startProvisioning: vi.fn(async (...args: unknown[]) => void args),
  providers: [{ id: 'anthropic', name: 'Anthropic', configured: true }, { id: 'openai', name: 'OpenAI', configured: false }, { id: 'gemini', name: 'Gemini', configured: true }, { id: 'deepseek', name: 'DeepSeek', configured: true }],
  listAiModels: vi.fn(async (provider: string, options?: { signal?: AbortSignal }): Promise<{ id: string }[]> => {
    if (provider === 'gemini') throw new Error('catálogo fora do ar')
    // Endpoint que aceita a conexão e nunca termina: só rejeita quando a consulta é abortada.
    if (provider === 'deepseek') return new Promise((_, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
    return [{ id: 'claude' }]
  }),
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
vi.mock('@/lib/db/models/Opex', () => ({
  get OpexMcpServer() {
    return holder.mcps
  },
}))
vi.mock('@/lib/crypto/secretBox', () => ({ encryptSecret: (value: string) => ({ v: 1, iv: 'iv', ct: `cifrado:${value}`, tag: 't' }), decryptSecret: () => '', isEncryptedSecret: () => true }))
vi.mock('@/features/routine-agents/server/provisioning', () => ({ startProvisioning: (...args: unknown[]) => holder.startProvisioning(...args) }))
vi.mock('@/features/opex-agent/server/skills/service', () => ({ existingSkillNames: async (names: string[]) => new Set(names.filter((name) => name !== 'sumiu')) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/catalog', () => ({ getAiProviderStatuses: async () => holder.providers, listAiModels: holder.listAiModels }))

import { getRoutineAgent, setRoutineAgentStatus } from '@/features/routine-agents/server/service'
import { exportRoutineAgents, importRoutineAgents, PREVIEW_CATALOG_TIMEOUT_MS, previewRoutineImport } from '@/features/routine-agents/server/transfer'
import { createRoutineSecret, updateRoutineSecret } from '@/features/routine-agents/server/secrets'
import { runDisabledReason } from '@/features/routine-agents/chat'
import { EMPTY_ROUTINE_LIMITS } from '@/features/routine-agents/schemas'
import { routineNameKey } from '@/features/routine-agents/slug'
import { parseRoutineAgentsJson, type RoutineAgentsFile, type RoutineFileAgent } from '@/features/routine-agents/transfer'

const SECRET_VALUE = 'valor-super-secreto-123456'

const triggers = [
  { id: 'a', enabled: true, kind: 'interval', every: 15, unit: 'minutes', from: '08:00', to: '20:00' },
  { id: 'b', enabled: true, kind: 'weekly', days: [1, 3], time: '09:30' },
  { id: 'c', enabled: true, kind: 'webhook' },
]

function seedAgent(overrides: Record<string, unknown> = {}) {
  const name = (overrides.name as string) ?? 'Garimpeiro'
  return holder.agents.insert({
    name,
    nameKey: routineNameKey(name),
    slug: 'garimpeiro',
    objective: 'Garimpar vagas',
    instructions: '# Regras',
    generated: { name: false, objective: false },
    engine: 'opex',
    opex: { provider: 'anthropic', model: 'claude', variant: 'high', enabledTools: ['http_request', 'mcp_browser_open'], enabledMcpServers: [String(holder.mcps.docs[0]!._id)], enabledSkills: ['revisar'] },
    opencode: { model: '', variant: null, agent: null, fallbacks: [], enabledMcps: [], enabledSkills: [], httpRequests: false },
    confirmIrreversible: false,
    limits: { ...EMPTY_ROUTINE_LIMITS, concurrency: 2, maxTokens: 5000 },
    triggers: triggers.map((trigger) => ({ trigger, nextAt: new Date(), lastFiredAt: new Date() })),
    status: 'active',
    provisioning: { status: 'ok', error: null, at: new Date(), steps: {}, channels: [], extras: [{ channel: 'opex/x', name: 'X', reason: 'r', created: true }], blocked: [], warnings: [] },
    engramindToken: { tokenId: 't', prefix: 'eng_', secret: { iv: 'x' }, issuedAt: new Date() },
    workdir: '/home/x',
    ...overrides,
  })
}

const fileOf = (json: string): RoutineAgentsFile => {
  const parsed = parseRoutineAgentsJson(json)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))
  return parsed.file
}

beforeEach(() => {
  holder.agents = createFakeCollection()
  holder.runs = Object.assign(createFakeCollection(), { aggregate: async () => [] })
  holder.secrets = createFakeCollection()
  holder.mcps = createFakeCollection()
  holder.mcps.insert({ slug: 'browser', name: 'Navegador' })
  holder.audit = []
  holder.events = []
  holder.startProvisioning.mockClear()
  holder.listAiModels.mockClear()
})

describe('exportRoutineAgents (OPE-257)', () => {
  it('leva a configuração, os NOMES dos segredos (nunca o valor) e os MCPs pelo slug; nada de token, pasta ou provisionamento', async () => {
    const agent = seedAgent()
    holder.secrets.insert({ agentId: agent._id, name: 'LINKEDIN_TOKEN', value: SECRET_VALUE, description: '', allowedHosts: [] })
    const result = await exportRoutineAgents([String(agent._id)], 'local')
    expect(result.count).toBe(1)
    expect(result.json).not.toContain(SECRET_VALUE)
    for (const field of ['engramindToken', 'workdir', 'provisioning', 'slug', 'status', '_id', 'opex/x']) expect(result.json).not.toContain(field)
    const file = fileOf(result.json)
    expect(file.agents[0]).toMatchObject({ name: 'Garimpeiro', secretNames: ['LINKEDIN_TOKEN'], opex: { enabledMcpServers: ['browser'], enabledTools: ['http_request', 'mcp_browser_open'] }, triggers })
    expect(holder.audit).toContainEqual(expect.objectContaining({ acao: 'EXECUTAR', entidadeId: String(agent._id), depois: { operacao: 'exportar', quantidade: 1 } }))
  })

  it('reexportar leva os nomes dos segredos ainda pendentes da importação (importar → reexportar → importar)', async () => {
    const first = await importRoutineAgents({ total: 1, items: [{ key: 0, name: 'Leitor', agent: { name: 'Leitor', objective: 'Ler', engine: 'opencode', opencode: { model: 'm' }, secretNames: ['LINKEDIN_TOKEN'] } }] }, 'local')
    const id = first.created[0]!.id
    holder.secrets.insert({ agentId: holder.agents.docs.find((row) => String(row._id) === id)!._id, name: 'GUPY_TOKEN', value: SECRET_VALUE, description: '', allowedHosts: [] })
    const exported = await exportRoutineAgents([id], 'local')
    expect(exported.json).not.toContain(SECRET_VALUE)
    const agent = fileOf(exported.json).agents[0]!
    expect(agent.secretNames).toEqual(['GUPY_TOKEN', 'LINKEDIN_TOKEN'])
    const again = await importRoutineAgents({ total: 1, items: [{ key: 0, name: 'Leitor 2', agent }] }, 'local')
    expect((await getRoutineAgent(again.created[0]!.id)).missingSecrets).toEqual(['GUPY_TOKEN', 'LINKEDIN_TOKEN'])
  })

  it('com 50 nomes pendentes e outro segredo cadastrado, a reexportação leva os 51 nomes e continua importável', async () => {
    const names = Array.from({ length: 50 }, (_, index) => `TOKEN_${String(index).padStart(2, '0')}`)
    const imported = await importRoutineAgents({ total: 1, items: [{ key: 0, name: 'Leitor', agent: { name: 'Leitor', objective: 'Ler', engine: 'opencode', opencode: { model: 'm' }, secretNames: names } }] }, 'local')
    const id = imported.created[0]!.id
    const value = 'valor-com-tamanho-suficiente'
    await createRoutineSecret(id, { name: 'OUTRO_TOKEN', description: '', allowedHosts: [], value }, 'local')
    await createRoutineSecret(id, { name: 'TOKEN_00', description: '', allowedHosts: [], value }, 'local')
    const exported = await exportRoutineAgents([id], 'local')
    expect(exported.skipped).toEqual([])
    const agent = fileOf(exported.json).agents[0]!
    expect(agent.secretNames).toEqual([...names, 'OUTRO_TOKEN'].sort())
    const reimported = await importRoutineAgents({ total: 1, items: [{ key: 0, name: 'Leitor 2', agent }] }, 'local')
    expect((await getRoutineAgent(reimported.created[0]!.id)).missingSecrets).toHaveLength(51)
  })

  it('clone de antes da OPE-257 com 50 pendentes e outro segredo cadastrado continua exportável e todos os pendentes são preenchíveis', async () => {
    const names = Array.from({ length: 50 }, (_, index) => `TOKEN_${String(index).padStart(2, '0')}`)
    const clone = seedAgent({ clonedFrom: { agentId: 'x', name: 'Original', secretNames: names, at: new Date() } })
    holder.secrets.insert({ agentId: clone._id, name: 'OUTRO_TOKEN', value: SECRET_VALUE, description: '', allowedHosts: [] })
    const exported = await exportRoutineAgents([String(clone._id)], 'local')
    expect(exported.skipped).toEqual([])
    expect(exported.json).not.toContain(SECRET_VALUE)
    expect(fileOf(exported.json).agents[0]!.secretNames).toEqual([...names, 'OUTRO_TOKEN'].sort())
    // Com o teto de 50 cadastrados já passado, um pendente ainda pode ser preenchido; um nome novo, não.
    const value = 'valor-com-tamanho-suficiente'
    for (const name of names) await createRoutineSecret(String(clone._id), { name, description: '', allowedHosts: [], value }, 'local')
    await expect(createRoutineSecret(String(clone._id), { name: 'MAIS_UM', description: '', allowedHosts: [], value }, 'local')).rejects.toMatchObject({ code: 'ROUTINE_SECRET_LIMIT' })
  })

  it('preencher, renomear para fora dos pendentes e preencher de novo não contorna o teto; trocar o valor continua livre', async () => {
    const imported = await importRoutineAgents({ total: 1, items: [{ key: 0, name: 'Leitor', agent: { name: 'Leitor', objective: 'Ler', engine: 'opencode', opencode: { model: 'm' }, secretNames: ['TOKEN'] } }] }, 'local')
    const id = imported.created[0]!.id
    const value = 'valor-com-tamanho-suficiente'
    for (let index = 0; index < 50; index++) await createRoutineSecret(id, { name: `OUTRO_${String(index).padStart(2, '0')}`, description: '', allowedHosts: [], value }, 'local')
    const token = await createRoutineSecret(id, { name: 'TOKEN', description: '', allowedHosts: [], value }, 'local')
    // Um cadastro direto de EXTRA_1 seria recusado; renomear o pendente para ele também.
    await expect(createRoutineSecret(id, { name: 'EXTRA_1', description: '', allowedHosts: [], value }, 'local')).rejects.toMatchObject({ code: 'ROUTINE_SECRET_LIMIT' })
    await expect(updateRoutineSecret(id, token.id, { name: 'EXTRA_1', description: '', allowedHosts: [], value: '' }, 'local')).rejects.toMatchObject({ code: 'ROUTINE_SECRET_LIMIT' })
    const rows = () => holder.secrets.docs.filter((row) => String(row.agentId) === id)
    expect(rows().find((row) => String(row._id) === token.id)!.name).toBe('TOKEN')
    // Como o pendente continua preenchido, não há o que preencher de novo: o total segue em 51 (50 + o pendente).
    expect(rows()).toHaveLength(51)
    expect((await getRoutineAgent(id)).missingSecrets).toEqual([])
    // Trocar o valor do pendente, e renomear entre nomes fora dos pendentes, continuam permitidos.
    await updateRoutineSecret(id, token.id, { name: 'TOKEN', description: 'rotacionado', allowedHosts: [], value: 'valor-rotacionado-123456' }, 'local')
    const outro = rows().find((row) => row.name === 'OUTRO_00')!
    await updateRoutineSecret(id, String(outro._id), { name: 'OUTRO_RENOMEADO', description: '', allowedHosts: [], value: '' }, 'local')
    expect(rows().map((row) => row.name)).toContain('OUTRO_RENOMEADO')
  })

  it('renomeação concorrente: a que leu o nome antigo não grava sobre o pendente preenchido (409) e TOKEN segue preenchido', async () => {
    const imported = await importRoutineAgents({ total: 1, items: [{ key: 0, name: 'Leitor', agent: { name: 'Leitor', objective: 'Ler', engine: 'opencode', opencode: { model: 'm' }, secretNames: ['TOKEN'] } }] }, 'local')
    const id = imported.created[0]!.id
    const value = 'valor-com-tamanho-suficiente'
    for (let index = 0; index < 50; index++) await createRoutineSecret(id, { name: `OUTRO_${String(index).padStart(2, '0')}`, description: '', allowedHosts: [], value }, 'local')
    // EXTRA entra como pendente preenchido e é renomeado: 51 cadastrados, TOKEN ainda pendente.
    const extra = await createRoutineSecret(id, { name: 'TOKEN', description: '', allowedHosts: [], value }, 'local')
    holder.secrets.docs.find((row) => String(row._id) === extra.id)!.name = 'EXTRA'
    expect((await getRoutineAgent(id)).missingSecrets).toEqual(['TOKEN'])
    // Ordem controlada: A (EXTRA → NOVO) já passou nas checagens; antes de gravar, B renomeia o mesmo registro para TOKEN.
    const originalUpdate = holder.secrets.updateOne
    let concurrent = false
    holder.secrets.updateOne = async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      if (!concurrent && (update.$set as { name?: string } | undefined)?.name === 'NOVO') {
        concurrent = true
        await updateRoutineSecret(id, extra.id, { name: 'TOKEN', description: '', allowedHosts: [], value: '' }, 'local')
      }
      return originalUpdate(filter, update)
    }
    try {
      await expect(updateRoutineSecret(id, extra.id, { name: 'NOVO', description: '', allowedHosts: [], value: '' }, 'local')).rejects.toMatchObject({ status: 409, code: 'ROUTINE_SECRET_CHANGED' })
    } finally {
      holder.secrets.updateOne = originalUpdate
    }
    expect(concurrent).toBe(true)
    expect(holder.secrets.docs.find((row) => String(row._id) === extra.id)!.name).toBe('TOKEN')
    expect((await getRoutineAgent(id)).missingSecrets).toEqual([])
  })

  it('registro legado com 101 nomes: exporta todos, importa e o dono consegue preencher todos os pendentes', async () => {
    const expected = Array.from({ length: 50 }, (_, index) => `PEND_${String(index).padStart(2, '0')}`)
    const registered = Array.from({ length: 51 }, (_, index) => `CAD_${String(index).padStart(2, '0')}`)
    const clone = seedAgent({ clonedFrom: { agentId: 'x', name: 'Original', secretNames: expected, at: new Date() } })
    for (const name of registered) holder.secrets.insert({ agentId: clone._id, name, value: SECRET_VALUE, description: '', allowedHosts: [] })
    const exported = await exportRoutineAgents([String(clone._id)], 'local')
    expect(exported.skipped).toEqual([])
    const agent = fileOf(exported.json).agents[0]!
    expect(agent.secretNames).toHaveLength(101)
    const imported = await importRoutineAgents({ total: 1, items: [{ key: 0, name: 'Garimpeiro 2', agent }] }, 'local')
    const id = imported.created[0]!.id
    expect((await getRoutineAgent(id)).missingSecrets).toHaveLength(101)
    const value = 'valor-com-tamanho-suficiente'
    for (const name of agent.secretNames!) await createRoutineSecret(id, { name, description: '', allowedHosts: [], value }, 'local')
    expect((await getRoutineAgent(id)).missingSecrets).toEqual([])
    // Um nome novo fora dos pendentes continua recusado.
    await expect(createRoutineSecret(id, { name: 'NOVO_TOKEN', description: '', allowedHosts: [], value }, 'local')).rejects.toMatchObject({ code: 'ROUTINE_SECRET_LIMIT' })
  })

  it('renomeação concorrente com um cadastro, a partir de 49 nomes, não desfaz a rotação confirmada logo depois dela', async () => {
    const names = Array.from({ length: 49 }, (_, index) => `TOKEN_${String(index).padStart(2, '0')}`)
    const imported = await importRoutineAgents({ total: 1, items: [{ key: 0, name: 'Leitor', agent: { name: 'Leitor', objective: 'Ler', engine: 'opencode', opencode: { model: 'm' }, secretNames: names } }] }, 'local')
    const id = imported.created[0]!.id
    const value = 'valor-com-tamanho-suficiente'
    // 49 pendentes + NOVO_A = 50 nomes referenciados.
    const secret = await createRoutineSecret(id, { name: 'NOVO_A', description: '', allowedHosts: [], value }, 'local')
    // Ordem controlada: assim que a renomeação NOVO_A → NOVO_B grava (antes de ela devolver), um cadastro concorrente
    // (NOVO_C, 51 nomes) e a rotação do segredo renomeado terminam — a janela em que a versão anterior reconferia o
    // teto e restaurava o segredo inteiro (nome e valor antigos) por `_id`.
    const originalUpdate = holder.secrets.updateOne
    let concurrent: Promise<unknown> | null = null
    holder.secrets.updateOne = async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const result = await originalUpdate(filter, update)
      if (!concurrent && (update.$set as { name?: string } | undefined)?.name === 'NOVO_B') {
        concurrent = (async () => {
          await createRoutineSecret(id, { name: 'NOVO_C', description: '', allowedHosts: [], value }, 'local')
          await updateRoutineSecret(id, secret.id, { name: 'NOVO_B', description: '', allowedHosts: [], value: 'valor-rotacionado-123456' }, 'local')
        })()
        await concurrent
      }
      return result
    }
    try {
      await updateRoutineSecret(id, secret.id, { name: 'NOVO_B', description: '', allowedHosts: [], value: '' }, 'local')
    } finally {
      holder.secrets.updateOne = originalUpdate
    }
    expect(concurrent).not.toBeNull()
    const row = holder.secrets.docs.find((item) => String(item._id) === secret.id)!
    expect(row.name).toBe('NOVO_B')
    expect((row.value as { ct: string }).ct).toBe('cifrado:valor-rotacionado-123456')
    // O arquivo representa os 51 nomes: nada fica de fora da reexportação.
    const exported = await exportRoutineAgents([id], 'local')
    expect(exported.skipped).toEqual([])
    expect(fileOf(exported.json).agents[0]!.secretNames).toHaveLength(51)
  })

  it('agente legado (provedor inválido de antes da D9) fica fora do arquivo com o motivo; os válidos saem importáveis', async () => {
    const valid = seedAgent()
    const legacy = seedAgent({ name: 'Antigo', nameKey: 'antigo', slug: 'antigo', opex: { provider: 'opencode', model: 'x/y', variant: null, enabledTools: [], enabledMcpServers: [], enabledSkills: [] } })
    const result = await exportRoutineAgents([String(valid._id), String(legacy._id)], 'local')
    expect(result.count).toBe(1)
    expect(result.skipped).toEqual([{ id: String(legacy._id), name: 'Antigo', reason: 'Escolha o provedor; Escolha o modelo' }])
    expect(fileOf(result.json).agents.map((agent) => agent.name)).toEqual(['Garimpeiro'])
    expect(holder.audit.filter((entry) => entry.acao === 'EXECUTAR').map((entry) => entry.entidadeId)).toEqual([String(valid._id)])
    await expect(exportRoutineAgents([String(legacy._id)], 'local')).rejects.toMatchObject({ status: 409, code: 'ROUTINE_EXPORT_INVALID' })
  })

  it('responde 409 sem agentes encontrados e para agente ainda sem nome', async () => {
    await expect(exportRoutineAgents(['0000000000000000000000ff'], 'local')).rejects.toMatchObject({ status: 409, code: 'ROUTINE_EXPORT_EMPTY' })
    const pending = seedAgent({ name: '', nameKey: 'pendente:1', slug: 'pendente-1' })
    await expect(exportRoutineAgents([String(pending._id)], 'local')).rejects.toMatchObject({ status: 409, code: 'ROUTINE_AGENT_NAME_PENDING' })
  })
})

describe('previewRoutineImport (OPE-257)', () => {
  it('mostra cada agente como Novo, Já existe ou Repetido, com o nome final e os avisos, sem gravar nada', async () => {
    const existing = seedAgent({ status: 'archived' })
    const exported = fileOf((await exportRoutineAgents([String(existing._id)], 'local')).json).agents[0]!
    const other: RoutineFileAgent = { name: 'Leitor', objective: 'Ler', engine: 'opex', opex: { provider: 'openai', model: 'gpt', enabledMcpServers: ['sumido'], enabledSkills: ['sumiu'] } }
    const before = holder.agents.docs.length
    const { items } = await previewRoutineImport({ agents: [exported, other, { ...exported, instructions: 'outra' }] })
    expect(holder.agents.docs).toHaveLength(before)
    expect(holder.startProvisioning).not.toHaveBeenCalled()
    expect(items[0]).toMatchObject({ status: 'exists', finalName: 'Garimpeiro 2', existing: { id: String(existing._id), archived: true }, changes: [], scheduledDisabled: 2, webhook: true })
    expect(items[1]).toMatchObject({ status: 'new', finalName: 'Leitor', model: 'openai/gpt' })
    expect(items[1]!.warnings).toEqual([
      'MCP "sumido" não existe neste Opex: sai da lista',
      'Skill do Agente Opex "sumiu" não existe neste Opex: instale em Integrações › Agentes › Agente Opex › Skills',
      'Provedor "OpenAI" não está configurado neste Opex',
    ])
    expect(items[2]).toMatchObject({ status: 'repeated', finalName: 'Garimpeiro 3', changes: ['instruções'] })
    expect(items[0]!.warnings).toEqual([])
  })

  it('confere o modelo do motor Opex no catálogo do destino: disponível, indisponível e catálogo não consultado', async () => {
    const agent = (name: string, provider: string, model: string): RoutineFileAgent => ({ name, objective: 'x', engine: 'opex', opex: { provider, model } })
    const { items } = await previewRoutineImport({ agents: [agent('Um', 'anthropic', 'claude'), agent('Dois', 'anthropic', 'sumido'), agent('Tres', 'gemini', 'gemini-pro'), agent('Quatro', 'anthropic', 'claude')] })
    expect(items[0]!.warnings).toEqual([])
    expect(items[1]!.warnings).toEqual(['Modelo "sumido" não está disponível em Anthropic neste Opex: escolha outro em Configurar antes de retomar'])
    expect(items[2]!.warnings).toEqual(['Não foi possível consultar os modelos de Gemini: o modelo "gemini-pro" não foi conferido'])
    // Uma consulta ao catálogo por provedor do arquivo.
    expect(holder.listAiModels.mock.calls.map((call) => call[0]).sort()).toEqual(['anthropic', 'gemini'])
  })

  it('um catálogo que não responde não segura a prévia: no prazo, a consulta é abortada e só aquele agente fica "não conferido"', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const agent = (name: string, provider: string, model: string): RoutineFileAgent => ({ name, objective: 'x', engine: 'opex', opex: { provider, model } })
      const pending = previewRoutineImport({ agents: [agent('Lento', 'deepseek', 'deepseek-chat'), agent('Ok', 'anthropic', 'claude')] })
      let done = false
      void pending.then(() => (done = true))
      await vi.advanceTimersByTimeAsync(PREVIEW_CATALOG_TIMEOUT_MS - 1)
      expect(done).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      const { items } = await pending
      expect(items[0]!.warnings).toEqual(['Não foi possível consultar os modelos de DeepSeek: o modelo "deepseek-chat" não foi conferido'])
      expect(items[1]!.warnings).toEqual([])
      const signal = (holder.listAiModels.mock.calls.find((call) => call[0] === 'deepseek')![1] as { signal: AbortSignal }).signal
      expect(signal.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('importRoutineAgents (OPE-257)', () => {
  const body = (agents: RoutineFileAgent[], names = agents.map((agent) => agent.name)) => ({ total: agents.length, exportedAt: '2026-12-04T13:13:00.000Z', items: agents.map((agent, key) => ({ key, name: names[key]!, agent })) })

  it('cria o agente pausado, com os agendados desligados, motor e limites do arquivo, MCPs resolvidos e segredos pendentes', async () => {
    const source = seedAgent()
    const exported = fileOf((await exportRoutineAgents([String(source._id)], 'local')).json).agents[0]!
    holder.audit = []
    const result = await importRoutineAgents(body([{ ...exported, secretNames: ['LINKEDIN_TOKEN'] }], ['Garimpeiro 2']), 'local')
    expect(result.failed).toEqual([])
    expect(result.created).toHaveLength(1)
    const created = await getRoutineAgent(result.created[0]!.id)
    expect(created).toMatchObject({ name: 'Garimpeiro 2', status: 'paused', engine: 'opex', confirmIrreversible: false, limits: source.limits, importedFrom: { name: 'Garimpeiro', manualWhilePaused: true }, missingSecrets: ['LINKEDIN_TOKEN'] })
    // OPE-267: agente salvo antes do campo ganha a entrega padrão (sob demanda).
    expect(created.opex).toEqual({ ...source.opex, toolLoading: 'dynamic' })
    expect(created.triggers).toEqual([{ ...triggers[0], enabled: false }, { ...triggers[1], enabled: false }, triggers[2]])
    expect(created.provisioning).toMatchObject({ status: 'pending', extras: [] })
    expect(holder.startProvisioning).toHaveBeenCalledWith(created.id, 'create', 'local')
    expect(holder.events).toContainEqual({ event: 'routine-agent-updated', payload: { id: created.id } })
    expect(holder.audit).toContainEqual(
      expect.objectContaining({
        acao: 'CRIAR',
        entidadeId: created.id,
        depois: expect.objectContaining({ evento: 'importar', origem: { arquivo: { quantidade: 1, exportedAt: '2026-12-04T13:13:00.000Z' }, item: 0, nomeNoArquivo: 'Garimpeiro' }, segredosPendentes: ['LINKEDIN_TOKEN'] }),
      }),
    )
    // O original não muda.
    expect(holder.agents.docs.find((row) => String(row._id) === String(source._id))!.name).toBe('Garimpeiro')
  })

  it('o MCP sem slug correspondente sai da lista', async () => {
    const result = await importRoutineAgents(body([{ name: 'Leitor', objective: 'Ler', engine: 'opex', opex: { provider: 'anthropic', model: 'c', enabledMcpServers: ['browser', 'sumido'] } }]), 'local')
    const created = await getRoutineAgent(result.created[0]!.id)
    expect(created.opex.enabledMcpServers).toEqual([String(holder.mcps.docs[0]!._id)])
  })

  it('reimportar não sobrescreve: nome já usado (corrida) responde 409 sem criar nada', async () => {
    seedAgent()
    const agent: RoutineFileAgent = { name: 'Garimpeiro', objective: 'x', engine: 'opencode', opencode: { model: 'm' } }
    await expect(importRoutineAgents(body([agent, { ...agent, name: 'Leitor' }], ['garimpeiro', 'Leitor']), 'local')).rejects.toMatchObject({ status: 409, code: 'ROUTINE_IMPORT_NAMES_CHANGED' })
    await expect(importRoutineAgents(body([agent, agent], ['Garimpeiro 2', 'garimpeiro 2']), 'local')).rejects.toMatchObject({ status: 409, code: 'ROUTINE_IMPORT_NAMES_CHANGED' })
    expect(holder.agents.docs).toHaveLength(1)
    const result = await importRoutineAgents(body([agent], ['Garimpeiro 2']), 'local')
    expect(result.created.map((item) => item.name)).toEqual(['Garimpeiro 2'])
    expect(holder.agents.docs).toHaveLength(2)
  })

  it('o importado pausado aceita "Executar agora" até a primeira mudança de status, como o clone', async () => {
    const result = await importRoutineAgents(body([{ name: 'Leitor', objective: 'Ler', engine: 'opencode', opencode: { model: 'm' } }]), 'local')
    const id = result.created[0]!.id
    holder.agents.docs.find((row) => String(row._id) === id)!.provisioning = { status: 'ok', error: null, at: new Date(), steps: {}, channels: [], extras: [], blocked: [], warnings: [] }
    expect(runDisabledReason(await getRoutineAgent(id))).toBeNull()
    await setRoutineAgentStatus(id, 'resume', 'local')
    await setRoutineAgentStatus(id, 'pause', 'local')
    const paused = await getRoutineAgent(id)
    expect(paused.importedFrom?.manualWhilePaused).toBe(false)
    expect(runDisabledReason(paused)).toBe('Retome o agente para executar')
  })
})
