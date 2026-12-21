import { describe, expect, it } from 'vitest'
import { classifyHunk, forcedByOf, inPlanLabel, isPlanDecision } from '@/features/sentinel-agent/decide'
import { firstMatchingGlob, matchesGlob } from '@/features/sentinel-agent/globs'
import { executionPolicy, executionRunSettings, resolveCentralSentinel, runPolicy, sentinelActive } from '@/features/sentinel-agent/policy'
import { DEFAULT_CENTRAL_SENTINEL, DEFAULT_EXECUTION_SETTINGS, DEFAULT_SENTINEL_POLICY, DEFAULT_SENTINEL_SETTINGS, legacySentinelFields, sentinelSettingsSchema, withCentralSentinelDefaults, withSentinelDefaults } from '@/features/sentinel-agent/schemas'
import { DEFAULT_THRESHOLD } from '@/features/sentinel-agent/constants'
import { parseCentralConfig } from '@/features/agentic/logic'

/** Regras puras do Agente Sentinela (OPE-232): tabela de decisão, caminhos obrigatórios e política da central. */

describe('tabela de decisão do diff', () => {
  const at = (score: number | null, inPlan: number | null, extra: Partial<{ forcedBy: 'topic' | 'path' | null; approved: boolean; categories: ('businessRule' | 'publicContract' | 'permission' | 'billing' | 'dataModel' | 'weakenedTest' | 'newDependency')[] }> = {}) =>
    classifyHunk({ score, inPlan, forcedBy: extra.forcedBy ?? null, approved: extra.approved ?? false, categories: extra.categories ?? [] }, 70)

  it('abaixo do limiar segue', () => expect(at(50, 0)).toBe('ok'))
  it('no limiar e previsto no plano (> 0,7) só sinaliza', () => expect(at(70, 0.9)).toBe('flag'))
  it('no limiar e não previsto (< 0,3) é desvio', () => expect(at(75, 0.1)).toBe('deviation'))
  it('D5 (OPE-248): cobertura incerta (0,3 a 0,7) sem categoria sensível só sinaliza, não para a mesa', () => {
    expect(at(100, 0.5)).toBe('flag')
    expect(at(100, 0.3)).toBe('flag')
  })
  it('D5 (OPE-248): cobertura incerta com categoria sensível continua desvio', () => {
    for (const category of ['businessRule', 'publicContract', 'permission', 'billing', 'dataModel', 'weakenedTest', 'newDependency'] as const) expect(at(100, 0.5, { categories: [category] })).toBe('deviation')
  })
  it('D5 (OPE-248): não coberto (< 0,3) continua desvio mesmo sem categoria', () => expect(at(100, 0.29)).toBe('deviation'))
  it('sem resposta à previsão (null) é desvio', () => expect(at(80, null)).toBe('deviation'))
  it('D9: tema/caminho obrigatório para mesmo previsto e com nota baixa', () => {
    expect(at(0, 1, { forcedBy: 'path' })).toBe('deviation')
    expect(at(10, 0.95, { forcedBy: 'topic' })).toBe('deviation')
  })
  it('D9: trecho já aprovado na mesa (mesmo hash) não volta a parar', () => expect(at(100, 0, { forcedBy: 'path', approved: true })).toBe('carried'))
  it('nota ausente (falha no item) segue', () => expect(at(null, null)).toBe('ok'))
  it('rótulos da previsão', () => {
    expect(inPlanLabel(0.9)).toBe('Coberto pelo plano ou pelas decisões')
    expect(inPlanLabel(0.1)).toBe('Não decidido pelo dono')
    expect(inPlanLabel(0.5)).toBe('Cobertura incerta')
    expect(inPlanLabel(null)).toBe('Cobertura desconhecida')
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
  const settings = { ...DEFAULT_SENTINEL_SETTINGS, enabled: true, defaults: { ...DEFAULT_SENTINEL_POLICY, triage: { enabled: true, threshold: 80 }, review: { enabled: true, threshold: 85 } } }
  const custom = (triage: { inherit: boolean; enabled: boolean; threshold: number }, review: { inherit: boolean; enabled: boolean; threshold: number }) => ({ ...DEFAULT_CENTRAL_SENTINEL, inherit: false, deviationMode: 'flag' as const, triage, review })
  it('central herdando usa o padrão global', () => {
    const policy = resolveCentralSentinel(settings, { ...DEFAULT_CENTRAL_SENTINEL, triage: { inherit: false, enabled: true, threshold: 50 } })
    expect(policy.triage.threshold).toBe(80)
    expect(policy.review.threshold).toBe(85)
  })
  it('central personalizada usa a própria política', () => {
    const policy = resolveCentralSentinel(settings, custom({ inherit: false, enabled: true, threshold: 55 }, { inherit: false, enabled: true, threshold: 60 }))
    expect(policy).toMatchObject({ triage: { threshold: 55 }, review: { threshold: 60 }, deviationMode: 'flag' })
    expect(policy).not.toHaveProperty('inherit')
    expect(policy.triage).not.toHaveProperty('inherit')
  })
  it('D3 (OPE-248): a central personaliza só a triagem e a conferência continua no padrão global', () => {
    const policy = resolveCentralSentinel(settings, custom({ inherit: false, enabled: false, threshold: 40 }, { inherit: true, enabled: false, threshold: 10 }))
    expect(policy.triage).toEqual({ enabled: false, threshold: 40 })
    expect(policy.review).toEqual({ enabled: true, threshold: 85 })
  })
  it('agente desligado ou política da central desligada: não age', () => {
    expect(sentinelActive({ ...settings, enabled: false }, null)).toBe(false)
    expect(sentinelActive(settings, { ...DEFAULT_CENTRAL_SENTINEL, inherit: false, enabled: false })).toBe(false)
    expect(sentinelActive(settings, null)).toBe(true)
  })
  it('OPE-248: desligar uma execução não desliga a outra; as duas desligadas equivalem ao Sentinela desligado', () => {
    const onlyReview = { ...settings, defaults: { ...settings.defaults, triage: { enabled: false, threshold: 80 } } }
    expect(sentinelActive(onlyReview, null, 'triage')).toBe(false)
    expect(sentinelActive(onlyReview, null, 'review')).toBe(true)
    expect(sentinelActive(onlyReview, null)).toBe(true)
    const none = { ...settings, defaults: { ...settings.defaults, triage: { enabled: false, threshold: 80 }, review: { enabled: false, threshold: 85 } } }
    expect(sentinelActive(none, null)).toBe(false)
    expect(executionPolicy({ ...settings.defaults, enabled: false }, 'review')).toEqual({ enabled: false, threshold: 85 })
  })
  it('central antiga (sem o campo) herda o padrão global ao ler a configuração', () => {
    expect(parseCentralConfig({ sessionDirectory: '/home/u/app' }).sentinel).toMatchObject({ inherit: true, triage: { inherit: true }, review: { inherit: true } })
    // Critério 7 (OPE-248): a central que personalizava o limiar único continua com ele nas duas execuções.
    expect(withCentralSentinelDefaults({ inherit: false, threshold: 90 })).toMatchObject({ inherit: false, deviationMode: 'pause', triage: { inherit: false, enabled: true, threshold: 90 }, review: { inherit: false, enabled: true, threshold: 90 } })
    expect(withCentralSentinelDefaults({ inherit: true, threshold: 90 })).toMatchObject({ inherit: true, triage: { inherit: true }, review: { inherit: true } })
    expect(withCentralSentinelDefaults({ inherit: false, threshold: 90 })).not.toHaveProperty('threshold')
  })
})

describe('configuração', () => {
  it('padrões: desligado, limiar provisório de 70%, sem aprovação automática e modo Pausar', () => {
    expect(DEFAULT_THRESHOLD).toBe(70)
    expect(DEFAULT_SENTINEL_SETTINGS).toMatchObject({ enabled: false, defaults: { triage: { enabled: true, threshold: 70 }, review: { enabled: true, threshold: 70 }, autoApprove: false, deviationMode: 'pause' } })
  })
  it('ligado exige o redator e quem dá a nota de cada execução ligada, no bloco dela', () => {
    const result = sentinelSettingsSchema.safeParse({ ...DEFAULT_SENTINEL_SETTINGS, enabled: true })
    expect(result.success).toBe(false)
    expect(result.error!.issues.map((issue) => issue.path.join('.'))).toEqual(expect.arrayContaining(['triage.writer.provider', 'triage.scorer.provider', 'review.writer.provider', 'review.scorer.provider']))
  })
  it('OPE-248: execução desligada não exige modelos; o erro de uma não derruba a outra', () => {
    const ready = { ...DEFAULT_EXECUTION_SETTINGS, writer: { provider: 'anthropic', model: 'claude', variant: null, fallbacks: [] }, scorer: { provider: 'jev', model: 'jev-1', variant: null, fallbacks: [] } }
    const reviewOff = { ...DEFAULT_SENTINEL_SETTINGS, enabled: true, triage: ready, defaults: { ...DEFAULT_SENTINEL_POLICY, review: { enabled: false, threshold: 70 } } }
    expect(sentinelSettingsSchema.safeParse(reviewOff).success).toBe(true)
    const bad = sentinelSettingsSchema.safeParse({ ...reviewOff, defaults: { ...reviewOff.defaults, review: { enabled: true, threshold: 101 } }, review: { ...ready, writer: { ...ready.writer, fallbacks: [{ model: 'anthropic/claude', variant: null }] } } })
    expect(bad.success).toBe(false)
    const paths = bad.error!.issues.map((issue) => issue.path.join('.'))
    expect(paths).toEqual(expect.arrayContaining(['defaults.review.threshold', 'review.writer.fallbacks.0.model']))
    expect(paths.some((path) => path.startsWith('triage'))).toBe(false)
  })
  it('configuração salva antes de um campo novo recebe o padrão dele', () => {
    const parsed = sentinelSettingsSchema.parse(withSentinelDefaults({ enabled: false, defaults: { threshold: 60 } }))
    expect(parsed.defaults).toMatchObject({ triage: { enabled: true, threshold: 60 }, review: { enabled: true, threshold: 60 }, deviationMode: 'pause', alwaysOwner: { topics: [], paths: [] } })
  })
  it('caminho com espaço é recusado', () => {
    const result = sentinelSettingsSchema.safeParse({ ...DEFAULT_SENTINEL_SETTINGS, defaults: { ...DEFAULT_SENTINEL_POLICY, alwaysOwner: { topics: [], paths: ['src/a b'] } } })
    expect(result.success).toBe(false)
  })
})

describe('OPE-248: compatibilidade e execuções separadas', () => {
  const legacy = {
    enabled: true,
    writer: { provider: 'anthropic', model: 'claude-haiku', variant: 'high', fallbacks: [{ model: 'openai/gpt-5', variant: null }] },
    scorer: { provider: 'jev', model: 'jev-latest', variant: null, fallbacks: [{ model: 'anthropic/claude-haiku', variant: null }] },
    instructions: 'Gerais',
    timeoutSeconds: 300,
    defaults: { ...DEFAULT_SENTINEL_POLICY, triage: undefined, review: undefined, threshold: 65, autoApprove: true },
  }

  it('critério 7: a configuração antiga abre com as duas execuções iguais à atual (modelos, fallbacks, tempo e limiar)', () => {
    const parsed = sentinelSettingsSchema.parse(withSentinelDefaults(legacy))
    for (const execution of ['triage', 'review'] as const) {
      expect(parsed[execution]).toEqual({ writer: legacy.writer, scorer: { ...legacy.scorer, modality: 'decision' }, timeoutSeconds: 300, instructions: '' })
      expect(parsed.defaults[execution]).toEqual({ enabled: true, threshold: 65 })
    }
    expect(parsed).toMatchObject({ enabled: true, instructions: 'Gerais', defaults: { autoApprove: true } })
    expect(parsed).not.toHaveProperty('writer')
    expect(parsed.defaults).not.toHaveProperty('threshold')
  })

  it('configuração nova não é sobrescrita pelos campos antigos espelhados', () => {
    const parsed = sentinelSettingsSchema.parse(withSentinelDefaults(legacy))
    const changed = { ...parsed, review: { ...parsed.review, writer: { ...parsed.review.writer, model: 'claude-opus' } }, defaults: { ...parsed.defaults, review: { enabled: false, threshold: 90 } } }
    const stored = { ...changed, ...legacySentinelFields(changed) }
    const again = sentinelSettingsSchema.parse(withSentinelDefaults(stored))
    expect(again.review.writer.model).toBe('claude-opus')
    expect(again.triage.writer.model).toBe('claude-haiku')
    expect(again.defaults.review).toEqual({ enabled: false, threshold: 90 })
    // Os campos antigos espelham a triagem (instância sem a OPE-248 no mesmo banco).
    expect(stored).toMatchObject({ writer: { model: 'claude-haiku' }, timeoutSeconds: 300, defaults: { threshold: 65 } })
  })

  it('1.2: cada execução roda com os próprios modelos, prazo e instruções (gerais antes das próprias)', () => {
    const parsed = sentinelSettingsSchema.parse(withSentinelDefaults(legacy))
    const settings = { ...parsed, review: { ...parsed.review, scorer: { provider: 'openai' as const, model: 'gpt-5', variant: null, fallbacks: [] }, timeoutSeconds: 60, instructions: 'Só a conferência' } }
    expect(executionRunSettings(settings, 'triage')).toMatchObject({ scorer: { provider: 'jev' }, timeoutSeconds: 300, instructions: 'Gerais' })
    expect(executionRunSettings(settings, 'review')).toMatchObject({ scorer: { provider: 'openai', model: 'gpt-5' }, timeoutSeconds: 60, instructions: 'Gerais\n\nSó a conferência' })
  })

  it('a política da avaliação leva o limiar da execução', () => {
    const policy = { ...DEFAULT_SENTINEL_POLICY, triage: { enabled: true, threshold: 70 }, review: { enabled: true, threshold: 90 } }
    expect(runPolicy(policy, 'triage').threshold).toBe(70)
    expect(runPolicy(policy, 'review').threshold).toBe(90)
  })
})
