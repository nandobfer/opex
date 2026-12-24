import { z } from "zod"
import { dependencyIssueMessage, validateLinkChange, type DependencyEdge, type LinkGraph } from "../dependency-graph"
import { parseBlockerKey, taskKey } from "../keys"
import type { SaveStructureInput } from "../schemas"
import { hasActiveWorkbench, isFinished } from "./delivery-state"
import type { Point } from "./layout"
import { NODE_KINDS } from "./node-kinds"
import { projectEdges, type DependencyLink } from "./project"
import { dependencyEdges, isEditableLink } from "./relations"
import type { EpicGraphDto, GraphEdgeDto, GraphNodeDto } from "./types"

/**
 * Rascunho da edição visual (módulo puro): uma lista de operações com desfazer/refazer, sempre reaplicada sobre o grafo
 * mais recente. Nada vai ao servidor antes de salvar; posição é preferência de tela e nunca vira dependência.
 */

const pointSchema = z.object({ x: z.number().finite(), y: z.number().finite() })
const linkSchema = { source: z.string().min(1), target: z.string().min(1) }

export const draftOperationSchema = z.discriminatedUnion("type", [
    /** `outside`: pré-requisito que ainda não aparece no grafo (tarefa de fora do épico). */
    z.object({ type: z.literal("connect"), ...linkSchema, outside: z.object({ code: z.string(), title: z.string() }).nullable().default(null) }),
    /** `version`: a dependência que a pessoa viu ao remover; recriada ou com outra decisão, a remoção deixa de valer. */
    z.object({ type: z.literal("disconnect"), ...linkSchema, version: z.string().nullable().default(null) }),
    /** `after`: a tarefa nova nasce dependendo deste nó. */
    z.object({ type: z.literal("create"), id: z.string().regex(/^[\w-]{1,30}$/), title: z.string().min(1), projectId: z.string().nullable(), after: z.string().nullable() }),
    z.object({ type: z.literal("link"), taskId: z.string(), code: z.string(), title: z.string(), epicId: z.string().nullable(), after: z.string().nullable() }),
    z.object({ type: z.literal("move"), key: z.string().min(1), position: pointSchema }),
])
export type DraftOperation = z.infer<typeof draftOperationSchema>

export const connectOperation = (source: string, target: string, outside: { code: string; title: string } | null = null): DraftOperation => ({ type: "connect", source, target, outside })
export const disconnectOperation = ({ source, target, version }: Pick<GraphEdgeDto, "source" | "target" | "version">): DraftOperation => ({ type: "disconnect", source, target, version })

export const graphDraftSchema = z.object({
    /** Estrutura sobre a qual o rascunho foi revisado. */
    revision: z.string(),
    operations: z.array(draftOperationSchema),
    /** Quantas operações valem; as seguintes podem ser refeitas. */
    cursor: z.number().int().min(0),
    /** Chave de idempotência do envio; `null` = ainda não enviado. */
    operationKey: z.string().nullable(),
})
export type GraphDraft = z.infer<typeof graphDraftSchema>

export const epicGraphDraftKey = (epicId: string) => `opex:epicos:rascunho:${epicId}:v1`

export const startDraft = (revision: string): GraphDraft => ({ revision, operations: [], cursor: 0, operationKey: null })
/** Uma mudança nova descarta o que estava desfeito. */
export const pushOperation = (draft: GraphDraft, operation: DraftOperation): GraphDraft => ({ ...draft, operations: [...draft.operations.slice(0, draft.cursor), operation], cursor: draft.cursor + 1 })
export const undo = (draft: GraphDraft): GraphDraft => ({ ...draft, cursor: Math.max(0, draft.cursor - 1) })
export const redo = (draft: GraphDraft): GraphDraft => ({ ...draft, cursor: Math.min(draft.operations.length, draft.cursor + 1) })
export const activeOperations = (draft: GraphDraft) => draft.operations.slice(0, draft.cursor)

export const DRAFT_PREFIX = "draft:"
export const draftNodeKey = (id: string) => `${DRAFT_PREFIX}${id}`
export const isDraftNode = (key: string) => key.startsWith(DRAFT_PREFIX)

type EditableGraph = Pick<EpicGraphDto, "epic" | "nodes" | "edges">

export interface DraftResult {
    nodes: GraphNodeDto[]
    edges: GraphEdgeDto[]
    positions: Record<string, Point>
    /** Operações que não valem mais sobre o grafo atual, com o motivo. */
    skipped: { operation: DraftOperation; reason: string }[]
}

const OUTSIDE_TARGET = "A tarefa de fora é editada no épico dela"
const linkId = (source: string, target: string) => `${source}|${target}`

function linkGraphOf(epicId: string, nodes: readonly GraphNodeDto[], links: readonly Pick<DependencyLink, "source" | "target">[]): LinkGraph {
    return {
        dependencies: links.map((link): DependencyEdge => ({ blocked: link.target, blocker: link.source })),
        epicOf: new Map(nodes.flatMap((node) => (node.kind === "delivery" ? [[node.key, taskKey(epicId)] as const] : node.kind === "external" && node.epic && node.epic.id !== node.task?.id ? [[node.key, taskKey(node.epic.id)] as const] : []))),
    }
}

/** Motivo (pt-BR) de A → B não ser aceita, ou `null`. O servidor confere de novo, inclusive ciclos por outros épicos. */
export function connectionProblem(graph: EditableGraph, source: string, target: string): string | null {
    const byKey = new Map(graph.nodes.map((node) => [node.key, node]))
    const [from, to] = [byKey.get(source), byKey.get(target)]
    if (!from || !to) return "Uma das tarefas não está mais no grafo"
    if (to.kind !== "delivery") return to.kind === "epic" ? "O épico não recebe pré-requisito" : OUTSIDE_TARGET
    if (from.kind === "epic") return "O épico não bloqueia as próprias tarefas: elas já fazem parte dele"
    if (!NODE_KINDS[from.kind].canBlock || source.startsWith("deleted:")) return "Esta tarefa não pode ser pré-requisito"
    if (isFinished(to)) return `${to.label} já terminou e não aceita pré-requisito novo`
    const label = (key: string) => byKey.get(key)?.label ?? key
    const [issue] = validateLinkChange(linkGraphOf(graph.epic.id, graph.nodes, dependencyEdges(graph.edges)), { added: [{ blocked: target, blocker: source }] })
    return issue ? dependencyIssueMessage(issue, label) : null
}

function newDelivery(key: string, label: string, title: string, order: number): GraphNodeDto {
    return {
        key, kind: "delivery", label, title, summary: null, task: null, issue: null, epic: null, projectId: null, projectName: null, repo: null, priority: null, taskType: null, order,
        concluded: false, cancelled: false, archived: false, delivered: false, counted: true, pr: null, workbench: null, queue: null, blockers: [], sync: "none", syncError: null,
    }
}

const satisfiedBy = (node: GraphNodeDto | undefined) => Boolean(node && (node.delivered || (node.task?.isEpic && node.concluded)))

function newLink(source: GraphNodeDto | undefined, sourceKey: string, target: string): DependencyLink {
    const satisfied = satisfiedBy(source)
    return { source: sourceKey, target, satisfied, via: satisfied ? (source?.task?.isEpic ? "epic" : "delivery") : null, reason: null, message: satisfied ? null : "Ainda não foi salva", exception: null, version: null, sync: "none", syncError: null }
}

export function applyDraft(graph: EditableGraph, operations: readonly DraftOperation[]): DraftResult {
    const nodes = new Map(graph.nodes.map((node) => [node.key, node]))
    const original = new Map(dependencyEdges(graph.edges).map((edge) => [linkId(edge.source, edge.target), edge]))
    const links = new Map<string, DependencyLink>(original)
    const positions: Record<string, Point> = {}
    const skipped: DraftResult["skipped"] = []
    const rootKey = taskKey(graph.epic.id)
    const view = (): EditableGraph => ({ epic: graph.epic, nodes: [...nodes.values()], edges: [...links.values()].map((link) => ({ ...link, id: linkId(link.source, link.target), type: "code_dependency" })) })
    const connect = (operation: DraftOperation, source: string, target: string) => {
        if (operation.type === "connect" && operation.outside && !nodes.has(source)) nodes.set(source, { ...newDelivery(source, operation.outside.code, operation.outside.title, 0), kind: "external", counted: false })
        // Já gravada (por um envio que parou no meio ou por outra pessoa): nada a fazer.
        if (links.has(linkId(source, target))) return
        const problem = connectionProblem(view(), source, target)
        if (problem) skipped.push({ operation, reason: problem })
        // Refazer uma ligação retirada no próprio rascunho mantém a original, com a exceção dela.
        else links.set(linkId(source, target), original.get(linkId(source, target)) ?? newLink(nodes.get(source), source, target))
    }
    const nextOrder = () => Math.max(-1, ...[...nodes.values()].filter((node) => node.kind === "delivery").map((node) => node.order)) + 1

    for (const operation of operations) {
        if (operation.type === "move") {
            if (nodes.has(operation.key)) positions[operation.key] = operation.position
        } else if (operation.type === "connect") connect(operation, operation.source, operation.target)
        else if (operation.type === "disconnect") {
            const id = linkId(operation.source, operation.target)
            if (links.has(id) && !isEditableLink("code_dependency", nodes.get(operation.target))) skipped.push({ operation, reason: OUTSIDE_TARGET })
            else if (!links.has(id)) skipped.push({ operation, reason: "A dependência já não existe" })
            else if (links.get(id)!.version !== operation.version) skipped.push({ operation, reason: "A dependência mudou depois que você a removeu: confira e remova de novo" })
            else links.delete(id)
        } else if (operation.type === "create") {
            const key = draftNodeKey(operation.id)
            nodes.set(key, { ...newDelivery(key, "Nova", operation.title, nextOrder()), projectId: operation.projectId ?? graph.epic.projectId })
            if (operation.after && operation.after !== rootKey) connect(operation, operation.after, key)
        } else {
            const key = taskKey(operation.taskId)
            const known = nodes.get(key)
            if (known?.kind === "delivery") skipped.push({ operation, reason: `${operation.code} já faz parte do épico` })
            else {
                nodes.set(key, known ? { ...known, kind: "delivery", counted: true, epic: null, order: nextOrder() } : newDelivery(key, operation.code, operation.title, nextOrder()))
                if (operation.after && operation.after !== rootKey) connect(operation, operation.after, key)
            }
        }
    }
    // Externa só aparece enquanto alguma entrega depende dela.
    const used = new Set([...links.values()].flatMap((link) => [link.source, link.target]))
    const list = [...nodes.values()].filter((node) => node.kind !== "external" || used.has(node.key))
    // Os pré-requisitos pendentes do cartão seguem o rascunho.
    const withBlockers = list.map((node) => {
        if (node.kind !== "delivery") return node
        const incoming = [...links.values()].filter((link) => link.target === node.key)
        const changed = incoming.length !== [...original.values()].filter((link) => link.target === node.key).length || incoming.some((link) => !original.has(linkId(link.source, link.target)))
        if (!changed) return node
        return { ...node, blockers: incoming.filter((link) => !link.satisfied).map((link) => ({ key: link.source, label: nodes.get(link.source)?.label ?? link.source, message: link.message ?? "" })) }
    })
    return { nodes: withBlockers, edges: projectEdges(rootKey, withBlockers, [...links.values()]), positions, skipped }
}

export interface DraftImpact {
    created: string[]
    linked: { label: string; transfer: boolean }[]
    added: { source: string; target: string }[]
    removed: { source: string; target: string; exception: boolean }[]
    /** Passam a esperar um pré-requisito. */
    blocked: string[]
    /** Deixam de esperar: podem começar ou entrar na fila ao salvar. */
    released: string[]
    /** Mesa aberta que passa a ter pré-requisito pendente (nada é interrompido). */
    activeBlocked: string[]
}

/** O que muda ao salvar, comparando o grafo gravado com o rascunho. */
export function draftImpact(graph: EditableGraph, draft: DraftResult, operations: readonly DraftOperation[]): DraftImpact {
    const label = (key: string) => {
        const node = draft.nodes.find((item) => item.key === key) ?? graph.nodes.find((item) => item.key === key)
        return node ? (isDraftNode(key) ? node.title : node.label) : key
    }
    const before = new Map(dependencyEdges(graph.edges).map((edge) => [linkId(edge.source, edge.target), edge]))
    const after = new Map(dependencyEdges(draft.edges).map((edge) => [linkId(edge.source, edge.target), edge]))
    const old = new Map(graph.nodes.map((node) => [node.key, node]))
    const own = draft.nodes.filter((node) => node.kind === "delivery" && !isDraftNode(node.key) && old.get(node.key)?.kind === "delivery" && !isFinished(node))
    const blocked = own.filter((node) => node.blockers.length > 0 && old.get(node.key)!.blockers.length === 0)
    return {
        created: draft.nodes.filter((node) => isDraftNode(node.key)).map((node) => node.title),
        linked: operations.filter((operation) => operation.type === "link").filter((operation) => old.get(taskKey(operation.taskId))?.kind !== "delivery").map((operation) => ({ label: `${operation.code} · ${operation.title}`, transfer: operation.epicId !== null })),
        added: [...after].filter(([id]) => !before.has(id)).map(([, edge]) => ({ source: label(edge.source), target: label(edge.target) })),
        removed: [...before].filter(([id]) => !after.has(id)).map(([, edge]) => ({ source: label(edge.source), target: label(edge.target), exception: Boolean(edge.exception) })),
        blocked: blocked.map((node) => node.label),
        released: own.filter((node) => node.blockers.length === 0 && old.get(node.key)!.blockers.length > 0).map((node) => node.label),
        activeBlocked: blocked.filter(hasActiveWorkbench).map((node) => node.label),
    }
}

/** Há algo a gravar no servidor (só mover não conta). */
export const hasStructuralChange = (impact: DraftImpact) => impact.created.length + impact.linked.length + impact.added.length + impact.removed.length > 0

const childKeyOf = (key: string) => (isDraftNode(key) ? key.slice(DRAFT_PREFIX.length) : `t-${key.slice("task:".length)}`)

/** Pedido de gravação: só a diferença em relação ao grafo sobre o qual o rascunho foi revisado. */
export function toSaveInput(graph: EditableGraph, draft: DraftResult, operations: readonly DraftOperation[], revision: string, key: string): SaveStructureInput {
    const existing = new Set(graph.nodes.filter((node) => node.kind === "delivery").map((node) => node.key))
    const joining = draft.nodes.filter((node) => node.kind === "delivery" && !existing.has(node.key))
    const joiningKeys = new Set(joining.map((node) => node.key))
    const before = new Map(dependencyEdges(graph.edges).map((edge) => [linkId(edge.source, edge.target), edge]))
    const after = new Map(dependencyEdges(draft.edges).map((edge) => [linkId(edge.source, edge.target), edge]))
    const added = [...after].filter(([id]) => !before.has(id)).map(([, edge]) => edge)
    const removed = [...before].filter(([id]) => !after.has(id)).map(([, edge]) => edge)
    const blocker = (source: string) => (joiningKeys.has(source) ? `item:${childKeyOf(source)}` : source)
    const changes = new Map<string, SaveStructureInput["changes"][number]>()
    const changeOf = (target: string) => {
        const taskId = target.slice("task:".length)
        const change = changes.get(taskId) ?? { taskId, added: [], removed: [] }
        changes.set(taskId, change)
        return change
    }
    for (const edge of added) if (!joiningKeys.has(edge.target)) changeOf(edge.target).added.push(blocker(edge.source))
    for (const edge of removed) changeOf(edge.target).removed.push({ blocker: edge.source, version: edge.version ?? "" })
    // Origem que a pessoa viu ao escolher: o servidor recusa se a tarefa tiver mudado de épico depois.
    const origins = new Map(operations.flatMap((operation) => (operation.type === "link" ? [[taskKey(operation.taskId), operation.epicId] as const] : [])))
    const transfer = joining.some((node) => origins.get(node.key))
    return {
        key,
        revision,
        children: joining.map((node) => {
            const ref = parseBlockerKey(node.key)
            return ref?.kind === "task" ? { kind: "task", key: childKeyOf(node.key), taskId: ref.id, fromEpicId: origins.get(node.key) ?? null } : { kind: "new", key: childKeyOf(node.key), title: node.title, ...(node.projectId && node.projectId !== graph.epic.projectId ? { projectId: node.projectId } : {}) }
        }),
        dependencies: added.filter((edge) => joiningKeys.has(edge.target)).map((edge) => ({ blocked: childKeyOf(edge.target), blocker: blocker(edge.source) })),
        changes: [...changes.values()],
        ...(transfer ? { transfer: true } : {}),
    }
}

/** Nó do rascunho → tarefa que já nasceu. */
export const createdKeys = (items: readonly { key: string; taskId: string | null }[]): Map<string, string> =>
    new Map(items.flatMap((item) => (item.taskId && item.key.startsWith("child:") ? [[draftNodeKey(item.key.slice("child:".length)), taskKey(item.taskId)] as const] : [])))

/** Posições escolhidas no rascunho, com o id real das tarefas recém-criadas. */
export function savedPositions(positions: Readonly<Record<string, Point>>, items: readonly { key: string; taskId: string | null }[]): Record<string, Point> {
    const created = createdKeys(items)
    return Object.fromEntries(Object.entries(positions).flatMap(([key, position]) => {
        const real = isDraftNode(key) ? created.get(key) : key
        return real ? [[real, position]] : []
    }))
}

/**
 * Volta à edição depois de um envio que parou no meio: o que já foi gravado sai do rascunho (repetir duplicaria a tarefa) e
 * as referências às tarefas criadas passam a usar o id real.
 */
export function rebaseDraft(draft: GraphDraft, items: readonly { key: string; status: string; taskId: string | null }[], revision: string): GraphDraft {
    const saved = new Map(items.flatMap((item) => (item.status === "done" && item.taskId && item.key.startsWith("child:") ? [[item.key.slice("child:".length), taskKey(item.taskId)] as const] : [])))
    const real = (key: string) => (isDraftNode(key) ? (saved.get(key.slice(DRAFT_PREFIX.length)) ?? key) : key)
    const savedKeys = new Set(saved.values())
    const operations = activeOperations(draft).flatMap((operation): DraftOperation[] => {
        if (operation.type === "create") return saved.has(operation.id) ? [] : [{ ...operation, after: operation.after && real(operation.after) }]
        if (operation.type === "link") return savedKeys.has(taskKey(operation.taskId)) ? [] : [{ ...operation, after: operation.after && real(operation.after) }]
        if (operation.type === "move") return [{ ...operation, key: real(operation.key) }]
        const [source, target] = [real(operation.source), real(operation.target)]
        // A tarefa gravada já nasceu com os pré-requisitos dela.
        return operation.type === "connect" && savedKeys.has(target) ? [] : [{ ...operation, source, target }]
    })
    return { revision, operations, cursor: operations.length, operationKey: null }
}
