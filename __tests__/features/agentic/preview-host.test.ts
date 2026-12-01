import { describe, expect, it } from 'vitest'
import { defaultPreviewHost, EMPTY_PREVIEW_HOST_MESSAGE, isLoopbackHost, LOOPBACK_PREVIEW_HOST_MESSAGE } from '@/features/agentic/preview-host'
import { centralConfigSchema, defaultCentralConfig } from '@/features/agentic/schemas'
import { parseCentralConfig } from '@/features/agentic/logic'

/** Endereço da prévia (OPE-1): a mesa monta o link da prévia dele; `localhost` não abre fora do servidor. */

describe('isLoopbackHost', () => {
  it.each(['localhost', 'LOCALHOST', 'app.localhost', '127.0.0.1', '127.1.2.3', '0.0.0.0', '::1', '[::1]'])('%s é loopback', (host) => {
    expect(isLoopbackHost(host)).toBe(true)
  })
  it.each(['192.168.0.64', '10.0.0.5', 'meuservidor.com.br', '1270.0.0.1', '', null, undefined])('%s não é loopback', (host) => {
    expect(isLoopbackHost(host as string | null | undefined)).toBe(false)
  })
})

describe('defaultPreviewHost', () => {
  it('usa o host público do próprio Opex (NEXT_PUBLIC_APP_URL, depois APP_URL)', () => {
    expect(defaultPreviewHost({ NEXT_PUBLIC_APP_URL: 'http://192.168.0.64:3100' })).toBe('192.168.0.64')
    expect(defaultPreviewHost({ NEXT_PUBLIC_APP_URL: 'http://localhost:3100', APP_URL: 'https://opex.exemplo.com.br/x' })).toBe('opex.exemplo.com.br')
  })
  it('sem URL pública (ausente, inválida ou loopback) devolve vazio: nenhum IP fixo no código', () => {
    expect(defaultPreviewHost({})).toBe('')
    expect(defaultPreviewHost({ NEXT_PUBLIC_APP_URL: 'http://localhost:3100', APP_URL: 'nada' })).toBe('')
  })
})

describe('schema da central: endereço da prévia', () => {
  const withHost = (previewHost: string, publishPreview = true) => {
    const base = defaultCentralConfig('/repo')
    return { ...base, environment: { ...base.environment, previewHost, publishPreview } }
  }
  it('recusa loopback com a mensagem em pt-BR, mesmo com a prévia desligada', () => {
    for (const host of ['localhost', '127.0.0.1', '0.0.0.0']) {
      for (const publishPreview of [true, false]) {
        const result = centralConfigSchema.safeParse(withHost(host, publishPreview))
        expect(result.success).toBe(false)
        expect(result.success ? [] : result.error.issues.map((i) => i.message)).toContain(LOOPBACK_PREVIEW_HOST_MESSAGE)
      }
    }
  })
  it('aceita o IP do servidor; vazio só com a prévia desligada', () => {
    expect(centralConfigSchema.safeParse(withHost('189.24.7.73')).success).toBe(true)
    expect(centralConfigSchema.safeParse(withHost('', true)).success).toBe(false)
    expect(centralConfigSchema.safeParse(withHost('', false)).success).toBe(true)
  })
  it('a central nova começa com o host público do Opex (nunca localhost)', () => {
    expect(isLoopbackHost(defaultCentralConfig('/repo').environment.previewHost)).toBe(false)
  })
})

describe('parseCentralConfig: central salva com localhost', () => {
  it('corrige o endereço antigo sem perder o resto da configuração', () => {
    const base = defaultCentralConfig('/repo')
    const parsed = parseCentralConfig({ ...base, maxConcurrent: 5, environment: { ...base.environment, previewHost: 'localhost', portEnvVar: 'APP_PORT' } })
    expect(isLoopbackHost(parsed.environment.previewHost)).toBe(false)
    expect(parsed.maxConcurrent).toBe(5)
    expect(parsed.environment.portEnvVar).toBe('APP_PORT')
  })
  it('sem host público conhecido o endereço fica vazio e a configuração é preservada', () => {
    const saved = process.env.NEXT_PUBLIC_APP_URL
    const savedApp = process.env.APP_URL
    delete process.env.NEXT_PUBLIC_APP_URL
    delete process.env.APP_URL
    try {
      const base = defaultCentralConfig('/repo')
      const parsed = parseCentralConfig({ ...base, maxConcurrent: 5, environment: { ...base.environment, previewHost: 'localhost' } })
      expect(parsed.environment.previewHost).toBe('')
      expect(parsed.maxConcurrent).toBe(5)
    } finally {
      if (saved !== undefined) process.env.NEXT_PUBLIC_APP_URL = saved
      if (savedApp !== undefined) process.env.APP_URL = savedApp
    }
  })
  it('a mensagem de endereço vazio orienta a configurar a central', () => {
    expect(EMPTY_PREVIEW_HOST_MESSAGE).toContain('IP do servidor')
  })
})
