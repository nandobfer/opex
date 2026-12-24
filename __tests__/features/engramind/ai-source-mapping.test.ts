import { describe, expect, it } from 'vitest'

/** "IA do Opex": provedor do Opex → chaves do Engramind (URL implícita), origem derivada e schemas sem URL. */

import { DEEPSEEK_API_URL, OPENAI_API_URL } from "@nandobfer/integracoes/modules/integrations/ia/ai/endpoints"
import { deriveOrigin, embeddingProviderOf, embeddingSettingsOf, opexKeyProviderOf, redatorProviderOf, redatorSettingsOf, type AiSourceSnapshot } from "@/features/engramind/ai-source"
import { z } from 'zod'
import { applyAiSourceSchema, applyAiSourceToolSchema, embeddingSourceSchema, redatorSourceSchema } from "@/features/engramind/schemas/ai-source"

describe('mapeamento do Redator', () => {
  it.each([
    ['gemini', 'gemini', null],
    ['anthropic', 'anthropic', null],
    ['openai', 'openai_compatible', OPENAI_API_URL],
    ['deepseek', 'openai_compatible', DEEPSEEK_API_URL],
    ['opencode-go', 'opencode_go', null],
    ['command-code', 'command_code', null],
  ] as const)('%s → %s com a URL do provedor', (provider, engramind, url) => {
    const settings = redatorSettingsOf({ provider, model: 'm1', fallbackModels: ['m2'], temperature: null, variant: 'low' })
    expect(settings).toEqual({ 'redator.provider': engramind, 'redator.model': 'm1', 'redator.base_url': url, 'redator.fallback_models': ['m2'], 'redator.temperature': null, 'redator.reasoning_effort': 'low' })
    expect(redatorProviderOf(settings)).toBe(provider)
  })

  it('configuração própria do Engramind (outra URL) não corresponde a provedor do Opex', () => {
    expect(redatorProviderOf({ 'redator.provider': 'openai_compatible', 'redator.base_url': 'https://openrouter.ai/api/v1' })).toBeNull()
  })
})

describe('mapeamento do embedding', () => {
  it('local e desligado não usam URL; OpenAI vai como openai_compatible com a URL oficial', () => {
    expect(embeddingSettingsOf({ provider: 'local', model: 'multilingual-e5-small', dimensions: 512 })).toEqual({ 'embedding.provider': 'local', 'embedding.base_url': null, 'embedding.dimensions': null, 'embedding.model': 'multilingual-e5-small' })
    expect(embeddingSettingsOf({ provider: 'off', model: null, dimensions: null })).toEqual({ 'embedding.provider': 'off', 'embedding.base_url': null, 'embedding.dimensions': null })
    const openai = embeddingSettingsOf({ provider: 'openai', model: 'text-embedding-3-small', dimensions: 512 })
    expect(openai).toMatchObject({ 'embedding.provider': 'openai_compatible', 'embedding.base_url': OPENAI_API_URL, 'embedding.dimensions': 512 })
    expect(embeddingProviderOf(openai)).toBe('openai')
    expect(embeddingProviderOf({ 'embedding.provider': 'ollama', 'embedding.base_url': 'http://127.0.0.1:11434' })).toBeNull()
  })

  it('integração do Opex → provedor da chave', () => {
    expect(opexKeyProviderOf('ai_openai')).toBe('openai')
    expect(opexKeyProviderOf('ai_opencode_go')).toBe('opencode-go')
    expect(opexKeyProviderOf('ai_opencode')).toBeNull()
  })
})

describe('origem derivada do valor em uso', () => {
  const snapshot: AiSourceSnapshot = { provider: 'openai', model: 'gpt-4o', fallbackModels: [], dimensions: null, syncedAt: '2026-10-31T12:00:00.000Z', syncError: null, appliedAt: '2026-10-31T12:00:00.000Z' }
  const current = redatorSettingsOf({ provider: 'openai', model: 'gpt-4o', fallbackModels: [], temperature: null, variant: null })

  it('bate com o snapshot e a chave não mudou depois → opex', () => {
    expect(deriveOrigin('redator', current, snapshot, '2026-10-31T12:00:01.000Z')).toBe('opex')
  })

  it('modelo trocado por fora (ferramenta/CLI) → engramind', () => {
    expect(deriveOrigin('redator', { ...current, 'redator.model': 'gpt-4o-mini' }, snapshot, null)).toBe('engramind')
  })

  it('chave gravada à mão depois da última cópia → engramind', () => {
    expect(deriveOrigin('redator', current, snapshot, '2026-10-31T13:00:00.000Z')).toBe('engramind')
  })

  it('temperatura mudada por fora → engramind; snapshot antigo sem temperatura com o padrão vazio continua opex', () => {
    expect(deriveOrigin('redator', { ...current, 'redator.temperature': 0.7 }, snapshot, null)).toBe('engramind')
    expect(deriveOrigin('redator', current, snapshot, null)).toBe('opex')
    const withTemperature: AiSourceSnapshot = { ...snapshot, temperature: 0.3 }
    expect(deriveOrigin('redator', { ...current, 'redator.temperature': 0.3 }, withTemperature, null)).toBe('opex')
  })

  it('raciocínio mudado por fora → engramind; Engramind sem a chave e snapshot antigo continuam opex', () => {
    expect(deriveOrigin('redator', { ...current, 'redator.reasoning_effort': 'high' }, snapshot, null)).toBe('engramind')
    expect(deriveOrigin('redator', { ...current, 'redator.reasoning_effort': undefined }, snapshot, null)).toBe('opex')
  })

  it('sem snapshot → none', () => {
    expect(deriveOrigin('redator', current, null, null)).toBe('none')
  })
})

describe('schemas', () => {
  it('até 5 reservas, sem repetir e sem o principal', () => {
    expect(redatorSourceSchema.safeParse({ provider: 'openai', model: 'a', fallbackModels: ['b', 'c', 'd', 'e', 'f'] }).success).toBe(true)
    expect(redatorSourceSchema.safeParse({ provider: 'openai', model: 'a', fallbackModels: ['b', 'c', 'd', 'e', 'f', 'g'] }).success).toBe(false)
    expect(redatorSourceSchema.safeParse({ provider: 'openai', model: 'a', fallbackModels: ['a'] }).success).toBe(false)
    expect(redatorSourceSchema.safeParse({ provider: 'openai', model: 'a', fallbackModels: ['b', 'b'] }).success).toBe(false)
  })

  it('temperatura de 0 a 2, vazia = null (padrão do modelo)', () => {
    expect(redatorSourceSchema.parse({ provider: 'anthropic', model: 'claude' }).temperature).toBeNull()
    expect(redatorSourceSchema.parse({ provider: 'anthropic', model: 'claude', temperature: 0 }).temperature).toBe(0)
    expect(redatorSourceSchema.parse({ provider: 'anthropic', model: 'claude', temperature: 2 }).temperature).toBe(2)
    expect(redatorSourceSchema.safeParse({ provider: 'anthropic', model: 'claude', temperature: -0.1 }).success).toBe(false)
    expect(redatorSourceSchema.safeParse({ provider: 'anthropic', model: 'claude', temperature: 2.1 }).error?.issues[0]?.message).toBe('Máximo 2')
  })

  it('nenhum schema aceita URL nem OpenCode', () => {
    expect(redatorSourceSchema.safeParse({ provider: 'openai', model: 'a', baseUrl: 'https://x' }).success).toBe(false)
    expect(embeddingSourceSchema.safeParse({ provider: 'openai', model: 'a', base_url: 'https://x' }).success).toBe(false)
    expect(redatorSourceSchema.safeParse({ provider: 'opencode', model: 'a' }).success).toBe(false)
    expect(redatorSourceSchema.safeParse({ provider: 'openai', model: 'a', variant: 'turbo' }).success).toBe(false)
    expect(applyAiSourceSchema.safeParse({ section: 'redator', source: { provider: 'gemini', model: 'g' }, url: 'x' }).success).toBe(false)
  })

  it('embedding: modelo obrigatório exceto desligado', () => {
    expect(embeddingSourceSchema.safeParse({ provider: 'local' }).success).toBe(false)
    expect(embeddingSourceSchema.safeParse({ provider: 'off' }).success).toBe(true)
  })
})

describe('entrada da ferramenta do agente', () => {
  it('é um objeto no JSON Schema (provedores de IA e MCP exigem type: object)', () => {
    expect(z.toJSONSchema(applyAiSourceToolSchema, { io: 'input', unrepresentable: 'any' })).toMatchObject({ type: 'object' })
  })

  it('valida pela seção e devolve a forma do serviço', () => {
    expect(applyAiSourceToolSchema.parse({ section: 'embedding', source: { provider: 'local', model: 'bge-m3' } })).toEqual({ section: 'embedding', source: { provider: 'local', model: 'bge-m3', dimensions: null } })
    expect(applyAiSourceToolSchema.safeParse({ section: 'embedding', source: { provider: 'gemini', model: 'g', fallbackModels: ['x'] } }).success).toBe(false)
    expect(applyAiSourceToolSchema.safeParse({ section: 'redator', source: { provider: 'local', model: 'x' } }).success).toBe(false)
    expect(applyAiSourceToolSchema.parse({ section: 'redator', source: { provider: 'anthropic', model: 'claude-opus', temperature: null } })).toEqual({ section: 'redator', source: { provider: 'anthropic', model: 'claude-opus', fallbackModels: [], temperature: null, variant: null } })
    expect(applyAiSourceToolSchema.safeParse({ section: 'embedding', source: { provider: 'local', model: 'bge-m3', temperature: 0.5 } }).success).toBe(false)
  })
})
