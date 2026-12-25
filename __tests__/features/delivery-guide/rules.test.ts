import { describe, expect, it } from 'vitest'
import { DEFAULT_AGENTIC_SETTINGS, defaultCentralConfig, withDefaultAgents, type AgenticSettings } from '@/features/agentic/schemas'
import { parseCentralConfig, resolveGuideAgent } from '@/features/agentic/logic'
import { WORKBENCH_MODEL_ROLES } from '@/features/agentic/constants'
import { parseGuide, technicalItems } from '@/features/delivery-guide/parse'
import { decideGuidePermission, isAllowedGuideCommand } from '@/features/delivery-guide/permission-policy'
import { nextPageRoute, previewLink, safePreviewPath } from '@/features/delivery-guide/preview-link'
import type { DeliveryGuideDto } from '@/features/delivery-guide/types'
import { deliveryGuideTabLabel, deliveryGuideTabVisible, guideForWorkbench, guideItemLink, isPreviousGuide, previousGuideText } from '@/features/delivery-guide/view-state'

const item = (patch: Record<string, unknown> = {}) => ({ title: 'Botão Exportar', where: 'Tarefas, no topo', steps: ['Clique em Exportar'], expected: 'O arquivo baixa', ...patch })
const answer = (items: unknown[]) => `Pronto.\n\`\`\`json\n${JSON.stringify({ items })}\n\`\`\``

describe('resposta do agente', () => {
  it('lê a lista, completa os campos opcionais e tira só a repetição idêntica', () => {
    const parsed = parseGuide(answer([item(), item({ title: 'botão  exportar' }), item({ where: 'Orçamentos, no topo' }), item({ title: 'Filtro novo', route: { path: '/tarefas', file: 'src/app/tarefas/page.tsx' } })]))
    expect(parsed.ok && parsed.items.map((entry) => entry.title)).toEqual(['Botão Exportar', 'Botão Exportar', 'Filtro novo'])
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
  const TREE = 'a'.repeat(40)
  const BASE = 'b'.repeat(40)
  const scope = { tree: TREE, base: BASE }

  it.each([
    `git diff --stat ${BASE} ${TREE}`,
    `git diff ${BASE} ${TREE} -- 'src/a.ts'`,
    `git show '${TREE}:src/app/page.tsx'`,
    `git show ${BASE}:src/a.ts`,
    `git grep -n 'Entregue (' ${TREE} -- ':(top)src'`,
    `git grep -n '/tarefas' ${TREE}`,
    `git grep -inC3 'texto' ${TREE}`,
    `git grep -n -A 3 -e '-x' ${TREE}`,
    `git ls-tree -r --name-only ${TREE} src/`,
  ])('libera %s', (command) => {
    expect(isAllowedGuideCommand(command, scope)).toBe(true)
  })

  it.each([
    // Sem a versão reservada: leria o checkout ativo.
    "git grep -n 'texto'",
    "git grep -n 'texto' -- src",
    "git grep --cached 'texto'",
    `git grep --untracked 'texto' ${TREE}`,
    'git diff',
    `git diff ${TREE}`,
    'git show',
    // Outra versão, por nome, hash, abreviação ou junto da reservada.
    "git grep -n 'texto' HEAD",
    `git grep -n 'texto' ${'c'.repeat(40)}`,
    `git grep -n 'texto' ${TREE.slice(0, 12)}`,
    `git grep -n 'texto' ${TREE} HEAD`,
    `git grep -n 'texto' ${TREE} src/a.ts`,
    `git grep -e 'texto' ${TREE} HEAD`,
    'git show HEAD:src/a.ts',
    'git show :src/a.ts',
    `git show ${TREE}:src/a.ts HEAD:src/a.ts`,
    `git diff ${BASE} HEAD`,
    `git diff ${TREE} ${BASE}`,
    `git diff ${BASE} ${TREE} HEAD`,
    'git ls-tree HEAD',
    `git log ${TREE}`,
    'git log -3',
    // Escrita, execução e comando composto.
    `git show ${TREE}:a > /tmp/x`,
    `git show ${TREE}:a; rm -rf .`,
    `git show ${TREE}:a && git push`,
    `git show ${TREE}:a | sh`,
    `git show $(whoami) ${TREE}:a`,
    `git show "\`id\`"`,
    `git show ${TREE}:a\nrm x`,
    `git diff --output=x ${BASE} ${TREE}`,
    `git diff --outp x ${BASE} ${TREE}`,
    `git diff --ext-diff ${BASE} ${TREE}`,
    `git diff --no-index ${BASE} ${TREE}`,
    'git diff /etc/passwd /etc/hosts',
    `git diff ${BASE} ${TREE} -- '../a' '../b'`,
    `git grep -Ovim x ${TREE}`,
    `git grep -nf padroes ${TREE}`,
    `git grep --file=padroes ${TREE}`,
    `git grep --open-files-in-pager=sh x ${TREE}`,
    `git grep - x ${TREE}`,
    `git grep -A ${TREE} x ${TREE}`,
    `git -c alias.show=!sh show ${TREE}`,
    'git commit -m x',
    'git push',
    'cat .env',
    `git show '${TREE}:a`,
  ])('recusa %s', (command) => {
    expect(isAllowedGuideCommand(command, scope)).toBe(false)
  })

  it('só decide por um comando de terminal por vez', () => {
    const read = `git show ${TREE}:a`
    expect(decideGuidePermission({ action: 'shell', resources: [read] }, scope)).toBe('once')
    expect(decideGuidePermission({ action: 'shell', resources: [read, read] }, scope)).toBe('reject')
    expect(decideGuidePermission({ action: 'shell', resources: ['*'] }, scope)).toBe('reject')
    expect(decideGuidePermission({ action: 'edit', resources: [read] }, scope)).toBe('reject')
    expect(decideGuidePermission({ action: 'subagent', resources: [read] }, scope)).toBe('reject')
  })
})

describe('aba e botão', () => {
  const guide = (patch: Partial<DeliveryGuideDto> = {}): DeliveryGuideDto => ({ state: 'done', ticket: 1, previous: false, onPreview: true, checking: false, omitted: 0, items: [{ title: 'A', where: 'B', requirements: [], steps: ['C'], expected: 'D', previewPath: '/tarefas' }], error: null, model: null, startedAt: null, finishedAt: null, canGenerate: false, ...patch })
  const preview = { stage: 'preview' as const, kind: 'repo' as const, previewUrl: 'http://h:1', previewHealthy: true, guideTicket: 1 }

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
    // Guia da versão atual, mas a prévia no ar foi construída com outra.
    expect(guideItemLink(entry!, guide({ onPreview: false }), preview)).toBeNull()
    expect(guideItemLink({ previewPath: null }, guide({ onPreview: false }), { ...preview, kind: 'plugin', previewUrl: '/dashboard' })).toBeNull()
    expect(guideItemLink(entry!, guide(), { ...preview, stage: 'building' })).toBeNull()
    expect(guideItemLink({ previewPath: null }, guide(), preview)).toBeNull()
    expect(guideItemLink({ previewPath: null }, guide(), { ...preview, kind: 'plugin', previewUrl: '/dashboard' })).toBe('/dashboard')
  })

  it('marca o guia como da versão anterior durante um ajuste e até a versão nova ser conferida', () => {
    const pointer = { id: 'g', ticket: 2, checkedAt: new Date(1000), error: null }
    expect(isPreviousGuide({ stage: 'implementing', turnStartedAt: null, pointer, ticket: 2, fingerprint: 'v1' })).toBe(true)
    expect(isPreviousGuide({ stage: 'building', turnStartedAt: new Date(2000), pointer, ticket: 2, fingerprint: 'v1' })).toBe(true)
    expect(isPreviousGuide({ stage: 'building', turnStartedAt: new Date(500), pointer, ticket: 2, fingerprint: 'v1' })).toBe(false)
    expect(isPreviousGuide({ stage: 'preview', turnStartedAt: new Date(2000), pointer, ticket: 2, fingerprint: 'v1' })).toBe(false)
    expect(isPreviousGuide({ stage: 'preview', turnStartedAt: null, pointer: { ...pointer, error: 'x' }, ticket: 2, fingerprint: 'v1' })).toBe(true)
    expect(isPreviousGuide({ stage: 'opening_pr', turnStartedAt: new Date(2000), pointer, ticket: 2, fingerprint: 'v1' })).toBe(true)
    // Prévia publicada depois da última conferência.
    expect(isPreviousGuide({ stage: 'preview', turnStartedAt: null, pointer, ticket: 3, fingerprint: 'v1' })).toBe(true)
    // Código conferido diferente do que o guia descreve; referência antiga, sem a versão, não compara.
    expect(isPreviousGuide({ stage: 'preview', turnStartedAt: null, pointer: { ...pointer, version: { fingerprint: 'v2' } }, ticket: 2, fingerprint: 'v1' })).toBe(true)
    expect(isPreviousGuide({ stage: 'preview', turnStartedAt: null, pointer: { ...pointer, version: { fingerprint: 'v1' } }, ticket: 2, fingerprint: 'v1' })).toBe(false)
  })

  it('explica por que o guia é o anterior, sem prometer que ele se refaz sozinho', () => {
    expect(previousGuideText({ checking: true, error: null }, 'preview')).toContain('sendo conferida')
    expect(previousGuideText({ checking: false, error: 'sem worktree' }, 'preview')).toContain('sem worktree')
    expect(previousGuideText({ checking: false, error: null }, 'implementing')).toContain('você poderá gerar')
    expect(previousGuideText({ checking: false, error: null }, 'pr_open')).toBe('O código mudou depois deste guia. Ele não é refeito sozinho.')
  })

  it('resposta anterior à mesa vira conferência, nunca geração', () => {
    expect(guideForWorkbench(guide({ state: 'empty', items: [] }), 2)).toMatchObject({ state: 'empty', previous: true, checking: true, canGenerate: false })
    expect(guideForWorkbench(guide({ state: 'failed', items: [], canGenerate: true }), 2)).toMatchObject({ state: 'failed', canGenerate: false })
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
