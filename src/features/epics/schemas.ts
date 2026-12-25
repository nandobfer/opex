import { z } from "zod"
import { colorValueSchema } from "@/lib/colors"
import { COLUMN_ICON_KEYS, COLUMN_KEY_PATTERN } from "@/features/tasks/board"
import { TASK_PRIORITIES, TASK_TYPES } from "@/features/tasks/constants"
import { blockerKeySchema } from "@/features/tasks/schemas"
import { EPIC_COLUMN_NAME_MAX, EPIC_MAX_CHILDREN, EPIC_NAME_MAX, EXCEPTION_REASON_MAX, EXCEPTION_REASON_MIN, TASK_MAX_BLOCKERS } from "./constants"
import { epicExecutionConfigSchema } from "./execution/schemas"
import { parseIssueRef } from "./keys"

/** Contratos dos épicos: os mesmos schemas valem na tela, na API e nas ferramentas dos agentes. */

export const epicIdSchema = z.string().regex(/^[a-f0-9]{24}$/i, "Identificador inválido")
const columnKey = z.string().regex(COLUMN_KEY_PATTERN, "Coluna inválida")
const title = z.string().trim().min(1, "Informe o título").max(EPIC_NAME_MAX, `Máximo de ${EPIC_NAME_MAX} caracteres`)
const columnName = z.string().trim().min(1, "Informe o nome da coluna").max(EPIC_COLUMN_NAME_MAX, `Máximo de ${EPIC_COLUMN_NAME_MAX} caracteres`)
const childIds = z.array(epicIdSchema).min(1, "Escolha ao menos uma tarefa").max(EPIC_MAX_CHILDREN, `No máximo ${EPIC_MAX_CHILDREN} tarefas por épico`)
const operationKey = z.string().regex(/^[\w-]{8,64}$/, "Chave da operação inválida")
/** Identificador de um item dentro do assistente (a tarefa ainda não existe). */
const itemKey = z.string().regex(/^[\w-]{1,40}$/, "Item inválido")

/** Identidade visual do épico (a da coluna dele). */
export const epicAppearanceSchema = z.object({ color: colorValueSchema, icon: z.enum(COLUMN_ICON_KEYS), columnName })

/** Primeira etapa do assistente. */
export const epicIdentitySchema = epicAppearanceSchema.extend({
    title,
    projectId: epicIdSchema,
    description: z.string().max(100_000, "Descrição muito longa").optional(),
    priority: z.enum(TASK_PRIORITIES).optional(),
})
export type EpicIdentityInput = z.input<typeof epicIdentitySchema>

/** Entrega nova, tarefa existente ou issue ainda sem tarefa. */
export const epicChildInputSchema = z.discriminatedUnion("kind", [
    z.object({
        kind: z.literal("new"),
        key: itemKey,
        title,
        description: z.string().max(100_000, "Descrição muito longa").optional(),
        /** Ausente = o projeto do épico. */
        projectId: epicIdSchema.optional(),
        taskType: z.enum(TASK_TYPES).exclude(["plugin"]).nullable().optional(),
        priority: z.enum(TASK_PRIORITIES).optional(),
        /** Ausente = a coluna do épico. */
        columnId: columnKey.optional(),
    }),
    z.object({
        kind: z.literal("task"),
        key: itemKey,
        taskId: epicIdSchema,
        /** Épico da tarefa na hora da escolha (`null` = avulsa). Obrigatório na edição do grafo. */
        fromEpicId: epicIdSchema.nullable().optional(),
    }),
    z.object({ kind: z.literal("issue"), key: itemKey, repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, "Repositório inválido"), number: z.number().int().positive() }),
])
export type EpicChildInput = z.infer<typeof epicChildInputSchema>

/** `blocked` é um item do assistente; `blocker` é outro item (`item:<key>`) ou uma tarefa/issue (`task:`, `issue:`). */
export const epicDependencyInputSchema = z.object({ blocked: itemKey, blocker: z.union([z.string().regex(/^item:[\w-]{1,40}$/), blockerKeySchema]) })
export type EpicDependencyInput = z.infer<typeof epicDependencyInputSchema>

const planShape = {
    /** Idempotência: repetir o envio com a mesma chave retoma a operação. */
    key: operationKey,
    children: z.array(epicChildInputSchema).max(EPIC_MAX_CHILDREN, `No máximo ${EPIC_MAX_CHILDREN} tarefas por épico`),
    dependencies: z.array(epicDependencyInputSchema).max(EPIC_MAX_CHILDREN * TASK_MAX_BLOCKERS),
    /** Confirma a transferência das tarefas que já são de outro épico. */
    transfer: z.boolean().optional(),
}

function refinePlan(value: { children: EpicChildInput[]; dependencies: EpicDependencyInput[] }, ctx: z.RefinementCtx) {
    const keys = new Set(value.children.map((child) => child.key))
    if (keys.size !== value.children.length) ctx.addIssue({ code: "custom", message: "Há tarefas repetidas na lista", path: ["children"] })
    const taskIds = value.children.flatMap((child) => (child.kind === "task" ? [child.taskId] : []))
    if (new Set(taskIds).size !== taskIds.length) ctx.addIssue({ code: "custom", message: "Há tarefas repetidas na lista", path: ["children"] })
    for (const [index, item] of value.dependencies.entries()) {
        const blocker = item.blocker.startsWith("item:") ? item.blocker.slice(5) : null
        if (!keys.has(item.blocked) || (blocker !== null && !keys.has(blocker))) ctx.addIssue({ code: "custom", message: "Dependência de uma tarefa que não está na lista", path: ["dependencies", index] })
    }
    for (const key of keys) {
        if (value.dependencies.filter((item) => item.blocked === key).length > TASK_MAX_BLOCKERS) ctx.addIssue({ code: "custom", message: `No máximo ${TASK_MAX_BLOCKERS} dependências por tarefa`, path: ["dependencies"] })
    }
}

/** Como o épico conduz as entregas; ausente = os padrões. Criar ou converter nunca inicia a execução. */
const executionShape = { execution: epicExecutionConfigSchema.optional() }

export const createEpicSchema = epicIdentitySchema.extend({ ...planShape, ...executionShape }).superRefine(refinePlan)
export type CreateEpicInput = z.infer<typeof createEpicSchema>

/** Dependência a remover, como a pessoa a viu (`linkVersion`). */
const removedLinkSchema = z.object({ blocker: blockerKeySchema, version: z.string().regex(/^[a-f0-9]{24}@\d*$/, "Versão da dependência inválida") })

/** Edição visual da estrutura: tarefas novas ou vinculadas e o que muda nas dependências das que já estão no épico. */
export const saveStructureSchema = z
    .object({
        ...planShape,
        /** `structureRevision` do grafo em que o rascunho foi feito. */
        revision: z.string().regex(/^[a-f0-9]{24}$/, "Revisão inválida"),
        changes: z
            .array(z.object({ taskId: epicIdSchema, added: z.array(epicDependencyInputSchema.shape.blocker).max(TASK_MAX_BLOCKERS), removed: z.array(removedLinkSchema).max(TASK_MAX_BLOCKERS) }))
            .max(EPIC_MAX_CHILDREN),
    })
    .superRefine((value, ctx) => {
        refinePlan(value, ctx)
        const keys = new Set(value.children.map((child) => child.key))
        for (const [index, child] of value.children.entries()) {
            if (child.kind === "issue") ctx.addIssue({ code: "custom", message: "A edição do grafo só cria ou vincula tarefas", path: ["children", index] })
            if (child.kind === "task" && child.fromEpicId === undefined) ctx.addIssue({ code: "custom", message: "Informe o épico atual da tarefa", path: ["children", index, "fromEpicId"] })
        }
        if (!value.children.length && !value.changes.length) ctx.addIssue({ code: "custom", message: "Nada para salvar", path: ["changes"] })
        if (new Set(value.changes.map((change) => change.taskId)).size !== value.changes.length) ctx.addIssue({ code: "custom", message: "Há tarefas repetidas na lista", path: ["changes"] })
        for (const [index, change] of value.changes.entries()) {
            if (change.added.some((blocker) => blocker.startsWith("item:") && !keys.has(blocker.slice(5)))) ctx.addIssue({ code: "custom", message: "Dependência de uma tarefa que não está na lista", path: ["changes", index] })
        }
    })
export type SaveStructureInput = z.infer<typeof saveStructureSchema>

/** Conversão de uma tarefa existente em épico. */
export const convertEpicSchema = epicAppearanceSchema
    .extend({
        ...planShape,
        ...executionShape,
        taskId: epicIdSchema,
        /** Coluna nova, uma coluna que já existe ou nenhuma (só histórico concluído). */
        column: z.discriminatedUnion("mode", [z.object({ mode: z.literal("new") }), z.object({ mode: z.literal("existing"), key: columnKey }), z.object({ mode: z.literal("none") })]),
        concluded: z.boolean(),
    })
    .superRefine((value, ctx) => {
        refinePlan(value, ctx)
        if (value.column.mode === "none" && !value.concluded) ctx.addIssue({ code: "custom", message: "Épico ativo precisa de uma coluna", path: ["column"] })
        if (value.children.some((child) => child.kind === "new")) ctx.addIssue({ code: "custom", message: "A conversão só vincula tarefas e issues que já existem", path: ["children"] })
    })
export type ConvertEpicInput = z.infer<typeof convertEpicSchema>

export const updateEpicSchema = z
    .object({ title, description: z.string().max(100_000, "Descrição muito longa"), priority: z.enum(TASK_PRIORITIES), color: colorValueSchema, icon: z.enum(COLUMN_ICON_KEYS), columnName })
    .partial()
    .refine((value) => Object.values(value).some((item) => item !== undefined), "Nada para atualizar")
export type UpdateEpicInput = z.infer<typeof updateEpicSchema>

export const linkEpicChildrenSchema = z.object({
    taskIds: childIds,
    transfer: z.boolean().optional(),
    /** Épico de cada tarefa quando a pessoa confirmou (`null` = avulsa); se mudou, o vínculo é recusado. */
    origins: z.record(epicIdSchema, epicIdSchema.nullable()).optional(),
})
export const unlinkEpicChildrenSchema = z.object({ taskIds: childIds })
export const reorderEpicChildrenSchema = z.object({ order: childIds })

/**
 * Concluir ou arquivar: a remoção da coluna é opcional e exige o destino dos cards que restarem. `keepMonitoring: false` desativa o
 * acompanhamento ao concluir; ausente o mantém. Arquivar sempre o desativa.
 */
export const closeEpicSchema = z.object({ removeColumn: z.boolean(), moveRemainingTo: columnKey.nullable().optional(), keepMonitoring: z.boolean().optional() })
export type CloseEpicInput = z.infer<typeof closeEpicSchema>

export const reconcileEpicSchema = z.object({ key: z.string().min(1).max(300), side: z.enum(["opex", "github"]) })
export type ReconcileEpicInput = z.infer<typeof reconcileEpicSchema>

/** Issues a importar (`dono/nome#12` ou a URL). */
export const importEpicIssuesSchema = z.object({ issues: z.array(z.string().trim().min(1).max(300)).min(1, "Informe ao menos uma issue").max(EPIC_MAX_CHILDREN), transfer: z.boolean().optional() })

export const conversionPreviewSchema = z.object({ taskId: epicIdSchema })

/** Issue que organiza as entregas como sub-issues (`dono/nome#12` ou a URL). */
export const subIssuesSchema = z.object({ issue: z.string().trim().max(300).refine((value) => parseIssueRef(value) !== null, "Informe dono/repo#123 ou a URL da issue") })

/** Lista completa de bloqueadoras de uma tarefa. */
export const setDependenciesSchema = z.object({ blockers: z.array(blockerKeySchema).max(TASK_MAX_BLOCKERS, `No máximo ${TASK_MAX_BLOCKERS} dependências por tarefa`) })

export const dependencyExceptionSchema = z.object({
    reason: z.string().trim().min(EXCEPTION_REASON_MIN, `Explique o motivo (mínimo de ${EXCEPTION_REASON_MIN} caracteres)`).max(EXCEPTION_REASON_MAX, `Máximo de ${EXCEPTION_REASON_MAX} caracteres`),
})
