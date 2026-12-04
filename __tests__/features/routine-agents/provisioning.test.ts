import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/features/engramind/server/instance', async () => (await import('../../helpers/engramind-instance')).instanceMock())
import { createFakeEngramind, type FakeEngramind } from '../../helpers/fake-engramind'
import { createFakeCollection, type FakeCollection } from '../../helpers/fake-collection'

/**
 * Subagente de provisionamento (OPE-130): agente `opex/rotineiro-<slug>` no Engramind, token cifrado no
 * documento, canais base e extras decididos pelo modelo — idempotente ("Tentar de novo" não duplica) e
 * "Reprovisionar" só acrescenta.
 */

const holder = vi.hoisted(() => ({
  fake: null as unknown as FakeEngramind,
  agents: null as unknown as FakeCollection,
  settings: null as unknown as FakeCollection,
  planner: '{"subscribe":[],"create":[]}',
  plannerCalls: 0,
  /** Respostas da identidade (D8), consumidas antes do `planner` dos canais. */
  identity: [] as string[],
  prompts: [] as string[],
  failTokens: false,
  hang: false,
  signals: [] as (AbortSignal | undefined)[],
}))

vi.mock('@/lib/db', () => ({ dbConnect: async () => undefined, recordAudit: async () => undefined, AcaoAuditoria: { EXECUTAR: 'EXECUTAR', ATUALIZAR: 'ATUALIZAR', CRIAR: 'CRIAR' } }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: async () => undefined }))
vi.mock('@/lib/db/models/RoutineAgent', () => ({
  get RoutineAgent() {
    return holder.agents
  },
  get RoutineAgentSettings() {
    return holder.settings
  },
}))
vi.mock('@/features/engramind/server/client', () => ({
  engramindCall: async (...args: Parameters<FakeEngramind['engramindCall']>) => {
    if (holder.failTokens && args[0] === 'POST' && args[1].path === '/v1/tokens') throw new Error('Engramind recusou o token')
    return holder.fake.engramindCall(...args)
  },
  engramindTarget: async () => ({ baseUrl: 'http://engramind', token: 'admin-token' }),
}))
vi.mock('@/features/engramind/server/shared', () => ({ AcaoAuditoria: { EXECUTAR: 'EXECUTAR' }, auditEngramind: async () => undefined, engramindLog: { warn: () => undefined, info: () => undefined } }))
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: async () => ({}) }))
vi.mock('@/features/engramind/server/memory-network', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/features/engramind/server/memory-network')>()
  return { ...original, ensureAppToken: async () => null }
})
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/stream', () => ({
  streamAi: async function* (input: { instructions: string; prompt: string; signal?: AbortSignal }) {
    holder.plannerCalls++
    if (holder.hang) {
      holder.signals.push(input.signal)
      await new Promise(() => undefined) // provedor que aceita e nunca responde
    }
    holder.prompts.push(input.prompt)
    const identity = input.instructions.includes('Gere a identidade')
    yield { type: 'delta', text: identity ? (holder.identity.shift() ?? '{}') : holder.planner }
  },
}))

import { PLANNER_TIMEOUT_MESSAGE, PLANNER_TIMEOUT_MS, provisionRoutineAgent, startProvisioning } from '@/features/routine-agents/server/provisioning'
import { isProvisioningInFlight } from '@/features/routine-agents/server/provisioning-registry'
import { decryptRoutineToken } from '@/features/routine-agents/server/engramind'
import { pendingRoutineNameKey, pendingRoutineSlug } from '@/features/routine-agents/slug'

const calls = (method: string, path: string) => holder.fake.state.calls.filter((call) => call.method === method && call.path === path)
const agentDoc = () => holder.agents.docs[0]!

beforeEach(() => {
  process.env.INTEGRATIONS_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64')
  holder.fake = createFakeEngramind()
  holder.fake.state.channels.set('opex', { slug: 'opex', archived_at: null })
  holder.fake.state.channels.set('vagas/empresa-x', { slug: 'vagas/empresa-x', archived_at: null })
  holder.agents = createFakeCollection()
  holder.settings = createFakeCollection()
  holder.settings.insert({ _id: 'default', provider: 'anthropic', model: 'claude', variant: null, agent: null })
  holder.planner = '{"subscribe":[{"channel":"vagas/empresa-x","reason":"vagas da empresa"}],"create":[{"slug":"curriculos/backend","name":"Currículos","reason":"modelos de currículo"}]}'
  holder.plannerCalls = 0
  holder.failTokens = false
  holder.hang = false
  holder.signals = []
  holder.identity = []
  holder.prompts = []
  holder.agents.insert({ name: 'Vagas', slug: 'vagas', objective: 'Candidatar-se', instructions: '', engine: 'opex', status: 'active', provisioning: { status: 'pending', steps: { agent: false, token: false, channels: false, extras: false, workdir: false }, channels: [], extras: [], warnings: [] }, engramindToken: null })
})

describe('provisionamento do agente rotineiro', () => {
  it('cadastra o agente, guarda o token cifrado, cria o canal próprio, assina os base e os extras do subagente', async () => {
    await provisionRoutineAgent(String(agentDoc()._id), 'create', 'local')
    const doc = agentDoc() as { provisioning: { status: string; extras: { channel: string; created: boolean; reason: string }[]; channels: string[] }; engramindToken: { prefix: string; secret: unknown } }
    expect(doc.provisioning.status).toBe('ok')
    expect(holder.fake.state.agents.has('opex/rotineiro-vagas')).toBe(true)
    expect(calls('POST', '/v1/agents').map((call) => (call.body as { name: string }).name)).toEqual(['Agente Vagas'])
    expect(decryptRoutineToken(doc.engramindToken as never)).toMatch(/^eng\./)
    expect(JSON.stringify(doc.engramindToken.secret)).not.toContain('segredo')
    expect(holder.fake.state.channels.has('agentes/rotineiros/vagas')).toBe(true)
    expect(holder.fake.state.channels.has('agentes/rotineiros/global')).toBe(true)
    expect(holder.fake.state.channels.has('curriculos/backend')).toBe(true)
    const subscribed = holder.fake.state.subscriptions.filter((item) => item.agent === 'opex/rotineiro-vagas').map((item) => item.target)
    expect(subscribed).toEqual(expect.arrayContaining(['opex', 'agentes/rotineiros/global', 'agentes/rotineiros/vagas', 'vagas/empresa-x', 'curriculos/backend']))
    expect(doc.provisioning.extras).toEqual([
      { channel: 'vagas/empresa-x', name: 'vagas/empresa-x', reason: 'vagas da empresa', created: false },
      { channel: 'curriculos/backend', name: 'Currículos', reason: 'modelos de currículo', created: true },
    ])
  })

  it('falha no token → "Provisionamento com erro"; "Tentar de novo" retoma sem duplicar agente nem canais', async () => {
    holder.failTokens = true
    await provisionRoutineAgent(String(agentDoc()._id), 'create', 'local')
    expect(agentDoc()).toMatchObject({ provisioning: { status: 'error', error: 'Engramind recusou o token', steps: { agent: true, token: false } } })
    holder.failTokens = false
    await provisionRoutineAgent(String(agentDoc()._id), 'retry', 'local')
    expect(agentDoc()).toMatchObject({ provisioning: { status: 'ok' } })
    expect(calls('POST', '/v1/agents').filter((call) => (call.body as { slug: string }).slug === 'rotineiro-vagas')).toHaveLength(1)
    // Retomar com tudo pronto não reemite o token nem chama o subagente de novo.
    const tokens = calls('POST', '/v1/tokens').length
    const planner = holder.plannerCalls
    await provisionRoutineAgent(String(agentDoc()._id), 'retry', 'local')
    expect(calls('POST', '/v1/tokens')).toHaveLength(tokens)
    expect(holder.plannerCalls).toBe(planner)
  })

  it('reprovisionar reavalia os extras e só acrescenta (nunca remove os base nem os antigos)', async () => {
    await provisionRoutineAgent(String(agentDoc()._id), 'create', 'local')
    holder.fake.state.channels.set('vagas/empresa-y', { slug: 'vagas/empresa-y', archived_at: null })
    holder.planner = '{"subscribe":[{"channel":"vagas/empresa-y","reason":"nova empresa"}],"create":[]}'
    await provisionRoutineAgent(String(agentDoc()._id), 'reprovision', 'local')
    const doc = agentDoc() as { provisioning: { extras: { channel: string }[]; channels: string[] } }
    expect(doc.provisioning.extras.map((item) => item.channel)).toEqual(['vagas/empresa-x', 'curriculos/backend', 'vagas/empresa-y'])
    expect(doc.provisioning.channels).toEqual(['opex', 'agentes/rotineiros/global', 'agentes/rotineiros/vagas'])
  })

  it('modelo que nunca responde: no teto o passo aborta, fica "com erro" acionável, libera o registro e "Tentar de novo" funciona', async () => {
    vi.useFakeTimers()
    try {
      holder.hang = true
      const id = String(agentDoc()._id)
      const running = startProvisioning(id, 'create', 'local')
      await vi.advanceTimersByTimeAsync(50)
      expect(isProvisioningInFlight(id)).toBe(true)
      await vi.advanceTimersByTimeAsync(PLANNER_TIMEOUT_MS + 1_000)
      await running
      expect(holder.signals[0]?.aborted).toBe(true)
      expect(agentDoc()).toMatchObject({ provisioning: { status: 'error', error: PLANNER_TIMEOUT_MESSAGE } })
      expect(isProvisioningInFlight(id)).toBe(false)
      holder.hang = false
      await startProvisioning(id, 'retry', 'local')
      expect(agentDoc()).toMatchObject({ provisioning: { status: 'ok' } })
    } finally {
      vi.useRealTimers()
    }
  })

  it('sem o modelo do provisionamento, fica com erro acionável', async () => {
    holder.settings.docs.length = 0
    await provisionRoutineAgent(String(agentDoc()._id), 'create', 'local')
    expect(agentDoc()).toMatchObject({ provisioning: { status: 'error', error: expect.stringContaining('Configure o modelo do provisionamento') } })
  })
})

describe('identidade gerada pelo subagente (critério aprovado OPE-130, D8)', () => {
  const pending = (overrides: Record<string, unknown> = {}) => {
    holder.agents.docs.length = 0
    const doc = holder.agents.insert({ name: '', slug: 'x', objective: '', instructions: 'Procurar vagas de backend remotas na Gupy e se candidatar', engine: 'opex', status: 'active', provisioning: { status: 'pending', steps: { identity: false, agent: false, token: false, channels: false, extras: false, workdir: false }, channels: [], extras: [], warnings: [] }, engramindToken: null, ...overrides })
    doc.slug = (overrides.slug as string) ?? pendingRoutineSlug(String(doc._id))
    doc.nameKey = pendingRoutineNameKey(String(doc._id))
    return doc
  }

  it('sem nome nem objetivo: gera os dois (só o papel), fixa o slug definitivo e cadastra o agente com "Agente <nome>"', async () => {
    const doc = pending()
    holder.identity = ['{"name":"Recrutador","objective":"Candidatar-se às vagas de backend remotas."}']
    await provisionRoutineAgent(String(doc._id), 'create', 'local')
    expect(agentDoc()).toMatchObject({ name: 'Recrutador', nameKey: 'recrutador', slug: 'recrutador', objective: 'Candidatar-se às vagas de backend remotas.', generated: { name: true, objective: true }, provisioning: { status: 'ok' } })
    expect(holder.fake.state.agents.has('opex/rotineiro-recrutador')).toBe(true)
    expect(holder.fake.state.channels.has('agentes/rotineiros/recrutador')).toBe(true)
    expect(holder.prompts[0]).toContain('Desenvolvedor')
  })

  it('nome preenchido pelo dono nunca é trocado: só o objetivo é gerado', async () => {
    const doc = pending({ name: 'Vagas', slug: 'vagas' })
    holder.identity = ['{"name":"Outro","objective":"Objetivo gerado."}']
    await provisionRoutineAgent(String(doc._id), 'create', 'local')
    expect(agentDoc()).toMatchObject({ name: 'Vagas', slug: 'vagas', objective: 'Objetivo gerado.', generated: { objective: true } })
    expect((agentDoc() as { generated: { name?: boolean } }).generated.name).toBeUndefined()
  })

  it('resposta recusada tenta uma vez de novo com o motivo; duas recusas → com erro acionável e "Tentar de novo" retoma', async () => {
    const doc = pending()
    holder.identity = ['{"name":"Agente Recrutador","objective":"x"}', '{"name":"Desenvolvedor","objective":"x"}']
    await provisionRoutineAgent(String(doc._id), 'create', 'local')
    expect(holder.prompts[1]).toContain('A resposta anterior foi recusada')
    expect(agentDoc()).toMatchObject({ name: '', provisioning: { status: 'error', error: expect.stringContaining('Não foi possível gerar o nome do agente') } })
    expect(holder.fake.state.agents.size).toBe(0)
    holder.identity = ['{"name":"Recrutador","objective":"Objetivo."}']
    await provisionRoutineAgent(String(doc._id), 'retry', 'local')
    expect(agentDoc()).toMatchObject({ name: 'Recrutador', slug: 'recrutador', provisioning: { status: 'ok' } })
  })

  it('modo identity (edição com o nome esvaziado): gera só o nome e não troca o slug nem os canais', async () => {
    await provisionRoutineAgent(String(agentDoc()._id), 'create', 'local')
    const agentsBefore = holder.fake.state.agents.size
    agentDoc().name = ''
    holder.identity = ['{"name":"Caçador"}']
    await provisionRoutineAgent(String(agentDoc()._id), 'identity', 'local')
    expect(agentDoc()).toMatchObject({ name: 'Caçador', slug: 'vagas', provisioning: { status: 'ok' } })
    expect(holder.fake.state.agents.size).toBe(agentsBefore)
  })
})

describe('provisionamento do clone (OPE-252, D2)', () => {
  const seedClone = () => {
    holder.agents.docs.splice(0)
    holder.fake.state.channels.set('pessoal', { slug: 'pessoal', archived_at: null })
    return holder.agents.insert({
      name: 'Vagas 2',
      slug: 'vagas-2',
      objective: 'Candidatar-se',
      instructions: '',
      engine: 'opex',
      status: 'paused',
      clonedFrom: { agentId: 'original', name: 'Vagas', secretNames: [], at: new Date() },
      provisioning: {
        status: 'pending',
        steps: { identity: false, agent: false, token: false, channels: false, extras: false, workdir: false },
        channels: [],
        extras: [
          { channel: 'vagas/empresa-x', name: 'Empresa X', reason: 'vagas da empresa', created: false },
          { channel: 'sumiu/canal', name: 'Sumiu', reason: 'antigo', created: false },
          { channel: 'pessoal', name: 'Pessoal', reason: 'bloqueado depois', created: false },
        ],
        blocked: [{ channel: 'pessoal', name: 'Pessoal', at: new Date() }],
        warnings: [],
      },
      engramindToken: null,
    })
  }
  const subscribed = () => holder.fake.state.subscriptions.filter((item) => item.agent === 'opex/rotineiro-vagas-2').map((item) => item.target)

  it('assina os extras do original sem chamar o subagente; o sumido vira aviso e o bloqueado nunca é assinado', async () => {
    const doc = seedClone()
    await provisionRoutineAgent(String(doc._id), 'create', 'local')
    const after = agentDoc() as { provisioning: { status: string; extras: { channel: string }[]; warnings: string[]; blocked: { channel: string }[] } }
    expect(after.provisioning.status).toBe('ok')
    expect(holder.plannerCalls).toBe(0)
    expect(holder.fake.state.channels.has('agentes/rotineiros/vagas-2')).toBe(true)
    expect(subscribed()).toEqual(expect.arrayContaining(['opex', 'agentes/rotineiros/global', 'agentes/rotineiros/vagas-2', 'vagas/empresa-x']))
    expect(subscribed()).not.toContain('pessoal')
    expect(subscribed()).not.toContain('sumiu/canal')
    expect(holder.fake.state.channels.has('sumiu/canal')).toBe(false)
    expect(after.provisioning.extras.map((item) => item.channel)).toEqual(['vagas/empresa-x'])
    expect(after.provisioning.blocked.map((item) => item.channel)).toEqual(['pessoal'])
    expect(after.provisioning.warnings).toEqual(expect.arrayContaining([expect.stringContaining('sumiu/canal')]))
  })

  it('"Tentar de novo" depois de uma falha não duplica as assinaturas; "Reprovisionar" chama o subagente', async () => {
    const doc = seedClone()
    holder.failTokens = true
    await provisionRoutineAgent(String(doc._id), 'create', 'local')
    expect(agentDoc()).toMatchObject({ provisioning: { status: 'error' } })
    holder.failTokens = false
    await provisionRoutineAgent(String(doc._id), 'retry', 'local')
    await provisionRoutineAgent(String(doc._id), 'retry', 'local')
    expect(subscribed().filter((target) => target === 'vagas/empresa-x')).toHaveLength(1)
    expect(holder.plannerCalls).toBe(0)
    holder.planner = '{"subscribe":[],"create":[]}'
    await provisionRoutineAgent(String(doc._id), 'reprovision', 'local')
    expect(holder.plannerCalls).toBe(1)
    expect(agentDoc()).toMatchObject({ provisioning: { status: 'ok' } })
  })
})
