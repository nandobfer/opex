import { describe, expect, it } from 'vitest'
import { activeOperations, applyDraft, connectionProblem, connectOperation, draftImpact, draftNodeKey, graphDraftSchema, hasStructuralChange, pushOperation, rebaseDraft, redo, savedPositions, startDraft, toSaveInput, undo, type DraftOperation } from '@/features/epics/graph/draft'
import { projectEdges } from '@/features/epics/graph/project'
import { dependencyEdges } from '@/features/epics/graph/relations'
import { sampleGraph, sampleLink, sampleNode, sampleWorkbench } from '@/features/epics/graph/sample'
import type { GraphNodeDto } from '@/features/epics/graph/types'
import { saveStructureSchema } from '@/features/epics/schemas'

const id = (digit: string) => digit.repeat(24)
const [A, B, C, X] = [id('a'), id('b'), id('c'), id('d')]
const ROOT = id('f')
const KEY = 'op-estrutura-1'
const REVISION = '0'.repeat(24)
const key = (value: string) => `task:${value}`

/** a → b, c solta e x externa. */
function graphOf(change: Partial<Record<string, Partial<GraphNodeDto>>> = {}, links = [sampleLink(key(A), key(B))]) {
  const node = (value: string, label: string, base: Partial<GraphNodeDto> = {}) => sampleNode(value, { label, title: `Entrega ${label}`, ...base, ...change[label] })
  const nodes = [node(ROOT, 'raiz', { kind: 'epic', counted: false }), node(A, 'a'), node(B, 'b', { blockers: [{ key: key(A), label: 'a', message: 'Nenhum PR' }] }), node(C, 'c'), node(X, 'x', { kind: 'external', counted: false })]
  return { epic: { ...sampleGraph(1).epic, id: ROOT, projectId: 'p1' }, nodes, edges: projectEdges(key(ROOT), nodes, [...links, sampleLink(key(X), key(C))]) }
}
const VERSION = sampleLink(key(A), key(B)).version
const cut = (source: string, target: string, version = VERSION): DraftOperation => ({ type: 'disconnect', source: key(source), target: key(target), version })
const pairs = (result: ReturnType<typeof applyDraft>) => dependencyEdges(result.edges).map((edge) => `${edge.source.slice(5, 6)}>${edge.target.slice(5, 6)}`).sort()

describe('direção da ligação', () => {
  it('A → B faz B depender de A', () => {
    const graph = graphOf()
    const operations = [connectOperation(key(B), key(C))]
    const input = toSaveInput(graph, applyDraft(graph, operations), operations, REVISION, KEY)
    expect(input.changes).toEqual([{ taskId: C, added: [key(B)], removed: [] }])
    expect(input.dependencies).toEqual([])
  })

  it('recusa ciclo, repetição, autorreferência, a raiz e tarefa terminada, dizendo o motivo', () => {
    const graph = graphOf({ c: { concluded: true } })
    expect(connectionProblem(graph, key(B), key(A))).toContain('ciclo')
    expect(connectionProblem(graph, key(A), key(B))).toContain('já depende')
    expect(connectionProblem(graph, key(A), key(A))).toContain('si mesma')
    expect(connectionProblem(graph, key(ROOT), key(A))).toContain('épico')
    expect(connectionProblem(graph, key(A), key(ROOT))).toContain('épico')
    expect(connectionProblem(graph, key(A), key(X))).toContain('épico dela')
    expect(connectionProblem(graph, key(A), key(C))).toContain('já terminou')
  })
})

describe('desfazer e refazer', () => {
  const first = connectOperation(key(B), key(C))
  const second: DraftOperation = cut(A, B)

  it('volta e avança; uma mudança nova descarta o que foi desfeito', () => {
    const draft = pushOperation(pushOperation(startDraft('r1'), first), second)
    expect(activeOperations(undo(draft))).toEqual([first])
    expect(redo(undo(draft))).toEqual(draft)
    expect(undo(undo(undo(draft))).cursor).toBe(0)
    expect(redo(draft).cursor).toBe(2)
    expect(pushOperation(undo(draft), first).operations).toEqual([first, first])
  })

  it('o rascunho sobrevive ao recarregar', () => {
    const draft = pushOperation(startDraft('r1'), { type: 'move', key: key(A), position: { x: 10, y: 20 } })
    expect(graphDraftSchema.parse(JSON.parse(JSON.stringify(draft)))).toEqual(draft)
  })
})

describe('aplicação do rascunho', () => {
  it('criar dependente gera nó provisório ligado; na raiz, só entra no épico', () => {
    const graph = graphOf()
    const operations: DraftOperation[] = [
      { type: 'create', id: 'n1', title: 'Nova', projectId: null, after: key(B) },
      { type: 'create', id: 'n2', title: 'Solta', projectId: null, after: key(ROOT) },
    ]
    const draft = applyDraft(graph, operations)
    expect(draft.nodes.find((node) => node.key === draftNodeKey('n1'))?.blockers.map((item) => item.label)).toEqual(['b'])
    const input = toSaveInput(graph, draft, operations, REVISION, KEY)
    expect(input.children).toEqual([
      { kind: 'new', key: 'n1', title: 'Nova' },
      { kind: 'new', key: 'n2', title: 'Solta' },
    ])
    expect(input.dependencies).toEqual([{ blocked: 'n1', blocker: key(B) }])
    expect(input.changes).toEqual([])
    expect(saveStructureSchema.safeParse(input).success).toBe(true)
  })

  it('uma tarefa nova pode bloquear uma que já existe', () => {
    const graph = graphOf()
    const operations: DraftOperation[] = [{ type: 'create', id: 'n1', title: 'Nova', projectId: null, after: null }, connectOperation(draftNodeKey('n1'), key(A))]
    const input = toSaveInput(graph, applyDraft(graph, operations), operations, REVISION, KEY)
    expect(input.changes).toEqual([{ taskId: A, added: ['item:n1'], removed: [] }])
    expect(saveStructureSchema.safeParse(input).success).toBe(true)
  })

  it('vincular a externa a traz para o épico e pede a transferência', () => {
    const graph = graphOf()
    const operations: DraftOperation[] = [{ type: 'link', taskId: X, code: 'x', title: 'Entrega x', epicId: 'outro', after: null }]
    const draft = applyDraft(graph, operations)
    expect(draft.nodes.find((node) => node.key === key(X))?.kind).toBe('delivery')
    const input = toSaveInput(graph, draft, operations, REVISION, KEY)
    expect(input.children).toEqual([{ kind: 'task', key: `t-${X}`, taskId: X, fromEpicId: 'outro' }])
    expect(input.transfer).toBe(true)
    expect(draftImpact(graph, draft, operations).linked).toEqual([{ label: 'x · Entrega x', transfer: true }])
  })

  it('pré-requisito de fora aparece como externa e some quando a ligação sai', () => {
    const graph = graphOf()
    const outside = id('e')
    const add = connectOperation(key(outside), key(A), { code: 'OPE-9', title: 'Fora' })
    expect(applyDraft(graph, [add]).nodes.find((node) => node.key === key(outside))?.kind).toBe('external')
    expect(applyDraft(graph, [add, cut(outside, A, null)]).nodes.some((node) => node.key === key(outside))).toBe(false)
  })

  it('remover e refazer a mesma ligação preserva a exceção e não vira mudança', () => {
    const exception = { reason: 'Liberada', by: 'dono', at: '2026-01-01T00:00:00.000Z' }
    const graph = graphOf({}, [sampleLink(key(A), key(B), { satisfied: true, via: 'exception', exception })])
    const operations: DraftOperation[] = [cut(A, B), connectOperation(key(A), key(B))]
    const draft = applyDraft(graph, operations)
    expect(dependencyEdges(draft.edges).find((edge) => edge.target === key(B))?.exception).toEqual(exception)
    expect(hasStructuralChange(draftImpact(graph, draft, operations))).toBe(false)
  })

  it('reaplica sobre o grafo novo e aponta o que deixou de valer', () => {
    const operations = [connectOperation(key(B), key(C)), connectOperation(key(A), key(C))]
    const newer = graphOf({}, [sampleLink(key(A), key(B)), sampleLink(key(C), key(B))])
    const draft = applyDraft(newer, operations)
    expect(draft.skipped).toHaveLength(1)
    expect(draft.skipped[0]!.reason).toContain('ciclo')
    expect(pairs(draft)).toEqual(['a>b', 'a>c', 'c>b', 'd>c'])
  })

  it('a remoção leva a versão vista; recriada, a dependência fica e a pessoa é avisada', () => {
    const operations: DraftOperation[] = [{ type: 'link', taskId: X, code: 'x', title: 'Entrega x', epicId: id('9'), after: null }, cut(A, X)]
    const graph = graphOf({}, [sampleLink(key(A), key(X))])
    expect(toSaveInput(graph, applyDraft(graph, operations), operations, REVISION, KEY).changes).toEqual([{ taskId: X, added: [], removed: [{ blocker: key(A), version: VERSION }] }])
    const recreated = graphOf({}, [sampleLink(key(A), key(X), { version: `${id('5')}@` })])
    const draft = applyDraft(recreated, operations)
    expect(draft.skipped.map((item) => item.reason)).toEqual([expect.stringContaining('mudou depois')])
    expect(toSaveInput(recreated, draft, operations, REVISION, KEY).changes).toEqual([])
  })

  it('ligação de saída para tarefa de fora não é removível: não entra no impacto nem no envio', () => {
    const graph = graphOf({}, [sampleLink(key(A), key(B)), sampleLink(key(A), key(X))])
    const operations: DraftOperation[] = [cut(A, X)]
    const result = applyDraft(graph, operations)
    expect(result.skipped.map((item) => item.reason)).toEqual([expect.stringContaining('épico dela')])
    expect(hasStructuralChange(draftImpact(graph, result, operations))).toBe(false)
    expect(toSaveInput(graph, result, operations, REVISION, KEY).changes).toEqual([])
  })

  it('o envio leva a origem confirmada de cada tarefa vinculada', () => {
    const graph = graphOf()
    const [own, loose] = [id('1'), id('2')]
    const operations: DraftOperation[] = [
      { type: 'link', taskId: own, code: 'OPE-1', title: 'De outro', epicId: id('9'), after: null },
      { type: 'link', taskId: loose, code: 'OPE-2', title: 'Avulsa', epicId: null, after: null },
    ]
    const input = toSaveInput(graph, applyDraft(graph, operations), operations, REVISION, KEY)
    expect(input.children).toMatchObject([{ taskId: own, fromEpicId: id('9') }, { taskId: loose, fromEpicId: null }])
    expect(input.transfer).toBe(true)
  })

  it('volta à edição sem repetir o que o envio interrompido já gravou', () => {
    const operations: DraftOperation[] = [
      { type: 'create', id: 'n1', title: 'Nova', projectId: null, after: key(A) },
      { type: 'create', id: 'n2', title: 'Outra', projectId: null, after: draftNodeKey('n1') },
      connectOperation(key(A), key(C)),
    ]
    const sent = { ...operations.reduce(pushOperation, startDraft('r1')), operationKey: KEY }
    const next = rebaseDraft(sent, [{ key: 'child:n1', status: 'done', taskId: id('9') }, { key: 'child:n2', status: 'failed', taskId: id('8') }], 'r2')
    expect(next).toMatchObject({ revision: 'r2', operationKey: null, cursor: 2 })
    expect(next.operations).toEqual([{ ...operations[1], after: key(id('9')) }, operations[2]])
    // A ligação que já entrou não vira aviso de operação descartada.
    const graph = graphOf({}, [sampleLink(key(A), key(B)), sampleLink(key(A), key(C))])
    expect(applyDraft(graph, [connectOperation(key(A), key(C))]).skipped).toEqual([])
  })

  it('mover é só posição: não vai para o servidor', () => {
    const graph = graphOf()
    const operations: DraftOperation[] = [{ type: 'move', key: key(A), position: { x: 5, y: 6 } }]
    const draft = applyDraft(graph, operations)
    expect(draft.positions).toEqual({ [key(A)]: { x: 5, y: 6 } })
    expect(hasStructuralChange(draftImpact(graph, draft, operations))).toBe(false)
    expect(JSON.stringify(toSaveInput(graph, draft, operations, REVISION, KEY))).not.toContain('"x"')
  })

  it('a posição da tarefa criada passa para o id real', () => {
    expect(savedPositions({ [draftNodeKey('n1')]: { x: 1, y: 2 }, [draftNodeKey('n2')]: { x: 3, y: 4 }, [key(A)]: { x: 5, y: 6 } }, [{ key: 'child:n1', taskId: C }, { key: 'child:n2', taskId: null }])).toEqual({ [key(C)]: { x: 1, y: 2 }, [key(A)]: { x: 5, y: 6 } })
  })
})

describe('impacto', () => {
  it('diz quem passa a esperar, quem é liberada e a mesa aberta que não será interrompida', () => {
    const graph = graphOf({ a: { workbench: sampleWorkbench('implementing') } })
    const operations: DraftOperation[] = [cut(A, B), connectOperation(key(B), key(A))]
    const impact = draftImpact(graph, applyDraft(graph, operations), operations)
    expect(impact).toMatchObject({ blocked: ['a'], released: ['b'], activeBlocked: ['a'], added: [{ source: 'b', target: 'a' }], removed: [{ source: 'a', target: 'b', exception: false }] })
  })

  it('pré-requisito já entregue não bloqueia', () => {
    const graph = graphOf({ a: { concluded: true, delivered: true } }, [])
    const operations = [connectOperation(key(A), key(B))]
    expect(draftImpact(graph, applyDraft(graph, operations), operations)).toMatchObject({ blocked: [], released: ['b'] })
  })
})
