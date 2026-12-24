import { z } from "zod"
import { DEFAULT_COLUMN_COLOR } from "@/lib/colors"
import { COLUMN_ICON_KEYS } from "@/features/tasks/board"
import { TASK_PRIORITIES, TASK_TYPES } from "@/features/tasks/constants"
import { DEFAULT_EPIC_ICON, EPIC_MAX_CHILDREN } from "./constants"
import { conversionPlan } from "./conversion"
import { DEFAULT_EXECUTION_MODE } from "./execution/constants"
import { epicExecutionConfigSchema } from "./execution/schemas"
import { dependencyIssueMessage, validateDependencies, type DependencyEdge } from "./dependency-graph"
import { issueRefKey, parseBlockerKey, taskKey, type IssueKeyRef } from "./keys"
import { convertEpicSchema, createEpicSchema, epicAppearanceSchema, epicIdentitySchema, type ConvertEpicInput, type CreateEpicInput, type EpicChildInput, type EpicDependencyInput } from "./schemas"
import type { ConversionCandidateDto, ConversionPreviewDto } from "./types"

/**
 * Rascunho do assistente de épicos (módulo puro). Os campos aceitam valores incompletos: a validação de verdade é a dos
 * schemas da API, aplicada em `draftPending` e na montagem do pedido.
 */

/** Issue de fora do Opex da qual ela é sub-issue hoje: entrar no épico muda o pai no GitHub. */
const githubParent = z.string().optional()

const draftChildSchema = z.discriminatedUnion("kind", [
    z.object({
        kind: z.literal("new"),
        key: z.string(),
        title: z.string(),
        description: z.string(),
        /** `null` = o repositório do épico. */
        projectId: z.string().nullable(),
        taskType: z.enum(TASK_TYPES).exclude(["plugin"]).nullable(),
        priority: z.enum(TASK_PRIORITIES),
    }),
    z.object({ kind: z.literal("task"), key: z.string(), taskId: z.string(), code: z.string(), title: z.string(), epicCode: z.string().nullable(), githubParent }),
    z.object({ kind: z.literal("issue"), key: z.string(), repo: z.string(), number: z.number(), title: z.string(), githubParent }),
])
export type DraftChild = z.infer<typeof draftChildSchema>
export type NewDraftChild = Extract<DraftChild, { kind: "new" }>

const DEFAULT_EXECUTION = { mode: DEFAULT_EXECUTION_MODE, maxParallel: null, flow: null }

export const epicDraftSchema = z.object({
    /** Chave de idempotência da operação. */
    key: z.string(),
    step: z.number().int().min(0).max(4),
    /** Pedido já enviado: a tela acompanha a operação. */
    submitted: z.boolean(),
    identity: z.object({
        title: z.string(),
        projectId: z.string(),
        description: z.string(),
        priority: z.enum(TASK_PRIORITIES),
        color: z.string(),
        icon: z.enum(COLUMN_ICON_KEYS),
        columnName: z.string(),
    }),
    /** Só na conversão. */
    column: z.discriminatedUnion("mode", [z.object({ mode: z.literal("new") }), z.object({ mode: z.literal("existing"), key: z.string() }), z.object({ mode: z.literal("none") })]),
    concluded: z.boolean(),
    children: z.array(draftChildSchema),
    dependencies: z.array(z.object({ blocked: z.string(), blocker: z.string() })),
    transfer: z.boolean(),
    /** Rascunho anterior a esta etapa começa com os padrões. */
    execution: z.object({ mode: epicExecutionConfigSchema.shape.mode, maxParallel: z.number().nullable(), flow: epicExecutionConfigSchema.shape.flow }).default(DEFAULT_EXECUTION),
})
export type EpicDraft = z.infer<typeof epicDraftSchema>
export type DraftIdentity = EpicDraft["identity"]

export const EPIC_DRAFT_STORAGE_KEY = "opex:epicos:novo:v1"
export const epicConvertStorageKey = (taskId: string) => `opex:epicos:converter:${taskId}:v1`

export function emptyDraft(key: string): EpicDraft {
    return {
        key,
        step: 0,
        submitted: false,
        identity: { title: "", projectId: "", description: "", priority: "medium", color: DEFAULT_COLUMN_COLOR, icon: DEFAULT_EPIC_ICON, columnName: "" },
        column: { mode: "new" },
        concluded: false,
        children: [],
        dependencies: [],
        transfer: false,
        execution: DEFAULT_EXECUTION,
    }
}

export const newChild = (key: string, title: string): NewDraftChild => ({ kind: "new", key, title, description: "", projectId: null, taskType: null, priority: "medium" })

const candidateChild = (candidate: ConversionCandidateDto): DraftChild => {
    const parent = candidate.githubParent ? { githubParent: candidate.githubParent } : {}
    return candidate.task
        ? { kind: "task", key: candidate.key, taskId: candidate.task.id, code: candidate.task.code, title: candidate.title, epicCode: candidate.currentEpic?.code ?? null, ...parent }
        : { kind: "issue", key: candidate.key, repo: candidate.issue!.repo, number: candidate.issue!.number, title: candidate.title, ...parent }
}

/** Rascunho inicial da conversão: a sugestão da prévia. */
export function draftFromPreview(preview: ConversionPreviewDto, key: string): EpicDraft {
    const { suggestion } = preview
    const plan = conversionPlan(preview)
    const byKey = new Map(preview.candidates.map((candidate) => [candidate.key, candidate]))
    return {
        ...emptyDraft(key),
        identity: { ...emptyDraft(key).identity, title: preview.task.title, projectId: preview.projectId, color: suggestion.color, icon: suggestion.icon, columnName: suggestion.columnName },
        column: suggestion.column,
        concluded: suggestion.concluded,
        children: plan.children.map((child) => candidateChild(byKey.get(child.key)!)),
        dependencies: plan.dependencies,
    }
}

/** Nó de um item no grafo: a tarefa ou issue real, ou o próprio item quando ela ainda não existe. */
export const childNode = (child: DraftChild): string => (child.kind === "task" ? taskKey(child.taskId) : child.kind === "issue" ? issueRefKey(child) : `item:${child.key}`)

export const draftChildLabel = (child: DraftChild): string => (child.kind === "task" ? child.code : child.kind === "issue" ? `${child.repo}#${child.number}` : child.title.trim() || "Entrega sem título")

/** Bloqueadora que está na lista vira `item:<key>`; repetidas somem. */
function normalizeDependencies(children: readonly DraftChild[], dependencies: readonly EpicDependencyInput[]): EpicDependencyInput[] {
    const keyByNode = new Map(children.map((child) => [childNode(child), child.key]))
    const seen = new Set<string>()
    return dependencies.flatMap((item) => {
        const inside = keyByNode.get(item.blocker)
        const next = { blocked: item.blocked, blocker: inside ? `item:${inside}` : item.blocker }
        const id = `${next.blocked}|${next.blocker}`
        if (seen.has(id)) return []
        seen.add(id)
        return [next]
    })
}

/** Acrescenta itens que ainda não estão na lista, com as dependências conhecidas deles. */
export function addChildren(draft: EpicDraft, added: readonly DraftChild[], dependencies: readonly EpicDependencyInput[] = []): EpicDraft {
    const nodes = new Set(draft.children.map(childNode))
    const fresh = added.filter((child) => {
        const node = childNode(child)
        if (nodes.has(node)) return false
        nodes.add(node)
        return true
    })
    const keys = new Set(fresh.map((child) => child.key))
    const children = [...draft.children, ...fresh]
    return { ...draft, children, dependencies: normalizeDependencies(children, [...draft.dependencies, ...dependencies.filter((item) => keys.has(item.blocked))]) }
}

/**
 * Tira um item. As dependências dele saem junto; quem dependia dele continua dependendo da tarefa ou issue, agora de fora
 * do épico (uma entrega que nem existe ainda simplesmente some).
 */
export function removeChild(draft: EpicDraft, key: string): EpicDraft {
    const removed = draft.children.find((child) => child.key === key)
    if (!removed) return draft
    const children = draft.children.filter((child) => child.key !== key)
    const dependencies = draft.dependencies
        .filter((item) => item.blocked !== key)
        .flatMap((item) => (item.blocker !== `item:${key}` ? [item] : removed.kind === "new" ? [] : [{ ...item, blocker: childNode(removed) }]))
    return { ...draft, children, dependencies }
}

export const updateNewChild = (draft: EpicDraft, key: string, patch: Partial<Omit<NewDraftChild, "kind" | "key">>): EpicDraft => ({
    ...draft,
    children: draft.children.map((child) => (child.key === key && child.kind === "new" ? { ...child, ...patch } : child)),
})

type Candidates = Pick<ConversionPreviewDto, "candidates">

/** Marca ou desmarca uma candidata (da conversão ou das sub-issues de uma issue). */
export function toggleCandidate(draft: EpicDraft, preview: Candidates, key: string): EpicDraft {
    const candidate = preview.candidates.find((item) => item.key === key)
    if (!candidate) return draft
    // A mesma tarefa pode ter entrado pela busca, com outra identificação.
    const child = candidateChild(candidate)
    const present = draft.children.find((item) => childNode(item) === childNode(child))
    if (present) return removeChild(draft, present.key)
    if (candidate.conflict) return draft
    return addChildren(draft, [child], conversionPlan(preview, [key]).dependencies)
}

/** Acrescenta várias candidatas de uma vez, até o limite do épico, com as dependências conhecidas delas. */
export function includeCandidates(draft: EpicDraft, preview: Candidates, keys: readonly string[]): EpicDraft {
    const present = new Set(draft.children.map(childNode))
    const byKey = new Map(preview.candidates.map((candidate) => [candidate.key, candidate]))
    const chosen = keys.flatMap((key) => {
        const candidate = byKey.get(key)
        return candidate && !candidate.conflict && !present.has(childNode(candidateChild(candidate))) ? [candidate] : []
    })
    const fitting = chosen.slice(0, Math.max(0, EPIC_MAX_CHILDREN - draft.children.length))
    return addChildren(draft, fitting.map(candidateChild), conversionPlan(preview, fitting.map((candidate) => candidate.key)).dependencies)
}

export function setChildBlockers(draft: EpicDraft, key: string, blockers: readonly string[]): EpicDraft {
    return { ...draft, dependencies: normalizeDependencies(draft.children, [...draft.dependencies.filter((item) => item.blocked !== key), ...blockers.map((blocker) => ({ blocked: key, blocker }))]) }
}

export const blockersOfChild = (draft: EpicDraft, key: string): string[] => draft.dependencies.filter((item) => item.blocked === key).map((item) => item.blocker)

/** Rótulo de uma bloqueadora; `known` dá o nome das que estão fora da lista. */
export function blockerLabel(draft: EpicDraft, blocker: string, known: (key: string) => string | undefined): string {
    if (blocker.startsWith("item:")) {
        const child = draft.children.find((item) => item.key === blocker.slice(5))
        return child ? draftChildLabel(child) : "Entrega removida"
    }
    const ref = parseBlockerKey(blocker)
    return known(blocker) ?? (ref?.kind === "issue" ? `${ref.repo}#${ref.number}` : "Tarefa")
}

export const issueChild = (key: string, ref: IssueKeyRef): DraftChild => ({ kind: "issue", key, repo: ref.repo, number: ref.number, title: "" })

/** Problemas das dependências do rascunho (ciclo, autorreferência, tarefa principal). `rootTaskId`: só na conversão. */
export function dependencyProblems(draft: EpicDraft, known: (key: string) => string | undefined, rootTaskId?: string): string[] {
    const nodes = new Map(draft.children.map((child) => [`item:${child.key}`, childNode(child)]))
    const root = rootTaskId ? taskKey(rootTaskId) : "epic"
    const labels = new Map([[root, "A tarefa principal"], ...draft.children.map((child): [string, string] => [childNode(child), draftChildLabel(child)])])
    const added = draft.dependencies.map((item): DependencyEdge => ({ blocked: nodes.get(`item:${item.blocked}`) ?? item.blocked, blocker: nodes.get(item.blocker) ?? item.blocker }))
    const issues = validateDependencies({ existing: [], added, epicOf: new Map([...nodes.values()].map((node) => [node, root])) })
    return issues.map((issue) => dependencyIssueMessage(issue, (node) => labels.get(node) ?? known(node) ?? node.replace(/^\w+:/, "")))
}

/** Itens que hoje são de outro épico (a entrada neste é uma transferência). `epicCodeOf`: épico atual pela lista de tarefas. */
export function transfersOf(draft: EpicDraft, epicCodeOf: (taskId: string) => string | null | undefined): { key: string; label: string; from: string }[] {
    return draft.children.flatMap((child) => {
        if (child.kind !== "task") return []
        const live = epicCodeOf(child.taskId)
        const from = live === undefined ? child.epicCode : live
        return from ? [{ key: child.key, label: child.code, from }] : []
    })
}

const FIELD_LABELS: Record<string, string> = { title: "Título", projectId: "Repositório", description: "Descrição", color: "Cor", icon: "Ícone", columnName: "Nome da coluna" }

/** Pendências de cada etapa (Identificação, Entregas, Dependências, Execução e Revisão). */
export function draftPending(draft: EpicDraft, kind: "create" | "convert", problems: readonly string[], transfers: number): string[][] {
    const identity = (kind === "create" ? epicIdentitySchema : epicAppearanceSchema).safeParse(draft.identity)
    const fields = identity.success ? [] : [...new Set(identity.error.issues.map((issue) => FIELD_LABELS[String(issue.path[0])] ?? "Identificação"))]
    if (kind === "convert" && draft.column.mode === "none" && !draft.concluded) fields.push("Coluna do épico")
    const untitled = draft.children.filter((child) => child.kind === "new" && !child.title.trim()).length
    return [fields, untitled ? [`${untitled} ${untitled === 1 ? "entrega sem título" : "entregas sem título"}`] : [], problems.length ? ["Dependências inconsistentes"] : [], epicExecutionConfigSchema.safeParse(draft.execution).success ? [] : ["Limite de tarefas em paralelo"], transfers && !draft.transfer ? ["Confirmação da transferência"] : []]
}

const childInput = (child: DraftChild): EpicChildInput =>
    child.kind === "task"
        ? { kind: "task", key: child.key, taskId: child.taskId }
        : child.kind === "issue"
          ? { kind: "issue", key: child.key, repo: child.repo, number: child.number }
          : { kind: "new", key: child.key, title: child.title, description: child.description, taskType: child.taskType, priority: child.priority, ...(child.projectId ? { projectId: child.projectId } : {}) }

const planOf = (draft: EpicDraft) => ({ key: draft.key, children: draft.children.map(childInput), dependencies: draft.dependencies, transfer: draft.transfer, execution: draft.execution })

/** Pedidos validados pelos schemas da API. */
export const createRequest = (draft: EpicDraft): CreateEpicInput => createEpicSchema.parse({ ...draft.identity, ...planOf(draft) })

export function convertRequest(draft: EpicDraft, taskId: string): ConvertEpicInput {
    const { color, icon, columnName } = draft.identity
    return convertEpicSchema.parse({ color, icon, columnName, ...planOf(draft), taskId, column: draft.column, concluded: draft.concluded })
}
