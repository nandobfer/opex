import { describe, expect, it } from 'vitest'
import { DEFAULT_AGENTIC_SETTINGS, defaultCentralConfig, withDefaultAgents, type AgenticSettings } from '@/features/agentic/schemas'
import { parseCentralConfig, resolveGuideAgent } from '@/features/agentic/logic'
import { WORKBENCH_MODEL_ROLES } from '@/features/agentic/constants'
import { parseGuide, technicalItems } from '@/features/delivery-guide/parse'
import { decideGuidePermission, isAllowedGuideCommand } from '@/features/delivery-guide/permission-policy'
import { nextPageRoute, previewLink, safePreviewPath } from '@/features/delivery-guide/preview-link'
import type { DeliveryGuideDto } from '@/features/delivery-guide/types'
import { deliveryGuideTabLabel, deliveryGuideTabVisible, guideItemLink, isPreviousGuide } from '@/features/delivery-guide/view-state'

const item = (patch: Record<string, unknown> = {}) => ({ title: 'Botão Exportar', where: 'Tarefas, no topo', steps: ['Clique em Exportar'], expected: 'O arquivo baixa', ...patch })
const answer = (items: unknown[]) => `Pronto.\n\`\`\`json\n${JSON.stringify({ items })}\n\`\`\``

describe('resposta do agente', () => {
  it('lê a lista, completa os campos opcionais e junta títulos repetidos', () => {
    const parsed = parseGuide(answer([item(), item({ title: 'botão  exportar' }), item({ title: 'Filtro novo', route: { path: '/tarefas', file: 'src/app/tarefas/page.tsx' } })]))
    expect(parsed.ok && parsed.items.map((entry) => entry.title)).toEqual(['Botão Exportar', 'Filtro novo'])
    expect(parsed.ok && parsed.items[0]).toMatchObject({ requirements: [], controls: [], route: null })
  })

  it('recusa resposta sem JSON, lista vazia e item sem passos', () => {
    expect(parseGuide('não consegui').ok).toBe(false)
    expect(parseGuide(answer([])).ok).toBe(false)
    expect(parseGuide(answer([item({ steps: [] })])).ok).toBe(false)
  })

  it('aponta itens que citam arquivo ou commit, sem confundir texto comum', () => {
    const parsed = parseGuide(answer([item(), item({ title: 'A', where: 'Em src/app/page.tsx' }), item({ title: 'B', expected: 'Igual ao commit a1b2c3d' }), item({ title: 'C', where: 'Tela de 1234567 registros' })]))
    expect(parsed.ok && technicalItems(parsed.items)).toEqual(['A', 'B'])
  })
})

describe('rota da prévia', () => {
  it.each(['https://outro.com', '//outro.com/a', '/a//b', '/../etc', '/a/%2e%2e/b', '/api/tarefas', '/tarefas/[id]', '/tarefas/:id', '/tarefas/{id}', 'tarefas', '/sair', '/a\\b', '/a b', ''])('recusa %s', (path) => {
    expect(safePreviewPath(path)).toBeNull()
  })

  it('aceita caminho interno e mantém a origem da prévia', () => {
    expect(previewLink('http://192.168.0.64:4015', '/tarefas?aba=1#topo')).toBe('http://192.168.0.64:4015/tarefas?aba=1#topo')
    expect(previewLink('javascript:alert(1)', '/tarefas')).toBeNull()
    expect(previewLink(null, '/tarefas')).toBeNull()
  })

  it('descobre a rota do arquivo de página do Next.js', () => {
    expect(nextPageRoute('src/app/(app)/tarefas/page.tsx')).toEqual({ path: '/tarefas', dynamic: false })
    expect(nextPageRoute('src/app/page.tsx')).toEqual({ path: '/', dynamic: false })
    expect(nextPageRoute('src/app/tarefas/[id]/page.tsx')).toMatchObject({ dynamic: true })
    expect(nextPageRoute('pages/conta/index.tsx')).toEqual({ path: '/conta', dynamic: false })
    expect(nextPageRoute('src/features/tasks/Board.tsx')).toBeNull()
  })
})

describe('permissões do agente', () => {
  it.each(["git diff --stat abc def", "git show 'abc:src/app/page.tsx'", "git grep -n 'Entregue (' abc -- ':(top)src'", "git grep -n '/tarefas' abc", 'git ls-tree --name-only abc src/', 'git log -3 --oneline abc', "git diff a..b -- 'src/a.ts'"])('libera %s', (command) => {
    expect(isAllowedGuideCommand(command)).toBe(true)
  })

  it.each([
    'git show abc > /tmp/x',
    'git show abc; rm -rf .',
    'git show abc && git push',
    'git show abc | sh',
    'git show $(whoami)',
    'git show "`id`"',
    'git show abc\nrm x',
    'git diff --output=x a b',
    'git diff --outp x a b',
    'git diff --ext-diff a b',
    'git diff --no-index a b',
    'git diff /etc/passwd /etc/hosts',
    "git diff '../a' '../b'",
    'git grep -Ovim abc',
    'git grep -nf padroes abc',
    'git grep --file=padroes abc',
    'git grep --open-files-in-pager=sh abc',
    'git -c alias.show=!sh show abc',
    'git commit -m x',
    'git push',
    'cat .env',
    "git show 'abc",
  ])('recusa %s', (command) => {
    expect(isAllowedGuideCommand(command)).toBe(false)
  })

  it('só decide por um comando de terminal por vez', () => {
    expect(decideGuidePermission({ action: 'shell', resources: ['git log abc'] })).toBe('once')
    expect(decideGuidePermission({ action: 'shell', resources: ['git log abc', 'git log def'] })).toBe('reject')
    expect(decideGuidePermission({ action: 'shell', resources: ['*'] })).toBe('reject')
    expect(decideGuidePermission({ action: 'edit', resources: ['git log abc'] })).toBe('reject')
    expect(decideGuidePermission({ action: 'subagent', resources: ['git log abc'] })).toBe('reject')
  })
})

describe('aba e botão', () => {
  const guide = (patch: Partial<DeliveryGuideDto> = {}): DeliveryGuideDto => ({ state: 'done', previous: false, items: [{ title: 'A', where: 'B', requirements: [], steps: ['C'], expected: 'D', previewPath: '/tarefas', unconfirmed: [] }], error: null, model: null, startedAt: null, finishedAt: null, canGenerate: false, ...patch })
  const preview = { stage: 'preview' as const, kind: 'repo' as const, previewUrl: 'http://h:1', previewHealthy: true }

  it('conta só o guia pronto e aparece a partir da prévia ou quando já existe guia', () => {
    expect(deliveryGuideTabLabel(guide())).toBe('Entregue (1)')
    expect(deliveryGuideTabLabel(guide({ state: 'generating', items: [] }))).toBe('Entregue')
    expect(deliveryGuideTabLabel(undefined)).toBe('Entregue')
    expect(deliveryGuideTabVisible('planning', undefined)).toBe(false)
    expect(deliveryGuideTabVisible('planning', guide({ state: 'none' }))).toBe(false)
    expect(deliveryGuideTabVisible('building', undefined)).toBe(true)
    expect(deliveryGuideTabVisible('implementing', guide())).toBe(true)
  })

  it('abre na prévia só com prévia saudável, guia da versão atual e rota confirmada', () => {
    const [entry] = guide().items
    expect(guideItemLink(entry!, guide(), preview)).toBe('http://h:1/tarefas')
    expect(guideItemLink(entry!, guide({ previous: true }), preview)).toBeNull()
    expect(guideItemLink(entry!, guide(), { ...preview, previewHealthy: false })).toBeNull()
    expect(guideItemLink(entry!, guide(), { ...preview, stage: 'building' })).toBeNull()
    expect(guideItemLink({ previewPath: null }, guide(), preview)).toBeNull()
    expect(guideItemLink({ previewPath: null }, guide(), { ...preview, kind: 'plugin', previewUrl: '/dashboard' })).toBe('/dashboard')
  })

  it('marca o guia como da versão anterior durante um ajuste e até a versão nova ser conferida', () => {
    const pointer = { id: 'g', checkedAt: new Date(1000), error: null }
    expect(isPreviousGuide({ stage: 'implementing', turnStartedAt: null, pointer })).toBe(true)
    expect(isPreviousGuide({ stage: 'building', turnStartedAt: new Date(2000), pointer })).toBe(true)
    expect(isPreviousGuide({ stage: 'building', turnStartedAt: new Date(500), pointer })).toBe(false)
    expect(isPreviousGuide({ stage: 'preview', turnStartedAt: new Date(2000), pointer })).toBe(false)
    expect(isPreviousGuide({ stage: 'preview', turnStartedAt: null, pointer: { ...pointer, error: 'x' } })).toBe(true)
  })
})

describe('papel "Guia da entrega"', () => {
  const pr = { agent: null, model: 'anthropic/pr', variant: null, fallbacks: [] }
  const own = { ...pr, model: 'anthropic/guia' }

  it('configuração antiga (sem o papel) herda o modelo do Pull Request', () => {
    const { guide: _guide, ...agents } = DEFAULT_AGENTIC_SETTINGS.agents
    const settings = withDefaultAgents({ agents: { ...agents, pr } }) as AgenticSettings
    const central = parseCentralConfig({ sessionDirectory: '/a', instructions: { planning: 'x' } })
    expect(central.instructions.guide).toBe('')
    expect(resolveGuideAgent(settings, central).model).toBe('anthropic/pr')
  })

  it('o Pull Request da central vale antes do global; o papel próprio vence os dois', () => {
    const settings = { ...DEFAULT_AGENTIC_SETTINGS, agents: { ...DEFAULT_AGENTIC_SETTINGS.agents, pr } }
    const base = defaultCentralConfig('/a')
    const central = { ...base, agents: { ...base.agents, pr: { ...pr, model: 'anthropic/pr-central' } } }
    expect(resolveGuideAgent(settings, central).model).toBe('anthropic/pr-central')
    expect(resolveGuideAgent(settings, { ...central, agents: { ...central.agents, guide: own } }).model).toBe('anthropic/guia')
  })

  it('não entra no seletor de modelos da mesa', () => {
    expect(WORKBENCH_MODEL_ROLES as readonly string[]).not.toContain('guide')
  })
})
