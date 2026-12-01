import { describe, expect, it } from 'vitest'
import { classifyHunk, forcedByOf, inPlanLabel, isPlanDecision } from '@/features/sentinel-agent/decide'
import { firstMatchingGlob, matchesGlob } from '@/features/sentinel-agent/globs'
import { resolveCentralSentinel, sentinelActive } from '@/features/sentinel-agent/policy'
import { DEFAULT_CENTRAL_SENTINEL, DEFAULT_SENTINEL_POLICY, DEFAULT_SENTINEL_SETTINGS, sentinelSettingsSchema, withCentralSentinelDefaults, withSentinelDefaults } from '@/features/sentinel-agent/schemas'
import { DEFAULT_THRESHOLD } from '@/features/sentinel-agent/constants'
import { parseCentralConfig } from '@/features/agentic/logic'

/** Regras puras do Agente Sentinela (OPE-232): tabela de decisão, caminhos obrigatórios e política da central. */

describe('tabela de decisão do diff', () => {
  const at = (score: number | null, inPlan: number | null, extra: Partial<{ forcedBy: 'topic' | 'path' | null; approved: boolean }> = {}) =>
    classifyHunk({ score, inPlan, forcedBy: extra.forcedBy ?? null, approved: extra.approved ?? false }, 70)

  it('abaixo do limiar segue', () => expect(at(50, 0)).toBe('ok'))
  it('no limiar e previsto no plano (> 0,7) só sinaliza', () => expect(at(70, 0.9)).toBe('flag'))
  it('no limiar e não previsto (< 0,3) é desvio', () => expect(at(75, 0.1)).toBe('deviation'))
  it('incerto (0,3 a 0,7) é desvio', () => expect(at(100, 0.5)).toBe('deviation'))
  it('sem resposta à previsão (null) é desvio', () => expect(at(80, null)).toBe('deviation'))
  it('D9: tema/caminho obrigatório para mesmo previsto e com nota baixa', () => {
    expect(at(0, 1, { forcedBy: 'path' })).toBe('deviation')
    expect(at(10, 0.95, { forcedBy: 'topic' })).toBe('deviation')
  })
  it('D9: trecho já aprovado na mesa (mesmo hash) não volta a parar', () => expect(at(100, 0, { forcedBy: 'path', approved: true })).toBe('carried'))
  it('nota ausente (falha no item) segue', () => expect(at(null, null)).toBe('ok'))
  it('rótulos da previsão', () => {
    expect(inPlanLabel(0.9)).toBe('Previsto no plano')
    expect(inPlanLabel(0.1)).toBe('Não previsto no plano')
    expect(inPlanLabel(0.5)).toBe('Previsão incerta')
  })
})

describe('decisão no plano', () => {
  it('nota no limiar ou acima vira decisão; abaixo, não', () => {
    expect(isPlanDecision({ score: 70, forcedBy: null }, 70)).toBe(true)
    expect(isPlanDecision({ score: 69, forcedBy: null }, 70)).toBe(false)
  })
  it('tema ou caminho obrigatório vira decisão com qualquer nota', () => {
    expect(isPlanDecision({ score: 0, forcedBy: 'topic' }, 70)).toBe(true)
    expect(isPlanDecision({ score: null, forcedBy: 'path' }, 70)).toBe(true)
  })
  it('tema tem prioridade sobre o caminho no rótulo', () => {
    expect(forcedByOf({ topics: ['cobrança'], pathMatch: 'src/**' })).toBe('topic')
    expect(forcedByOf({ topics: [], pathMatch: 'src/**' })).toBe('path')
    expect(forcedByOf({ topics: [], pathMatch: null })).toBeNull()
  })
})

describe('globs dos caminhos obrigatórios', () => {
  it('** casa pastas em qualquer profundidade e * não atravessa /', () => {
    expect(matchesGlob('src/lib/auth/session.ts', 'src/lib/auth/**')).toBe(true)
    expect(matchesGlob('src/lib/auth.ts', 'src/lib/*.ts')).toBe(true)
    expect(matchesGlob('src/lib/auth/a.ts', 'src/lib/*.ts')).toBe(false)
  })
  it('padrão sem barra vale em qualquer pasta; pasta com barra final casa tudo dentro', () => {
    expect(matchesGlob('a/b/pnpm-lock.yaml', 'pnpm-lock.yaml')).toBe(true)
    expect(matchesGlob('src/app/api/x/route.ts', 'src/app/api/')).toBe(true)
    expect(firstMatchingGlob('docs/a.md', ['src/**', '*.md'])).toBe('*.md')
    expect(firstMatchingGlob('docs/a.ts', ['src/**'])).toBeNull()
  })
})

describe('D6: política da central (Padrão global / Personalizar)', () => {
  const settings = { ...DEFAULT_SENTINEL_SETTINGS, enabled: true, defaults: { ...DEFAULT_SENTINEL_POLICY, threshold: 80 } }
  it('central herdando usa o padrão global', () => expect(resolveCentralSentinel(settings, { ...DEFAULT_CENTRAL_SENTINEL, threshold: 50 }).threshold).toBe(80))
  it('central personalizada usa a própria política', () => {
    const policy = resolveCentralSentinel(settings, { ...DEFAULT_CENTRAL_SENTINEL, inherit: false, threshold: 55, deviationMode: 'flag' })
    expect(policy).toMatchObject({ threshold: 55, deviationMode: 'flag' })
    expect(policy).not.toHaveProperty('inherit')
  })
  it('agente desligado ou política da central desligada: não age', () => {
    expect(sentinelActive({ ...settings, enabled: false }, null)).toBe(false)
    expect(sentinelActive(settings, { ...DEFAULT_CENTRAL_SENTINEL, inherit: false, enabled: false })).toBe(false)
    expect(sentinelActive(settings, null)).toBe(true)
  })
  it('central antiga (sem o campo) herda o padrão global ao ler a configuração', () => {
    expect(parseCentralConfig({ sessionDirectory: '/home/u/app' }).sentinel).toMatchObject({ inherit: true })
    expect(withCentralSentinelDefaults({ inherit: false, threshold: 90 })).toMatchObject({ inherit: false, threshold: 90, deviationMode: 'pause' })
  })
})

describe('configuração', () => {
  it('padrões: desligado, limiar provisório de 70%, sem aprovação automática e modo Pausar', () => {
    expect(DEFAULT_THRESHOLD).toBe(70)
    expect(DEFAULT_SENTINEL_SETTINGS).toMatchObject({ enabled: false, defaults: { threshold: 70, autoApprove: false, deviationMode: 'pause' } })
  })
  it('ligado exige o redator e quem dá a nota', () => {
    const result = sentinelSettingsSchema.safeParse({ ...DEFAULT_SENTINEL_SETTINGS, enabled: true })
    expect(result.success).toBe(false)
    expect(result.error!.issues.map((issue) => issue.path.join('.'))).toEqual(expect.arrayContaining(['writer.provider', 'scorer.provider']))
  })
  it('configuração salva antes de um campo novo recebe o padrão dele', () => {
    const parsed = sentinelSettingsSchema.parse(withSentinelDefaults({ enabled: false, defaults: { threshold: 60 } }))
    expect(parsed.defaults).toMatchObject({ threshold: 60, deviationMode: 'pause', alwaysOwner: { topics: [], paths: [] } })
  })
  it('caminho com espaço é recusado', () => {
    const result = sentinelSettingsSchema.safeParse({ ...DEFAULT_SENTINEL_SETTINGS, defaults: { ...DEFAULT_SENTINEL_POLICY, alwaysOwner: { topics: [], paths: ['src/a b'] } } })
    expect(result.success).toBe(false)
  })
})
