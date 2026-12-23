import { z } from "zod"
import { attachmentIdsSchema } from "./attachments/schemas"
import { colorValueSchema } from "@/lib/colors"
import { COLUMN_ICON_KEYS, COLUMN_KEY_PATTERN } from "./board"
import { TASK_AGENTIC_FLOWS, TASK_PRIORITIES, TASK_TYPES } from "./constants"
import { PLUGIN_ID_PATTERN, PLUGIN_SCOPES } from "@/features/plugins/constants"

const columnKey = z.string().regex(COLUMN_KEY_PATTERN, "Coluna inválida")
const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Identificador inválido")

/** Comentário na tarefa (`POST /api/tasks/[id]/comments`); `lineRef` comenta uma linha. */
export const commentSchema = z.object({
    content: z.string().trim().min(1, "Escreva um comentário").max(5000, "Máximo de 5000 caracteres"),
    /** Comentário de linha: a linha comentada (o servidor monta a citação e o marcador). */
    lineRef: z
        .object({
            field: z.enum(["description", "technicalSpec", "comment"]),
            commentId: objectId.nullable().optional(),
            line: z.number().int().positive(),
            text: z.string().trim().min(1, "Linha vazia").max(20_000),
            /** Comentário de trecho: o texto selecionado (a linha é a última coberta). */
            selection: z
                .object({
                    text: z.string().trim().min(1, "Trecho vazio").max(1000, "Trecho com mais de 1.000 caracteres: selecione menos texto"),
                    lines: z.number().int().min(1).max(500),
                    occurrence: z.number().int().min(0).max(1000),
                    startLine: z.number().int().positive(),
                })
                .optional(),
        })
        .refine((ref) => ref.field !== "comment" || Boolean(ref.commentId), { message: "Informe o comentário da linha", path: ["commentId"] })
        .optional(),
})
export type CommentInput = z.infer<typeof commentSchema>
const markdown = z.string().optional()

/**
 * Alvo de uma tarefa do tipo Plugin (OPE-172): o escopo (plugin do dono ou de um cliente) e,
 * opcionalmente, o plugin existente a alterar (sem ele, a mesa cria um plugin novo).
 */
export const taskPluginTargetSchema = z.object({
    scope: z.enum(PLUGIN_SCOPES),
    clientId: objectId.nullable().optional(),
    pluginId: z.string().regex(PLUGIN_ID_PATTERN, "Plugin inválido").nullable().optional(),
})
export type TaskPluginTarget = z.infer<typeof taskPluginTargetSchema>

/** Regra do alvo do plugin (pt-BR), ou `null` quando vale. */
export function pluginTargetIssue(taskType: string | null | undefined, target: TaskPluginTarget | null | undefined): { path: string; message: string } | null {
    if (taskType !== "plugin") return null
    if (!target) return { path: "pluginTarget", message: "Informe o escopo do plugin" }
    if (target.scope === "client" && !target.clientId) return { path: "pluginTarget.clientId", message: "Escolha o cliente do plugin" }
    return null
}

const refinePluginTarget = (value: { taskType?: string | null; pluginTarget?: TaskPluginTarget | null }, ctx: z.RefinementCtx) => {
    const issue = pluginTargetIssue(value.taskType, value.pluginTarget)
    if (issue) ctx.addIssue({ code: "custom", message: issue.message, path: issue.path.split(".") })
}

/** Bloqueadora de uma tarefa (OPE-272): outra tarefa, uma issue externa ou uma tarefa já excluída (só para manter). */
export const blockerKeySchema = z.string().regex(/^(?:task:[a-f0-9]{24}|deleted:[a-f0-9]{24}|issue:[\w.-]+\/[\w.-]+#\d+)$/i, "Dependência inválida")

/** Tarefa (criar/editar). Mesmo schema no formulário e na API. */
export const taskInputSchema = z.object({
    title: z.string().trim().min(1, "Informe o título").max(200, "Máximo de 200 caracteres"),
    projectId: objectId,
    columnId: columnKey,
    description: markdown,
    technicalSpec: markdown,
    taskType: z.enum(TASK_TYPES).nullable().optional(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    /** Só no tipo Plugin (OPE-172). */
    pluginTarget: taskPluginTargetSchema.nullable().optional(),
    /** Épico da tarefa (id da tarefa principal); `null` desvincula. */
    epicId: objectId.nullable().optional(),
    /** Lista completa do que bloqueia a tarefa (ausente = não muda). */
    blockers: z.array(blockerKeySchema).max(50, "No máximo 50 dependências por tarefa").optional(),
})
export type TaskInput = z.infer<typeof taskInputSchema>

/**
 * Formulário da tarefa: o mesmo contrato da API **sem a especificação técnica** (ela sai do
 * formulário e será gerada de forma agêntica).
 */
export const taskFormSchema = taskInputSchema.omit({ technicalSpec: true }).superRefine(refinePluginTarget)
export type TaskFormValues = z.infer<typeof taskFormSchema>

export const createTaskSchema = taskInputSchema
    .extend({
        /** Anexos enviados no formulário, antes de a tarefa existir (vinculados na criação). */
        attachmentIds: attachmentIdsSchema,
    })
    .superRefine(refinePluginTarget)
export type CreateTaskInput = z.infer<typeof createTaskSchema>

/**
 * Edição parcial: ao menos um campo. `agenticFlow` fica FORA do `taskInputSchema` (não aparece no
 * formulário nem na criação): é ajustado na tela de desenvolvimento, ao abrir/preparar a mesa.
 * `null` volta a seguir o padrão da central (OPE-79).
 */
export const updateTaskSchema = taskInputSchema
    .partial()
    .extend({
        agenticFlow: z.enum(TASK_AGENTIC_FLOWS).nullable().optional(),
        /** "Gerar plano após refinar" só desta tarefa (OPE-137); `null` segue o padrão da central. */
        planAfterRefinement: z.boolean().nullable().optional(),
        /** Troca de um épico por outro: o épico de origem que a pessoa confirmou (409 sem ele ou se já mudou). */
        transferFrom: objectId.nullable().optional(),
    })
    .refine((value) => Object.values(value).some((item) => item !== undefined), "Nada para atualizar")
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>

/** Mover a tarefa de coluna (arrastar / "Mover para…"). */
export const moveTaskSchema = z.object({
    targetColumn: columnKey,
    order: z.number().finite().optional(),
})
export type MoveTaskInput = z.infer<typeof moveTaskSchema>

/**
 * Edita as horas estimadas de uma tarefa do portal (`PATCH /api/tasks/[id]/estimate`). As horas do
 * cliente e o faturamento são recalculados pelo servidor com o fator e o custo/hora do cliente que
 * originou a tarefa.
 */
export const updateTaskEstimateSchema = z.object({
    hours: z.number({ error: "Informe as horas" }).min(0, "Mínimo 0").max(10_000, "Máximo 10000"),
})
export type UpdateTaskEstimateInput = z.infer<typeof updateTaskEstimateSchema>

/**
 * Define, troca ou remove o cliente da tarefa (`PATCH /api/tasks/[id]/client`). `null` remove o
 * cliente e, com ele, a estimativa (o campo de estimativa some da tarefa).
 */
export const setTaskClientSchema = z.object({ clientId: objectId.nullable() })
export type SetTaskClientInput = z.infer<typeof setTaskClientSchema>

/** Coluna (criar/editar). Mesmo schema no formulário e na API. */
export const columnInputSchema = z.object({
    name: z.string().trim().min(1, "Informe o nome").max(40, "Máximo de 40 caracteres"),
    /** Hex `#RRGGBB`; os nomes antigos da paleta (`violet`…) ainda são aceitos e viram hex. */
    color: colorValueSchema,
    icon: z.enum(COLUMN_ICON_KEYS),
    description: z.string().trim().max(200, "Máximo de 200 caracteres"),
    wipLimit: z.number({ error: "Informe um número" }).int("Use um número inteiro").min(1, "Mínimo 1").max(999, "Máximo 999").nullable(),
})
export type ColumnInput = z.infer<typeof columnInputSchema>

export const createColumnSchema = columnInputSchema.extend({
    /** Cria logo depois desta coluna (sem: no fim). */
    afterKey: z.string().max(60).nullable().optional(),
})
export type CreateColumnInput = z.infer<typeof createColumnSchema>

export const reorderColumnsSchema = z.object({ order: z.array(z.string().max(60)).min(1).max(100) })

/** Ação de uma tarefa num lote (`POST /api/tasks/bulk`). */
export const bulkTaskActionSchema = z.discriminatedUnion("type", [
    z.object({ type: z.literal("move"), column: columnKey, order: z.number().finite().optional() }),
    z.object({ type: z.literal("priority"), priority: z.enum(TASK_PRIORITIES) }),
    z.object({ type: z.literal("archive"), archive: z.boolean() }),
])
export type BulkTaskAction = z.infer<typeof bulkTaskActionSchema>

export const BULK_MAX_ITEMS = 200

/** Lote: cada item tem a própria ação (o "Desfazer" devolve valores diferentes por tarefa). */
export const bulkTasksSchema = z.object({
    items: z
        .array(z.object({ id: objectId, action: bulkTaskActionSchema }))
        .min(1, "Selecione ao menos uma tarefa")
        .max(BULK_MAX_ITEMS, `No máximo ${BULK_MAX_ITEMS} tarefas por vez`),
})
export type BulkTasksInput = z.input<typeof bulkTasksSchema>

export interface BulkTaskResult {
    id: string
    ok: boolean
    error?: string
}
