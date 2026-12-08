import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * OPE-250: `/integracoes/ai_custom_<slug>` (o link quebrado que a lista de Provedores de IA montava) resolvido pelo
 * runtime REAL da central na página catch-all: `getDefinition` → filhos dinâmicos do hub de IA → coleção
 * `ai_custom_providers`, simulada só no modelo. O destino é o `path` que o adaptador declara para cada provedor; a aba
 * no caminho vai para `?aba=` (o Opex não passa o roteador de abas à central). Provedor ausente continua 404.
 */

const mocks = vi.hoisted(() => {
  // Sem o modo "memória" do setup: o hub de IA carrega os provedores customizados gravados.
  process.env.OPEX_INTEGRATIONS_STORE = 'database'
  const provider = (slug: string, name: string) => ({ slug, name, baseUrl: `https://${slug}.exemplo/v1`, manualModels: [], createdAt: new Date(), updatedAt: new Date() })
  return {
    providers: [provider('groq', 'Groq'), provider('openrouter', 'OpenRouter')],
    notFound: vi.fn(() => {
      throw new Error('NEXT_NOT_FOUND')
    }),
    redirect: vi.fn((to: string) => {
      throw new Error(`NEXT_REDIRECT ${to}`)
    }),
  }
})

vi.mock('next/navigation', () => ({ notFound: mocks.notFound, redirect: mocks.redirect }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(async () => undefined), recordAudit: vi.fn(async () => undefined) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/custom/model', () => ({
  AiCustomProvider: { find: () => ({ sort: () => ({ lean: async () => mocks.providers }) }) },
}))
vi.mock('@/features/integrations/components/IntegrationsCentralPage', () => ({ IntegrationsCentralPage: () => null }))

import IntegracoesPage from '@/app/(app)/integracoes/[[...slug]]/page'

const open = (slug: string[], query: Record<string, string> = {}) => IntegracoesPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(query) })

beforeEach(() => {
  mocks.redirect.mockClear()
})

describe('página catch-all: id de provedor customizado na raiz (OPE-250, runtime real)', () => {
  it.each([
    ['ai_custom_groq', '/integracoes/provedores-ia/custom-groq'],
    ['ai_custom_openrouter', '/integracoes/provedores-ia/custom-openrouter'],
  ])('/integracoes/%s redireciona para %s', async (id, to) => {
    await expect(open([id])).rejects.toThrow(`NEXT_REDIRECT ${to}`)
  })

  it('a aba no caminho vira ?aba= (a padrão é omitida), preservando os demais parâmetros', async () => {
    await expect(open(['ai_custom_groq', 'modelos'])).rejects.toThrow('NEXT_REDIRECT /integracoes/provedores-ia/custom-groq?aba=modelos')
    await expect(open(['ai_custom_openrouter', 'consumo'], { aba: 'modelos', secao: 'x' })).rejects.toThrow('NEXT_REDIRECT /integracoes/provedores-ia/custom-openrouter?aba=consumo&secao=x')
    await expect(open(['ai_custom_groq', 'configuracao'], { aba: 'modelos' })).rejects.toThrow(/^NEXT_REDIRECT \/integracoes\/provedores-ia\/custom-groq$/)
    await expect(open(['ai_custom_groq'], { aba: 'consumo' })).rejects.toThrow('NEXT_REDIRECT /integracoes/provedores-ia/custom-groq?aba=consumo')
  })

  it('provedor ausente, aba desconhecida ou subcaminho mais longo continuam 404', async () => {
    await expect(open(['ai_custom_sumiu'])).rejects.toThrow('NEXT_NOT_FOUND')
    await expect(open(['ai_custom_groq', 'nao-existe'])).rejects.toThrow('NEXT_NOT_FOUND')
    await expect(open(['ai_custom_groq', 'modelos', 'x'])).rejects.toThrow('NEXT_NOT_FOUND')
    await expect(open(['nao-existe'])).rejects.toThrow('NEXT_NOT_FOUND')
    expect(mocks.redirect).not.toHaveBeenCalled()
  })
})

describe('página catch-all: Cotação do dólar e Preços de modelos como abas de Provedores de IA (OPE-263)', () => {
  it.each([
    [['fx_ptax'], '/integracoes/provedores-ia?aba=cotacao-dolar'],
    [['fx_ptax', 'qualquer'], '/integracoes/provedores-ia?aba=cotacao-dolar'],
    [['models_dev'], '/integracoes/provedores-ia?aba=precos-modelos'],
  ])('/integracoes/%s redireciona para %s', async (slug, to) => {
    await expect(open(slug)).rejects.toThrow(new RegExp(`^NEXT_REDIRECT ${to.replace(/[?]/g, '\\?')}$`))
  })

  it('a query recebida é preservada e a aba do destino vale', async () => {
    await expect(open(['fx_ptax'], { aba: 'outra', origem: 'x' })).rejects.toThrow(/^NEXT_REDIRECT \/integracoes\/provedores-ia\?aba=cotacao-dolar&origem=x$/)
  })

  it('os redirecionamentos dos provedores (ia/<provedor>) seguem com a query', async () => {
    await expect(open(['ia', 'gemini'], { aba: 'consumo' })).rejects.toThrow(/^NEXT_REDIRECT \/integracoes\/provedores-ia\/gemini\?aba=consumo$/)
  })
})
