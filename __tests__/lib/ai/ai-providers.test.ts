import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  config: {} as Record<string, Record<string, unknown>>,
  fetch: vi.fn(),
}))

vi.mock("@nandobfer/integracoes/modules/server/config", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nandobfer/integracoes/modules/server/config')>()),
  getIntegrationConfig: vi.fn(async (id: string) => mocks.config[id] ?? {}),
}))(importOriginal)) as Record<string, unknown>), }))
// Provedores por API key leem a chave ATIVA do chaveiro (OPE-155): o documento é montado a partir do `apiKey`.
vi.mock("@nandobfer/integracoes/modules/server/store", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({
  loadStoredIntegration: vi.fn(async (id: string) => {
    const apiKey = mocks.config[id]?.apiKey
    if (typeof apiKey !== 'string') return null
    const now = new Date()
    return { integrationId: id, publicValues: {}, secretValues: {}, apiKeys: [{ id: 'key_ativa', name: 'Principal', secret: encryptSecret(apiKey), createdAt: now, updatedAt: now }], activeApiKeyId: 'key_ativa' }
  }),
  invalidateStoredIntegrations: vi.fn(),
}))(importOriginal)) as Record<string, unknown>), }))

import { randomBytes } from 'crypto'
import { encryptSecret } from '@/lib/crypto/secretBox'
process.env.INTEGRATIONS_ENCRYPTION_KEY = randomBytes(32).toString('base64')
vi.mock("@nandobfer/integracoes/modules/server/debug", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({
  integrationDebug: () => ({}),
  debugFetch: (_dbg: unknown, _label: string, url: string, init: RequestInit) => mocks.fetch(url, init),
}))(importOriginal)) as Record<string, unknown>), }))

import { getOpencodeInfo, listOpencodeAgents, listOpencodeModels } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode"
import { listGeminiModels } from "@nandobfer/integracoes/modules/integrations/ia/ai/gemini"
import { listJevModels } from "@nandobfer/integracoes/modules/integrations/ia/ai/jev"
import { listAnthropicModels } from "@nandobfer/integracoes/modules/integrations/ia/ai/anthropic"
import { listOpenaiModels } from "@nandobfer/integracoes/modules/integrations/ia/ai/openai"
import { listDeepseekModels } from "@nandobfer/integracoes/modules/integrations/ia/ai/deepseek"
import { AI_PROVIDERS, AI_TEXT_PROVIDER_IDS } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.config = {
    ai_opencode: { baseUrl: 'http://opencode:4096/', password: 'segredo' },
    ai_gemini: { apiKey: 'chave' },
    ai_jev: { apiKey: 'chave-jev' },
    ai_anthropic: { apiKey: 'chave-anthropic' },
    ai_openai: { apiKey: 'chave-openai' },
    ai_deepseek: { apiKey: 'chave-deepseek' },
  }
})

describe('OpenCode', () => {
  it('lista modelos habilitados como provedor/modelo, com variantes e marca os gratuitos', async () => {
    mocks.fetch.mockResolvedValue(
      json({
        data: [
          { id: 'claude-haiku', providerID: 'anthropic', name: 'Claude Haiku', variants: [{ id: 'low' }, { id: 'high' }], cost: [{ input: 0.1, output: 0.5 }], limit: { context: 200000 } },
          { id: 'big-pickle', providerID: 'opencode', name: 'Big Pickle', cost: [{ input: 0, output: 0 }] },
          { id: 'desligado', providerID: 'openai', enabled: false },
          { id: 'antigo', providerID: 'openai', status: 'deprecated' },
        ],
      }),
    )
    const models = await listOpencodeModels()
    expect(models.map((model) => model.id)).toEqual(['anthropic/claude-haiku', 'opencode/big-pickle'])
    expect(models[0]).toMatchObject({ variants: ['low', 'high'], contextWindow: 200000, free: false, group: 'anthropic' })
    expect(models[1]?.free).toBe(true)

    const [url, init] = mocks.fetch.mock.calls[0]!
    expect(url).toBe('http://opencode:4096/api/model')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('opencode:segredo').toString('base64')}`)
  })

  it('com diretório configurado, consulta o catálogo daquele local', async () => {
    mocks.config.ai_opencode!.directory = '/home/eu/ia'
    mocks.fetch.mockResolvedValue(json({ data: [] }))
    await listOpencodeModels()
    expect(mocks.fetch.mock.calls[0]![0]).toBe('http://opencode:4096/api/model?location[directory]=%2Fhome%2Feu%2Fia')
  })

  it('diretório configurado que não existe na máquina do OpenCode vira mensagem acionável', async () => {
    mocks.config.ai_opencode!.directory = '/home/burgos/opex'
    mocks.fetch.mockResolvedValue(json({}, 404))
    await expect(listOpencodeModels()).rejects.toThrow(
      'O OpenCode respondeu HTTP 404 em /api/model: confira se o diretório das sessões existe na máquina do OpenCode ("/home/burgos/opex")',
    )
  })

  it('agentes: só os primários e visíveis', async () => {
    mocks.fetch.mockResolvedValue(
      json({
        data: [
          { id: 'build', name: 'Build', mode: 'primary', description: 'Padrão' },
          { id: 'general', mode: 'subagent' },
          { id: 'interno', mode: 'primary', hidden: true },
        ],
      }),
    )
    expect(await listOpencodeAgents()).toEqual([{ id: 'build', name: 'Build', description: 'Padrão' }])
  })

  it('senha recusada e servidor 1.x viram mensagens acionáveis', async () => {
    mocks.fetch.mockResolvedValueOnce(json({}, 401))
    await expect(listOpencodeModels()).rejects.toThrow('O OpenCode recusou a senha (HTTP 401)')

    mocks.fetch.mockResolvedValueOnce(json({ version: '1.4.0' }))
    await expect(getOpencodeInfo()).rejects.toThrow('Versão do OpenCode incompatível (1.4.0)')
  })

  it('sem URL configurada, não chama a rede', async () => {
    mocks.config.ai_opencode = {}
    await expect(listOpencodeModels()).rejects.toThrow('OpenCode sem URL do servidor')
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
})

describe('Gemini', () => {
  it('lista só modelos de texto, sem o prefixo models/, com níveis de thinking quando suportado', async () => {
    mocks.fetch.mockResolvedValue(
      json({
        models: [
          { name: 'models/gemini-3-flash', displayName: 'Gemini 3 Flash', supportedGenerationMethods: ['generateContent'], thinking: true, inputTokenLimit: 1048576 },
          { name: 'models/gemini-2.0-flash-lite', displayName: 'Gemini 2.0 Flash-Lite', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
          { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
        ],
      }),
    )
    const models = await listGeminiModels()
    expect(models.map((model) => model.id)).toEqual(['gemini-3-flash', 'gemini-2.0-flash-lite'])
    expect(models[0]).toMatchObject({ name: 'Gemini 3 Flash', variants: ['low', 'medium', 'high'], contextWindow: 1048576 })
    expect(models[1]?.variants).toEqual([])
    expect((mocks.fetch.mock.calls[0]![1].headers as Record<string, string>)['x-goog-api-key']).toBe('chave')
  })

  it('API key recusada vira mensagem em pt-BR; sem chave nem chama a rede', async () => {
    mocks.fetch.mockResolvedValueOnce(json({}, 403))
    await expect(listGeminiModels()).rejects.toThrow('O Gemini recusou a API key (HTTP 403)')

    mocks.config.ai_gemini = {}
    mocks.fetch.mockClear()
    await expect(listGeminiModels()).rejects.toThrow('Gemini sem chave de API ativa')
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
})

describe('Anthropic', () => {
  it('pagina os modelos, do mais novo ao mais antigo, com níveis de raciocínio só nos que raciocinam', async () => {
    mocks.fetch
      .mockResolvedValueOnce(json({ data: [{ id: 'claude-3-5-haiku-20241022', display_name: 'Claude Haiku 3.5', created_at: '2024-10-22T00:00:00Z' }], has_more: true, last_id: 'claude-3-5-haiku-20241022' }))
      .mockResolvedValueOnce(json({ data: [{ id: 'claude-sonnet-4-5', display_name: 'Claude Sonnet 4.5', created_at: '2025-09-29T00:00:00Z', max_input_tokens: 200000 }], has_more: false }))
    const models = await listAnthropicModels()
    expect(models.map((model) => model.id)).toEqual(['claude-sonnet-4-5', 'claude-3-5-haiku-20241022'])
    expect(models[0]).toMatchObject({ name: 'Claude Sonnet 4.5', variants: ['low', 'medium', 'high'], contextWindow: 200000 })
    expect(models[1]?.variants).toEqual([])

    const [firstUrl, init] = mocks.fetch.mock.calls[0]!
    expect(firstUrl).toBe('https://api.anthropic.com/v1/models?limit=1000')
    expect(init.headers).toMatchObject({ 'x-api-key': 'chave-anthropic', 'anthropic-version': '2023-06-01' })
    expect(mocks.fetch.mock.calls[1]![0]).toBe('https://api.anthropic.com/v1/models?limit=1000&after_id=claude-3-5-haiku-20241022')
  })

  it('API key recusada vira mensagem em pt-BR; sem chave nem chama a rede', async () => {
    mocks.fetch.mockResolvedValueOnce(json({}, 401))
    await expect(listAnthropicModels()).rejects.toThrow('A Anthropic recusou a API key (HTTP 401)')

    mocks.config.ai_anthropic = {}
    mocks.fetch.mockClear()
    await expect(listAnthropicModels()).rejects.toThrow('Anthropic sem chave de API ativa')
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
})

describe('OpenAI', () => {
  it('só modelos de texto, mais novos primeiro, com esforço de raciocínio na série o e no GPT-5+', async () => {
    mocks.fetch.mockResolvedValue(
      json({
        data: [
          { id: 'gpt-4o', created: 100 },
          { id: 'gpt-5', created: 300 },
          { id: 'o3', created: 200 },
          { id: 'gpt-5-chat-latest', created: 250 },
          { id: 'text-embedding-3-large', created: 400 },
          { id: 'gpt-4o-realtime-preview', created: 400 },
          { id: 'gpt-image-1', created: 400 },
          { id: 'whisper-1', created: 400 },
        ],
      }),
    )
    const models = await listOpenaiModels()
    expect(models.map((model) => model.id)).toEqual(['gpt-5', 'gpt-5-chat-latest', 'o3', 'gpt-4o'])
    expect(models.map((model) => model.variants.length > 0)).toEqual([true, false, true, false])
    const [url, init] = mocks.fetch.mock.calls[0]!
    expect(url).toBe('https://api.openai.com/v1/models')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer chave-openai')
  })

  it('API key recusada vira mensagem em pt-BR; sem chave nem chama a rede', async () => {
    mocks.fetch.mockResolvedValueOnce(json({}, 401))
    await expect(listOpenaiModels()).rejects.toThrow('A OpenAI recusou a API key (HTTP 401)')

    mocks.config.ai_openai = {}
    mocks.fetch.mockClear()
    await expect(listOpenaiModels()).rejects.toThrow('OpenAI sem chave de API ativa')
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
})

describe('DeepSeek', () => {
  it('lista os modelos; o alias deepseek-chat não tem raciocínio', async () => {
    mocks.fetch.mockResolvedValue(json({ data: [{ id: 'deepseek-reasoner' }, { id: 'deepseek-chat' }] }))
    const models = await listDeepseekModels()
    expect(models.map((model) => [model.id, model.variants.length])).toEqual([
      ['deepseek-chat', 0],
      ['deepseek-reasoner', 3],
    ])
    const [url, init] = mocks.fetch.mock.calls[0]!
    expect(url).toBe('https://api.deepseek.com/models')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer chave-deepseek')
  })

  it('API key recusada vira mensagem em pt-BR; sem chave nem chama a rede', async () => {
    mocks.fetch.mockResolvedValueOnce(json({}, 403))
    await expect(listDeepseekModels()).rejects.toThrow('A DeepSeek recusou a API key (HTTP 403)')

    mocks.config.ai_deepseek = {}
    mocks.fetch.mockClear()
    await expect(listDeepseekModels()).rejects.toThrow('DeepSeek sem chave de API ativa')
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
})

describe('JEV', () => {
  it('lista os modelos/aliases e envia a API key como Bearer', async () => {
    mocks.fetch.mockResolvedValue(
      json({
        models: [
          { name: 'jev-latest', description: 'Mais recente', release_date: '2026-01-01' },
          { name: 'jev-preview', description: 'Prévia', release_date: '2026-01-01' },
        ],
      }),
    )
    const models = await listJevModels()
    expect(models.map((model) => model.id)).toEqual(['jev-latest', 'jev-preview'])
    // OPE-268: modelo de decisão, com os limites da tabela de decisão (64 mil tokens por requisição, 32 mil por pergunta).
    expect(models[0]).toMatchObject({ name: 'jev-latest', variants: [], contextWindow: 32000, free: false, modality: 'decision', decision: { maxInputTokens: 64000, maxQuestionTokens: 32000 } })

    const [url, init] = mocks.fetch.mock.calls[0]!
    expect(url).toBe('https://api.typesafe.ai/v1/models')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer chave-jev')
  })

  it('API key recusada vira mensagem em pt-BR; sem chave nem chama a rede', async () => {
    mocks.fetch.mockResolvedValueOnce(json({}, 401))
    await expect(listJevModels()).rejects.toThrow('O JEV recusou a API key (HTTP 401)')

    mocks.config.ai_jev = {}
    mocks.fetch.mockClear()
    await expect(listJevModels()).rejects.toThrow('JEV sem chave de API ativa')
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
})

describe('capacidade dos provedores', () => {
  it('só os provedores de texto são oferecidos às features de texto (o JEV fica de fora)', () => {
    expect([...AI_TEXT_PROVIDER_IDS]).toEqual(AI_PROVIDERS.filter((provider) => provider.supportsTextGeneration).map((provider) => provider.id))
    expect(AI_TEXT_PROVIDER_IDS).not.toContain('jev')
    expect(AI_PROVIDERS.map((provider) => provider.id)).toContain('jev')
  })

  it('OpenCode Go: provedor de texto por API, com amostragem e sem agente (separado do OpenCode de sessão)', () => {
    expect(AI_TEXT_PROVIDER_IDS).toContain('opencode-go')
    expect(AI_PROVIDERS.find((provider) => provider.id === 'opencode-go')).toMatchObject({
      integrationId: 'ai_opencode_go',
      name: 'OpenCode Go',
      supportsTextGeneration: true,
      supportsSampling: true,
      supportsAgent: false,
    })
  })

  it('Command Code (OPE-190): provedor de texto por API, com chaveiro, Agente Opex, consumo e Redator do Engramind, sem agente', async () => {
    const { AI_API_KEY_PROVIDER_IDS, feedsEngramind } = await import('@/features/ai/api-keys').then(async (opex) => ({ ...(await import('@nandobfer/integracoes/modules/integrations/ia/features/ai/api-keys')), ...opex }))
    const { OPEX_PROVIDER_IDS } = await import('@/features/opex-agent/constants')
    const { ROUTINE_OPEX_PROVIDER_IDS } = await import('@/features/routine-agents/schemas')
    const { USAGE_PROVIDER_IDS, usageProviderReportsCost } = await import('@nandobfer/integracoes/modules/integrations/ia/features/ai/provider-usage')
    const { AI_PROVIDER_TAB_IDS } = await import('@/features/ai/constants')
    expect(AI_TEXT_PROVIDER_IDS).toContain('command-code')
    expect(AI_PROVIDERS.find((provider) => provider.id === 'command-code')).toMatchObject({ integrationId: 'ai_command_code', name: 'Command Code', supportsTextGeneration: true, supportsSampling: true, supportsAgent: false })
    expect(AI_API_KEY_PROVIDER_IDS).toContain('command-code')
    expect(feedsEngramind('command-code')).toBe(true)
    expect(feedsEngramind('jev')).toBe(false)
    expect(OPEX_PROVIDER_IDS).toContain('command-code')
    expect(ROUTINE_OPEX_PROVIDER_IDS).toContain('command-code')
    expect(USAGE_PROVIDER_IDS).toContain('command-code')
    expect(usageProviderReportsCost('command-code')).toBe(false)
    expect(AI_PROVIDER_TAB_IDS['command-code']).toEqual(['configuracao', 'modelos', 'consumo'])
  })

  it('Anthropic, OpenAI e DeepSeek são provedores de texto com amostragem e sem agente', () => {
    for (const id of ['anthropic', 'openai', 'deepseek'] as const) {
      expect(AI_TEXT_PROVIDER_IDS).toContain(id)
      expect(AI_PROVIDERS.find((provider) => provider.id === id)).toMatchObject({ integrationId: `ai_${id}`, supportsSampling: true, supportsAgent: false })
    }
  })
})
