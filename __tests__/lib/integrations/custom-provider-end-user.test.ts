import { createHash } from 'node:crypto'
import { inspect } from 'node:util'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateText, streamText } from 'ai'

/**
 * Ponta a ponta do identificador do usuário final (OPE-251): o runtime real do Opex registra o gancho na biblioteca real,
 * a geração real de um provedor customizado monta o corpo, e só a requisição HTTP é interceptada. No Opex o usuário final
 * é a instância: o corpo leva o SHA-256 do UUID gravado em `instance_identity`.
 */

const db = vi.hoisted(() => ({
  providers: [] as Record<string, unknown>[],
  banks: new Map<string, Map<string, { _id: string; endUserId: string }>>(),
  current: 'opex',
}))

const bank = () => {
  let found = db.banks.get(db.current)
  if (!found) db.banks.set(db.current, (found = new Map()))
  return found
}

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(async () => undefined), recordAudit: vi.fn(async () => undefined) }))

vi.mock('@nandobfer/integracoes/modules/integrations/ia/custom/model', () => ({
  AiCustomProvider: {
    find: () => ({ sort: () => ({ lean: async () => db.providers.map((doc) => ({ ...doc })) }) }),
    findOne: ({ slug }: { slug: string }) => ({ lean: async () => db.providers.find((doc) => doc.slug === slug) ?? null }),
    updateOne: async () => undefined,
  },
}))

vi.mock('@/lib/db/models/InstanceIdentity', () => ({
  INSTANCE_IDENTITY_ID: 'instance',
  InstanceIdentity: {
    findOneAndUpdate: (filter: { _id: string }, update: { $setOnInsert: { endUserId: string } }) => ({
      lean: async () => {
        if (!bank().has(filter._id)) bank().set(filter._id, { _id: filter._id, endUserId: update.$setOnInsert.endUserId })
        return bank().get(filter._id)!
      },
    }),
    findOne: (filter: { _id: string }) => ({ lean: async () => bank().get(filter._id) ?? null }),
  },
}))

import '@/lib/integrations/runtime'
import { describeAiError, prepareModel } from '@nandobfer/integracoes/modules/integrations/ia/ai/stream'
import { invalidateCustomProviders } from '@nandobfer/integracoes/modules/integrations/ia/custom/server'
import { resetInstanceEndUserIdCache } from '@/lib/instance-identity'

const now = new Date('2026-12-03T12:00:00Z')
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

function setProvider(endUserId: { enabled: boolean; field: string }) {
  db.providers = [{ slug: 'kado', name: 'Kado', baseUrl: 'https://api.kado.so/v1', manualModels: [{ id: 'kado' }], endUserId, extraBodyJson: null, createdAt: now, updatedAt: now }]
  invalidateCustomProviders()
}

function mockCompletions() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ id: 'c1', object: 'chat.completion', created: 1, model: 'kado', choices: [{ index: 0, message: { role: 'assistant', content: 'oi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } }),
  )
}

function bodyOf(fetchMock: ReturnType<typeof mockCompletions>, call: number): Record<string, unknown> {
  const [url, init] = fetchMock.mock.calls[call]!
  expect(String(url)).toBe('https://api.kado.so/v1/chat/completions')
  return JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>
}

async function generate(session: string) {
  const prepared = await prepareModel({ provider: 'custom-kado', model: 'kado', session })
  await generateText({ model: prepared.model, prompt: 'olá' })
}

beforeEach(() => {
  vi.restoreAllMocks()
  db.banks.clear()
  db.current = 'opex'
  resetInstanceEndUserIdCache()
})

describe('provedor customizado no Opex: identificador do usuário final', () => {
  it('duas sessões enviam o mesmo SHA-256 do UUID da instância', async () => {
    setProvider({ enabled: true, field: 'safety_identifier' })
    const fetchMock = mockCompletions()
    await generate('sessao-1')
    await generate('sessao-2')
    const instanceId = bank().get('instance')!.endUserId
    expect(instanceId).toMatch(/^[0-9a-f-]{36}$/)
    expect(bodyOf(fetchMock, 0).safety_identifier).toBe(sha256(instanceId))
    expect(bodyOf(fetchMock, 1).safety_identifier).toBe(sha256(instanceId))
    expect(JSON.stringify(bodyOf(fetchMock, 0))).not.toContain(instanceId)
  })

  it('outra instância (outro banco) envia outro valor', async () => {
    setProvider({ enabled: true, field: 'safety_identifier' })
    const fetchMock = mockCompletions()
    await generate('sessao-1')
    resetInstanceEndUserIdCache()
    db.current = 'opex-alfredo'
    await generate('sessao-1')
    expect(bodyOf(fetchMock, 1).safety_identifier).not.toBe(bodyOf(fetchMock, 0).safety_identifier)
    expect(bodyOf(fetchMock, 1).safety_identifier).toBe(sha256(bank().get('instance')!.endUserId))
  })

  it('recusa que ecoa o hash (mensagem e cabeçalho), o IP e um extra numérico (mensagem e Retry-After-Ms): o log do streamText e o erro entregue ao chat não os carregam', async () => {
    setProvider({ enabled: true, field: 'safety_identifier' })
    db.providers[0]!.extraBodyJson = JSON.stringify({ metadata: { user_ip: '203.0.113.9', tenant_id: 987654 } })
    invalidateCustomProviders()
    // Primeiro gera para conhecer o hash da instância; depois o provedor recusa ecoando os valores.
    const fetchMock = mockCompletions()
    await generate('sessao-1')
    const hash = bodyOf(fetchMock, 0).safety_identifier as string
    fetchMock.mockImplementation(async () =>
      Response.json({ error: { message: `safety_identifier ${hash} inválido para user_ip 203.0.113.9 e tenant 987654` } }, { status: 400, headers: { 'x-debug-safety-identifier': hash, 'retry-after-ms': '987654' } }),
    )
    const leaks = (value: unknown) => {
      const text = inspect(value, { depth: 10 })
      return [hash, '203.0.113.9', '987654'].some((secret) => text.includes(secret))
    }
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const prepared = await prepareModel({ provider: 'custom-kado', model: 'kado', session: 'sessao-2' })
    // Como o runner do Agente Opex e o motor Opex dos rotineiros: streamText sem onError.
    let delivered = ''
    for await (const part of streamText({ model: prepared.model, prompt: 'olá', maxRetries: 0 }).fullStream) {
      if (part.type === 'error') delivered = describeAiError(part.error, 'custom-kado', 'kado')
    }
    expect(delivered).toBe('Kado recusou a geração (HTTP 400).')
    expect(leaks(delivered)).toBe(false)
    expect(consoleError).toHaveBeenCalled()
    expect(leaks(consoleError.mock.calls)).toBe(false)
  })

  it('com a opção desligada, o corpo vai sem o campo', async () => {
    setProvider({ enabled: false, field: 'safety_identifier' })
    const fetchMock = mockCompletions()
    await generate('sessao-1')
    expect(bodyOf(fetchMock, 0)).not.toHaveProperty('safety_identifier')
    expect(db.banks.size).toBe(0)
  })
})
