import { describe, expect, it } from 'vitest'
import { createSceneBuilder } from '@/features/epics/components/graph/graph-scene'
import { epicProgress } from '@/features/epics/progress'
import { diagnosticOf, evolutionPlaces } from '@/features/epics/graph/evolution'
import { planEpic } from '@/features/epics/graph/planning'
import { projectEdges, type DependencyLink } from '@/features/epics/graph/project'
import { sampleGraph, sampleLink, sampleNode } from '@/features/epics/graph/sample'
import type { GraphAnalysisDto, GraphEvolutionDto, GraphNodeDto, GraphProposalDto } from '@/features/epics/graph/types'
import { epicGraphViewSchema } from '@/features/epics/graph/view-state'
import { wavesOf } from '@/features/epics/graph/waves'

/** Análises, propostas e tarefas originadas no grafo (OPE-278): informação à direita, sem efeito na execução. */

const base = sampleGraph(3)
const root = base.nodes[0]!
const analysis = (id: string, change: Partial<GraphAnalysisDto> = {}): GraphAnalysisDto => ({ key: `analysis:${id}`, id, status: 'completed', stage: 'validating', message: null, engine: 'opex', modelLabel: 'Modelo', window: { from: '2026-12-17T00:00:00.000Z', to: '2026-12-24T00:00:00.000Z' }, whole: false, taskIds: ['a'], uncheckedIds: [], findings: 1, proposals: 1, createdAt: '2026-12-24T00:00:00.000Z', finishedAt: null, ...change })
const proposal = (id: string, analysisKey: string, change: Partial<GraphProposalDto> = {}): GraphProposalDto => ({ key: `proposal:${id}`, id, analysisKey, status: 'open', title: `Proposta ${id}`, type: 'fix', severity: 'high', code: 'A', operationKey: null, createdTaskId: null, edited: false, ...change })
const evolution = (change: Partial<GraphEvolutionDto> = {}): GraphEvolutionDto => ({ analyses: [], proposals: [], origins: [], ...change })

const build = (nodes: GraphNodeDto[], links: DependencyLink[], evo: GraphEvolutionDto, { waves = false, collapseDone = false } = {}) => {
  const all = [root, ...nodes]
  const edges = projectEdges(root.key, all, links)
  return createSceneBuilder()({ nodes: all, edges, epic: base.epic, rootKey: root.key, collapseDone, waveOf: waves ? wavesOf(all, edges).waveOf : null, evolution: evo })
}
const A = sampleNode('a')
const B = sampleNode('b')
const links = [sampleLink(A.key, B.key)]
const relations = (scene: ReturnType<typeof build>) => scene.edges.map(({ type, source, target }) => `${type} ${source} ${target}`)

describe('ligações', () => {
  it('entrega → análise → proposta, e a tarefa aprovada parte da análise no lugar da raiz', () => {
    const born = sampleNode('nova')
    const scene = build([A, B, born], links, evolution({ analyses: [analysis('r1')], proposals: [proposal('p1', 'analysis:r1')], origins: [{ taskId: 'nova', analysisKey: 'analysis:r1', proposalId: 'p2', findings: 1, operationKey: null }] }))
    expect(relations(scene)).toEqual(expect.arrayContaining([`analysis_scope ${A.key} analysis:r1`, 'analysis_proposal analysis:r1 proposal:p1', `analysis_origin analysis:r1 ${born.key}`]))
    expect(scene.edges.some(({ type, target }) => type === 'membership' && target === born.key)).toBe(false)
  })

  it('a origem não é dependência: não bloqueia, não entra em onda nem em caminho crítico', () => {
    const born = sampleNode('nova')
    const all = [root, A, B, born]
    const edges = projectEdges(root.key, all, links)
    expect(edges.filter(({ type, target }) => type !== 'membership' && target === born.key)).toEqual([])
    expect(wavesOf(all, edges).waveOf.get(born.key)).toBe(wavesOf(all, edges).waveOf.get(A.key))
    expect(planEpic(all, edges).criticalPath.keys).not.toContain(born.key)
  })

  it('análise sem entregas do épico parte da raiz; entrega recolhida vira o grupo', () => {
    expect(relations(build([A, B], links, evolution({ analyses: [analysis('r1', { taskIds: [] })] })))).toContain(`analysis_scope ${root.key} analysis:r1`)
    const done = ['x', 'y'].map((id) => sampleNode(id, { concluded: true, delivered: true }))
    const scene = build([...done, A], [], evolution({ analyses: [analysis('r1', { taskIds: ['x', 'y'] })] }), { collapseDone: true })
    expect(scene.collapsed).not.toBeNull()
    expect(relations(scene).filter((item) => item.startsWith('analysis_scope'))).toEqual([`analysis_scope ${scene.collapsed!.key} analysis:r1`])
  })
})

describe('posições', () => {
  const positions = (scene: ReturnType<typeof build>, keys: string[]) => keys.map((key) => scene.layout.get(key))

  it('análise, propostas e aprovação não movem o que já estava na tela', () => {
    const before = build([A, B], links, evolution())
    const kept = [root.key, A.key, B.key]
    const analyses = [analysis('r1')]
    const proposed = build([A, B], links, evolution({ analyses, proposals: [proposal('p1', 'analysis:r1'), proposal('p2', 'analysis:r1')] }))
    expect(positions(proposed, kept)).toEqual(positions(before, kept))
    const right = Math.max(...kept.map((key) => before.layout.get(key)!.x + before.layout.get(key)!.width))
    expect(proposed.layout.get('analysis:r1')!.x).toBeGreaterThan(right)

    const born = sampleNode('nova')
    const approved = build([A, B, born], links, evolution({ analyses, proposals: [proposal('p2', 'analysis:r1')], origins: [{ taskId: 'nova', analysisKey: 'analysis:r1', proposalId: 'p1', findings: 1, operationKey: null }] }))
    expect(positions(approved, [...kept, 'proposal:p2'])).toEqual(positions(proposed, [...kept, 'proposal:p2']))
    // A tarefa ocupa o lugar exato da proposta.
    expect(approved.layout.get(born.key)).toMatchObject({ x: proposed.layout.get('proposal:p1')!.x, y: proposed.layout.get('proposal:p1')!.y })
  })

  it('quem depende da tarefa originada vai para depois dela, e um ciclo gravado não trava', () => {
    const [born, next] = [sampleNode('nova'), sampleNode('depois')]
    const origins = [{ taskId: 'nova', analysisKey: 'analysis:r1', proposalId: 'p1', findings: 1, operationKey: null }]
    const evo = evolution({ analyses: [analysis('r1')], origins })
    const places = (extra: DependencyLink[]) => evolutionPlaces([root, born, next], projectEdges(root.key, [root, born, next], [sampleLink(born.key, next.key), ...extra]), evo)
    expect(places([]).get(next.key)).toMatchObject({ group: 0, column: 2 })
    expect(places([sampleLink(next.key, born.key)]).size).toBe(3)
  })

  it('em ondas os diagnósticos ficam numa coluna final, sem linhas, e nada se sobrepõe', () => {
    const scene = build([A, B, sampleNode('nova')], links, evolution({ analyses: [analysis('r1'), analysis('r2')], proposals: [proposal('p1', 'analysis:r1')], origins: [{ taskId: 'nova', analysisKey: 'analysis:r2', proposalId: 'p2', findings: 1, operationKey: null }] }), { waves: true })
    expect(scene.edges.some(({ type }) => type.startsWith('analysis_'))).toBe(false)
    const boxes = [...scene.layout.values()]
    for (const one of boxes) for (const other of boxes) if (one !== other) expect(one.x < other.x + other.width && other.x < one.x + one.width && one.y < other.y + other.height && other.y < one.y + one.height).toBe(false)
  })
})

it('proposta não conta no progresso e a preferência antiga abre no modo Desenvolvimento', () => {
  const evo = evolution({ analyses: [analysis('r1')], proposals: [proposal('p1', 'analysis:r1')] })
  const scene = build([A, B], links, evo)
  expect(scene.nodes.map(({ key }) => key)).toEqual([root.key, A.key, B.key])
  expect(epicProgress(scene.nodes.filter(({ counted }) => counted).map((node) => ({ concluded: node.concluded, delivered: node.delivered, archived: false, cancelled: false, blocked: false, active: false }))).total).toBe(2)
  expect(diagnosticOf(evo, 'proposal:p1')).toMatchObject({ kind: 'proposal' })
  expect(diagnosticOf(evo, A.key)).toBeNull()
  expect(epicGraphViewSchema.parse({ minimap: false })).toMatchObject({ mode: 'development', minimap: false })
})
