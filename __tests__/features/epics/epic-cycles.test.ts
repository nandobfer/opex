import { describe, expect, it } from 'vitest'
import { createSceneBuilder } from '@/features/epics/components/graph/graph-scene'
import { developmentState, type DevelopmentFacts } from '@/features/epics/development-state'
import { cycleHolding, settledCycles } from '@/features/epics/graph/cycles'
import { projectEdges, type DependencyLink } from '@/features/epics/graph/project'
import { sampleGraph, sampleLink, sampleNode } from '@/features/epics/graph/sample'
import type { GraphAnalysisDto, GraphCycleDto, GraphEvolutionDto, GraphNodeDto, GraphOriginDto } from '@/features/epics/graph/types'
import { epicGraphViewSchema } from '@/features/epics/graph/view-state'
import { wavesOf } from '@/features/epics/graph/waves'

/** Ciclos encerrados num só cartão do grafo e estado de desenvolvimento do épico (OPE-279). */

const base = sampleGraph(3)
const root = base.nodes[0]!
const analysis = (id: string, change: Partial<GraphAnalysisDto> = {}) => ({ key: `analysis:${id}`, id, status: 'completed', stage: 'validating', message: null, engine: 'opex', modelLabel: 'Modelo', window: { from: '2026-12-17T00:00:00.000Z', to: '2026-12-24T00:00:00.000Z' }, whole: false, taskIds: ['a'], uncheckedIds: [], findings: 1, proposals: 1, createdAt: '2026-12-24T00:00:00.000Z', finishedAt: null, ...change }) as GraphAnalysisDto
const cycle = (id: string, number: number, superseded = true) => ({ key: `cycle:${id}`, number, analysisKey: `analysis:${id}`, superseded }) as GraphCycleDto
const origin = (taskId: string, run: string, change: Partial<GraphOriginDto> = {}): GraphOriginDto => ({ taskId, analysisKey: `analysis:${run}`, proposalId: `p-${taskId}`, findings: 1, operationKey: null, ...change })
const evolution = (change: Partial<GraphEvolutionDto> = {}): GraphEvolutionDto => ({ analyses: [analysis('r1'), analysis('r2')], proposals: [], origins: [origin('fix', 'r1')], cycles: [cycle('r1', 1), cycle('r2', 2, false)], ...change })

const done = { concluded: true, delivered: true }
const [A, FIX, NEXT] = [sampleNode('a', done), sampleNode('fix', done), sampleNode('next')]

const build = (nodes: GraphNodeDto[], links: DependencyLink[], evo: GraphEvolutionDto, { collapse = true, waves = false } = {}) => {
  const all = [root, ...nodes]
  const edges = projectEdges(root.key, all, links)
  return createSceneBuilder()({ nodes: all, edges, epic: base.epic, rootKey: root.key, collapseDone: false, waveOf: waves ? wavesOf(all, edges).waveOf : null, evolution: evo, cycles: collapse ? settledCycles(all, evo) : [] })
}
const relations = (scene: ReturnType<typeof build>) => scene.edges.map(({ type, source, target }) => `${type} ${source} ${target}`)

describe('o que pode recolher', () => {
  const keys = (nodes: GraphNodeDto[], change: Partial<GraphEvolutionDto> = {}) => settledCycles(nodes, evolution(change)).map(({ key }) => key)

  it('só o ciclo já reavaliado e sem pendência', () => {
    expect(keys([A, FIX])).toEqual(['cycle:r1'])
    expect(keys([A, sampleNode('fix')])).toEqual([])
    expect(keys([A, FIX], { origins: [origin('fix', 'r1', { operationKey: 'op' })] })).toEqual([])
    expect(keys([A, FIX], { proposals: [{ key: 'proposal:p', analysisKey: 'analysis:r1' }] as GraphEvolutionDto['proposals'] })).toEqual([])
  })

  it('a busca acha o ciclo que guarda a análise ou a tarefa recolhida', () => {
    const groups = settledCycles([A, FIX], evolution())
    expect([FIX.key, 'analysis:r1', 'cycle:r1', A.key, null].map((key) => cycleHolding(groups, key))).toEqual(['cycle:r1', 'cycle:r1', 'cycle:r1', null, null])
  })
})

describe('recolhimento', () => {
  it('troca a análise e as tarefas por um cartão, com as ligações de fora preservadas', () => {
    const scene = build([A, FIX, NEXT], [sampleLink(FIX.key, NEXT.key)], evolution())
    expect(scene.cycles.map(({ key }) => key)).toEqual(['cycle:r1'])
    expect(scene.nodes.map(({ key }) => key)).toEqual([root.key, A.key, NEXT.key])
    expect(scene.evolution.analyses.map(({ key }) => key)).toEqual(['analysis:r2'])
    expect(relations(scene)).toEqual(expect.arrayContaining([`analysis_scope ${A.key} cycle:r1`, `code_dependency cycle:r1 ${NEXT.key}`]))
    expect(scene.edges.some(({ source, target }) => [source, target].some((key) => key === FIX.key || key === 'analysis:r1'))).toBe(false)
    expect(scene.layout.has('cycle:r1')).toBe(true)
  })

  it('a entrega original e a raiz não mudam de lugar ao recolher', () => {
    const [open, closed] = [false, true].map((collapse) => build([A, FIX], [], evolution(), { collapse }))
    for (const key of [root.key, A.key]) expect(closed!.layout.get(key)).toEqual(open!.layout.get(key))
  })

  it('ciclo que viraria um laço continua aberto', () => {
    // A segunda correção depende de uma tarefa que depende da primeira: o caminho sai do ciclo e volta.
    const other = sampleNode('fix2', done)
    const evo = evolution({ origins: [origin('fix', 'r1'), origin('fix2', 'r1')] })
    const scene = build([A, FIX, NEXT, other], [sampleLink(FIX.key, NEXT.key), sampleLink(NEXT.key, other.key)], evo)
    expect(scene.cycles).toEqual([])
    expect(scene.nodes).toHaveLength(5)
  })

  it('em ondas nada recolhe, e a preferência antiga abre recolhida', () => {
    expect(build([A, FIX], [], evolution(), { waves: true }).cycles).toEqual([])
    expect(epicGraphViewSchema.parse({}).collapseCycles).toBe(true)
  })
})

describe('estado de desenvolvimento', () => {
  const child = (change: Partial<DevelopmentFacts['children'][number]> = {}) => ({ delivered: false, started: false, fromAnalysis: false, ...change })
  it.each([
    ['planned', { children: [] }],
    ['planned', { children: [child()] }],
    ['developing', { children: [child({ started: true }), child()] }],
    ['developing', { children: [child({ delivered: true }), child()] }],
    ['delivered', { children: [child({ delivered: true })] }],
    ['delivered', { status: 'concluded', children: [child()] }],
    ['evolving', { cycle: 2, children: [child({ delivered: true }), child()] }],
    ['evolving', { children: [child({ delivered: true }), child({ fromAnalysis: true })] }],
    ['delivered', { cycle: 2, children: [child({ delivered: true, fromAnalysis: true })] }],
    ['archived', { status: 'archived', children: [child({ delivered: true })] }],
  ] as [string, Partial<DevelopmentFacts>][])('%s com %o', (state, change) => expect(developmentState({ status: 'active', cycle: 1, children: [], ...change })).toBe(state))
})
