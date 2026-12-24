import { describe, expect, it } from 'vitest'
import { planEpic, recommendationReason, type PlanningEdge, type PlanningNode } from '@/features/epics/graph/planning'
import { wavesOf, type WaveEdge } from '@/features/epics/graph/waves'

const node = (key: string, change: Partial<PlanningNode> = {}): PlanningNode => ({ key, label: key.toUpperCase(), kind: 'delivery', priority: 'medium', order: key.charCodeAt(0), counted: true, concluded: false, delivered: false, estimateHours: null, ...change })
const link = (source: string, target: string, change: Partial<PlanningEdge & WaveEdge> = {}): PlanningEdge & WaveEdge => ({ source, target, type: 'code_dependency', satisfied: false, via: null, ...change })

const diamond = [link('a', 'b'), link('a', 'c'), link('b', 'd'), link('c', 'd')]

describe('planejamento pelo grafo', () => {
  it('no losango a convergência conta uma vez, e diretos e indiretos não se repetem', () => {
    const { plans } = planEpic(['a', 'b', 'c', 'd'].map((key) => node(key)), diamond)
    expect(plans.get('a')).toMatchObject({ direct: ['b', 'c'], indirect: ['d'], releases: ['b', 'c'], depth: 3 })
    expect(plans.get('b')).toMatchObject({ direct: ['d'], indirect: [], releases: [] })
  })

  it('o atalho direto não aparece também como indireto', () => {
    const { plans } = planEpic(['a', 'b', 'c'].map((key) => node(key)), [link('a', 'b'), link('b', 'c'), link('a', 'c')])
    expect(plans.get('a')).toMatchObject({ direct: ['b', 'c'], indirect: [] })
  })

  it('a ordem segue prioridade, depois o que libera, a profundidade e a ordem no épico', () => {
    const nodes = [node('a'), node('b'), node('c'), node('d'), node('u', { priority: 'urgent' })]
    expect(planEpic(nodes, [link('b', 'c'), link('b', 'd')]).order).toEqual(['u', 'b', 'a', 'c', 'd'])
  })

  it('raiz, externa, cancelada, entregue e relação de origem ficam fora da conta', () => {
    const nodes = [node('r', { kind: 'epic', counted: false }), node('x', { kind: 'external', counted: false }), node('a'), node('b'), node('c', { delivered: true }), node('k', { counted: false })]
    const { order, plans } = planEpic(nodes, [link('x', 'b'), link('a', 'b'), link('c', 'a', { satisfied: true }), link('a', 'k'), { ...link('b', 'a'), type: 'analysis_origin' }])
    expect(order).toEqual(['a', 'b'])
    // A externa ainda segura "b": concluir "a" não o libera na hora.
    expect(plans.get('a')).toMatchObject({ direct: ['b'], releases: [] })
  })

  it('caminho crítico usa horas só quando todas as pendentes têm estimativa', () => {
    const edges = [link('a', 'b'), link('c', 'd'), link('d', 'e')]
    const hours = { a: 10, b: 10, c: 1, d: 1, e: 1 }
    const nodes = Object.entries(hours).map(([key, estimateHours]) => node(key, { estimateHours }))
    expect(planEpic(nodes, edges).criticalPath).toEqual({ keys: ['a', 'b'], hours: 20, missingEstimates: 0 })
    nodes[0] = node('a')
    expect(planEpic(nodes, edges).criticalPath).toEqual({ keys: ['c', 'd', 'e'], hours: null, missingEstimates: 1 })
  })

  it('épico vazio e ciclo não travam a conta', () => {
    expect(planEpic([], [])).toMatchObject({ order: [], criticalPath: { keys: [], hours: null }, bottlenecks: [] })
    expect(planEpic([node('a'), node('b')], [link('a', 'b'), link('b', 'a')]).order).toHaveLength(2)
  })

  it('gargalos são as pendentes com mais dependentes, e a recomendação explica o motivo', () => {
    const nodes = ['a', 'b', 'c', 'd'].map((key) => node(key))
    const planning = planEpic(nodes, diamond)
    expect(planning.bottlenecks).toEqual(['a'])
    expect(recommendationReason(nodes[0]!, planning)).toBe('Libera 2 entregas na hora e ajuda a liberar mais 1 entrega, está no caminho crítico')
    expect(recommendationReason(node('z'), planEpic([node('z')], []))).toBe('Não segura outras entregas')
  })
})

describe('ondas', () => {
  it('a entrega fica depois do pré-requisito mais distante, e a externa vira condição', () => {
    const nodes = [node('x', { kind: 'external', counted: false }), ...['a', 'b', 'c', 'd'].map((key) => node(key))]
    const { waves, conditions } = wavesOf(nodes, [link('a', 'b'), link('b', 'c'), link('a', 'c'), link('x', 'd')])
    expect(waves.map((wave) => wave.keys)).toEqual([['a', 'd'], ['b'], ['c']])
    expect(conditions.get('d')).toEqual(['X'])
  })

  it('a dependência entregue mantém a onda, e a liberada por exceção não', () => {
    const nodes = [node('a', { delivered: true }), node('b'), node('c')]
    const { waveOf } = wavesOf(nodes, [link('a', 'b', { satisfied: true, via: 'delivery' }), link('a', 'c', { satisfied: true, via: 'exception' })])
    expect([waveOf.get('b'), waveOf.get('c')]).toEqual([2, 1])
  })
})
