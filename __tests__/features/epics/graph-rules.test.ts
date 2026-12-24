import { describe, expect, it } from 'vitest'
import { WORKBENCH_STAGES } from '@/features/agentic/constants'
import { nodeActions, primaryAction } from '@/features/epics/graph/actions'
import { COLLAPSED_KEY, collapseFinished, collapsibleKeys } from '@/features/epics/graph/collapse'
import { deliveryStateOf, needsAttention } from '@/features/epics/graph/delivery-state'
import { focusOf, walk } from '@/features/epics/graph/focus'
import { BOX_MARGIN, layoutGraph, layoutSignature, placeManual, type NodeBox } from '@/features/epics/graph/layout'
import { NODE_KINDS } from '@/features/epics/graph/node-kinds'
import { miniGraph, projectEdges } from '@/features/epics/graph/project'
import { dependencyEdges, linkCounts, redundantEdges, RELATION_RULES, toDependency } from '@/features/epics/graph/relations'
import { sampleGraph, sampleLink, sampleNode, sampleWorkbench } from '@/features/epics/graph/sample'
import type { EpicGraphDto, GraphNodeDto } from '@/features/epics/graph/types'
import { TONE_CLASSES } from '@/features/epics/components/graph/tones'
import { findCycle } from '@/features/epics/dependency-graph'

const ROOT = sampleNode('raiz', { kind: 'epic', counted: false })
const done = { concluded: true, delivered: true }
const satisfied = { satisfied: true, via: 'delivery', reason: null, message: null } as const
const blocker = { key: 'task:x', label: 'OPE-1', message: 'PR aberto, ainda sem merge' }
const sized = (graph: Pick<EpicGraphDto, 'nodes'>) => graph.nodes.map((node) => ({ key: node.key, width: NODE_KINDS[node.kind].width, height: NODE_KINDS[node.kind].height }))
const edgesOf = (nodes: GraphNodeDto[], links: ReturnType<typeof sampleLink>[]) => projectEdges(ROOT.key, nodes, links)

describe('projeção', () => {
  it('liga a raiz só às entregas iniciais; pré-requisito externo não tira a filiação', () => {
    const nodes = [ROOT, sampleNode('a'), sampleNode('b'), sampleNode('c'), sampleNode('x', { kind: 'external' })]
    const edges = edgesOf(nodes, [sampleLink('task:a', 'task:b'), sampleLink('task:x', 'task:c')])
    expect(edges.filter((edge) => edge.type === 'membership').map((edge) => edge.target)).toEqual(['task:a', 'task:c'])
    expect(dependencyEdges(edges)).toHaveLength(2)
  })

  it('ignora ligação repetida ou com ponta ausente', () => {
    const nodes = [ROOT, sampleNode('a'), sampleNode('b')]
    const edges = edgesOf(nodes, [sampleLink('task:a', 'task:b'), sampleLink('task:a', 'task:b'), sampleLink('task:sumiu', 'task:b')])
    expect(dependencyEdges(edges)).toHaveLength(1)
  })

  it('só a dependência de código é editável e afeta a prontidão', () => {
    expect(Object.entries(RELATION_RULES).filter(([, rules]) => rules.editable || rules.affectsReadiness).map(([type]) => type)).toEqual(['code_dependency'])
  })

  it('a miniatura não leva título nem código', () => {
    const { nodes, edges } = sampleGraph(6)
    expect(Object.keys(miniGraph(nodes, edges).nodes[0]!).sort()).toEqual(['key', 'kind', 'tone'])
  })
})

describe('estado da entrega', () => {
  it('disponível é azul e entregue é verde em todas as partes do cartão', () => {
    const available = TONE_CLASSES[deliveryStateOf(sampleNode('a')).tone]
    const delivered = TONE_CLASSES[deliveryStateOf(sampleNode('a', done)).tone]
    for (const part of ['badge', 'border', 'text', 'fill'] as const) {
      expect(available[part], part).toMatch(/-info\b/)
      expect(available[part], part).not.toContain('success')
      expect(delivered[part], part).toMatch(/-success\b/)
    }
  })

  it('toda etapa da mesa tem estado e ação', () => {
    for (const stage of WORKBENCH_STAGES) {
      const state = deliveryStateOf(sampleNode('a', { workbench: sampleWorkbench(stage) }))
      expect(state.label, stage).toBeTruthy()
      expect(state.action, stage).not.toBe('start')
    }
  })

  it.each([
    ['disponível', {}, 'available', 'start'],
    ['bloqueada', { blockers: [blocker] }, 'blocked', 'view-dependencies'],
    ['na fila', { queue: { centralId: 'c', position: 2 } }, 'queued', 'view-queue'],
    ['bloqueada na fila', { queue: { centralId: 'c', position: null }, blockers: [blocker] }, 'blocked', 'view-dependencies'],
    ['entregue', done, 'delivered', 'view-delivery'],
    ['concluída sem merge', { concluded: true }, 'concluded_unproven', 'view-delivery'],
    ['cancelada', { cancelled: true, concluded: true }, 'cancelled', 'view-history'],
    ['arquivada', { archived: true }, 'archived', 'view-history'],
    ['plano pronto', { workbench: sampleWorkbench('plan_review') }, 'plan_ready', 'review-plan'],
    ['decisão no plano', { workbench: sampleWorkbench('plan_review', { pendingDecisions: 1 }) }, 'needs_decision', 'resolve'],
    ['pergunta pendente', { workbench: sampleWorkbench('implementing', { runState: 'running', pendingRequests: 1 }) }, 'needs_decision', 'resolve'],
    ['falha', { workbench: sampleWorkbench('building', { runState: 'failed' }) }, 'failed', 'view-error'],
    ['prévia', { workbench: sampleWorkbench('preview') }, 'preview_ready', 'open-preview'],
    ['prévia sem endereço', { workbench: sampleWorkbench('preview', { previewUrl: null }) }, 'preview_ready', 'follow'],
    ['PR', { workbench: sampleWorkbench('pr_open') }, 'pr_open', 'open-pr'],
    ['aguardando vaga', { workbench: sampleWorkbench('done', { waitingSlot: true }) }, 'waiting_slot', 'follow'],
  ] as [string, Partial<GraphNodeDto>, string, string][])('%s', (_name, change, id, action) => {
    expect(deliveryStateOf(sampleNode('a', change))).toMatchObject({ id, action })
  })

  it('mesa ativa com pré-requisito pendente mantém o estado e avisa', () => {
    const state = deliveryStateOf(sampleNode('a', { workbench: sampleWorkbench('implementing', { runState: 'running' }), blockers: [blocker] }))
    expect(state.id).toBe('working')
    expect(state.warning).toContain('OPE-1')
  })

  it('conta como intervenção só o que espera o dono', () => {
    expect(needsAttention({ id: 'plan_ready' })).toBe(true)
    expect(needsAttention({ id: 'working' })).toBe(false)
  })
})

describe('ações', () => {
  const ids = (node: GraphNodeDto, epicActive = true) => nodeActions(node, { epicActive }).map((item) => item.id)

  it('a raiz e a externa nunca abrem mesa', () => {
    expect(primaryAction(ROOT)).toBeNull()
    expect(ids(ROOT)).not.toContain('start')
    expect(ids(sampleNode('x', { kind: 'external' }))).not.toContain('start')
  })

  it('a raiz edita, sincroniza e só conclui com tudo terminado; encerrada, reabre', () => {
    expect(ids(ROOT)).toEqual(expect.arrayContaining(['edit-epic', 'sync-epic']))
    expect(ids(ROOT)).not.toContain('conclude-epic')
    expect(nodeActions(ROOT, { epicActive: true, epicComplete: true }).map((item) => item.id)).toContain('conclude-epic')
    const closed = nodeActions(ROOT, { epicActive: false, epicComplete: true }).map((item) => item.id)
    expect(closed).toContain('reopen-epic')
    expect(closed).not.toContain('conclude-epic')
    expect(closed).not.toContain('create-dependent')
  })

  it('a externa leva ao épico dela, à tarefa ou à issue', () => {
    const external = sampleNode('x', { kind: 'external' })
    expect(primaryAction({ ...external, epic: { id: 'e', code: 'OPE-9', title: 'Outro' } })?.id).toBe('open-epic')
    expect(primaryAction(external)?.id).toBe('open-task')
    expect(primaryAction({ ...external, task: null, issue: { repo: 'a/b', number: 1, url: 'u', state: 'open' } })?.id).toBe('open-issue')
  })

  it('transferir, desvincular e arquivar pedem confirmação; épico encerrado não muda a estrutura', () => {
    const node = sampleNode('a')
    expect(nodeActions(node, { epicActive: true }).filter((item) => item.confirm).map((item) => item.id)).toEqual(['transfer', 'unlink', 'archive'])
    expect(nodeActions(node, { epicActive: false }).some((item) => item.group === 'structure' || item.group === 'danger')).toBe(false)
  })

  it('não repete a ação principal nem arquiva tarefa com mesa aberta', () => {
    const list = ids(sampleNode('a', { blockers: [blocker], workbench: sampleWorkbench('implementing') }))
    expect(new Set(list).size).toBe(list.length)
    expect(list).not.toContain('archive')
  })
})

describe('recolher entregues', () => {
  it('mantém visível quem ainda bloqueia', () => {
    const nodes = [ROOT, sampleNode('a', done), sampleNode('b', done), sampleNode('c', { concluded: true }), sampleNode('d')]
    const edges = edgesOf(nodes, [sampleLink('task:a', 'task:b', satisfied), sampleLink('task:b', 'task:d', satisfied), sampleLink('task:c', 'task:d')])
    const result = collapseFinished(nodes, edges, ROOT.key)
    expect(result.collapsed).toMatchObject({ count: 2, members: ['task:a', 'task:b'] })
    expect(result.nodes.map((node) => node.key)).toEqual([ROOT.key, 'task:c', 'task:d'])
    expect(result.edges.some((edge) => edge.source === COLLAPSED_KEY && edge.target === 'task:d')).toBe(true)
  })

  it('não recolhe quem veio depois de uma entrega visível', () => {
    const nodes = [ROOT, sampleNode('a', { concluded: true }), sampleNode('b', done), sampleNode('c')]
    const edges = edgesOf(nodes, [sampleLink('task:a', 'task:b'), sampleLink('task:a', 'task:c')])
    expect(collapsibleKeys(nodes, edges).size).toBe(0)
  })

  it.each([25, 50, 100])('não cria ciclo com %i entregas', (count) => {
    const graph = sampleGraph(count)
    const { edges } = collapseFinished(graph.nodes, graph.edges, graph.nodes[0]!.key)
    const links = edges.map(toDependency)
    expect(links.some((edge, index) => findCycle(links.filter((_, other) => other !== index), edge))).toBe(false)
  })

  it('a externa some só quando atendia apenas recolhidas', () => {
    const external = sampleNode('x', { kind: 'external', delivered: true })
    const nodes = [ROOT, sampleNode('a', done), sampleNode('b', done), sampleNode('c'), external]
    const only = edgesOf(nodes, [sampleLink('task:x', 'task:a', satisfied)])
    const shared = edgesOf(nodes, [sampleLink('task:x', 'task:a', satisfied), sampleLink('task:x', 'task:c', satisfied)])
    expect(collapseFinished(nodes, only, ROOT.key).nodes.some((node) => node.key === 'task:x')).toBe(false)
    expect(collapseFinished(nodes, shared, ROOT.key).nodes.some((node) => node.key === 'task:x')).toBe(true)
  })
})

describe('foco e teclado', () => {
  const nodes = [ROOT, sampleNode('a'), sampleNode('b'), sampleNode('c'), sampleNode('d')]
  const edges = edgesOf(nodes, [sampleLink('task:a', 'task:b'), sampleLink('task:b', 'task:c'), sampleLink('task:a', 'task:c')])

  it('direto traz os vizinhos; cadeia traz tudo antes e depois', () => {
    expect([...focusOf(edges, 'task:b', 'direct').nodes].sort()).toEqual(['task:a', 'task:b', 'task:c'])
    expect([...focusOf(edges, 'task:c', 'chain').nodes].sort()).toEqual(['task:a', 'task:b', 'task:c', ROOT.key].sort())
    expect(focusOf(edges, 'task:c', 'chain').nodes.has('task:d')).toBe(false)
  })

  it('marca como redundante só o atalho de um caminho mais longo', () => {
    expect([...redundantEdges(edges)]).toEqual(['code_dependency:task:a->task:c'])
  })

  it('as setas seguem as ligações e a camada', () => {
    const placed = [...layoutGraph(sized({ nodes }), edges).values()]
    expect(walk(edges, placed, 'task:b', 'left')).toBe('task:a')
    expect(walk(edges, placed, 'task:b', 'right')).toBe('task:c')
    expect([walk(edges, placed, 'task:a', 'up'), walk(edges, placed, 'task:a', 'down')]).toContain('task:d')
    expect(walk(edges, placed, ROOT.key, 'left')).toBeNull()
  })
})

describe('layout', () => {
  const collisions = (boxes: NodeBox[]) => boxes.flatMap((a, index) => boxes.slice(index + 1).filter((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).map((b) => `${a.key} × ${b.key}`))

  it.each([
    [25, 0],
    [50, 0],
    [100, 0],
    [24, 58],
  ])('%i entregas (%i dependências): sem sobreposição e pré-requisito à esquerda', (count, links) => {
    const graph = sampleGraph(count, links)
    if (links) expect(dependencyEdges(graph.edges).filter((edge) => edge.source.startsWith('task:'))).toHaveLength(links)
    const layout = layoutGraph(sized(graph), graph.edges)
    expect(layout.size).toBe(graph.nodes.length)
    expect(collisions([...layout.values()])).toEqual([])
    for (const edge of graph.edges) {
      const source = layout.get(edge.source)!
      expect(source.x + source.width, edge.id).toBeLessThanOrEqual(layout.get(edge.target)!.x)
    }
  })

  it('posição manual fica onde está e só os automáticos se afastam, na vertical', () => {
    const graph = sampleGraph(25)
    const layout = layoutGraph(sized(graph), graph.edges)
    const target = layout.get('task:amostra-8')!
    const placed = placeManual(layout, { 'task:amostra-1': { x: target.x, y: target.y } })
    expect(placed.get('task:amostra-1')).toMatchObject({ x: target.x, y: target.y })
    expect(placed.get('task:amostra-8')!.y).toBeGreaterThanOrEqual(target.y + target.height + BOX_MARGIN)
    expect(collisions([...placed.values()])).toEqual([])
    for (const [key, box] of layout) if (key !== 'task:amostra-1') expect(placed.get(key)!.x).toBe(box.x)
  })

  it('progresso não muda a assinatura; uma ligação muda', () => {
    const graph = sampleGraph(10)
    const progressed = graph.nodes.map((node) => ({ ...node, concluded: true }))
    expect(layoutSignature(sized({ nodes: progressed }), graph.edges)).toBe(layoutSignature(sized(graph), graph.edges))
    expect(layoutSignature(sized(graph), graph.edges.slice(1))).not.toBe(layoutSignature(sized(graph), graph.edges))
  })
})

describe('linkCounts', () => {
  it('conta pré-requisitos resolvidos e quem ainda espera, sem a filiação', () => {
    const nodes = [ROOT, sampleNode('a'), sampleNode('b'), sampleNode('c')]
    const edges = projectEdges(ROOT.key, nodes, [sampleLink('task:a', 'task:c', { satisfied: true }), sampleLink('task:b', 'task:c')])
    const counts = linkCounts(edges)
    expect(counts.get('task:c')).toEqual({ done: 1, total: 2, unlocks: 0 })
    expect(counts.has('task:a')).toBe(false)
    expect(counts.get('task:b')?.unlocks).toBe(1)
    expect(counts.has(ROOT.key)).toBe(false)
  })
})
