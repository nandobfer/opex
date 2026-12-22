import { z } from "zod"
import { aiProviderIdSchema, aiTextProviderIdSchema } from "@nandobfer/integracoes/modules/integrations/ia/ai/schemas"
import { addFallbackIssues, fallbackListSchema } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/model-fallbacks"
import { addModalityIssue, modelModalitySchema } from "./model-modality"
import { DEFAULT_TASK_TAXONOMY, MAX_TASK_TAGS, MAX_TAXONOMY_TAGS, TASK_TAG_ID_MAX, TASK_TAG_LABEL_MAX } from "@/features/tasks/tags"
import {
    DEFAULT_TASK_SUMMARY_INSTRUCTIONS,
    DEFAULT_PLUGIN_VERSION_SUMMARY_INSTRUCTIONS,
    DEFAULT_TASK_TAGS_INSTRUCTIONS,
    DEFAULT_BUDGET_PREVIEW_INSTRUCTIONS,
    DEFAULT_ESTIMATE_HOURS_INSTRUCTIONS,
    DEFAULT_TASK_REFINEMENT_INSTRUCTIONS,
    REFINEMENT_INSTRUCTIONS_SOURCES,
    TASK_SUMMARY_MAX_LENGTH_DEFAULT,
    TASK_SUMMARY_MAX_LENGTH_MAX,
    TASK_SUMMARY_MAX_LENGTH_MIN,
} from "./constants"

/** Configuração da feature "Resumos de tarefas" — mesmo schema na tela e na API. */
export const taskSummarySettingsSchema = z
    .object({
        enabled: z.boolean(),
        provider: aiTextProviderIdSchema.nullable(),
        model: z.string().trim().max(200).nullable(),
        agent: z.string().trim().max(100).nullable(),
        variant: z.string().trim().max(50).nullable(),
        temperature: z.number({ error: "Informe um número" }).min(0, "Mínimo 0").max(2, "Máximo 2").nullable(),
        maxOutputTokens: z.number({ error: "Informe um número" }).int("Use um número inteiro").min(256, "Mínimo 256").max(65_536, "Máximo 65.536").nullable(),
        instructions: z.string().trim().min(1, "Informe as instruções").max(8000, "Até 8.000 caracteres"),
        maxLength: z
            .number({ error: "Informe um número" })
            .int("Use um número inteiro")
            .min(TASK_SUMMARY_MAX_LENGTH_MIN, `Mínimo ${TASK_SUMMARY_MAX_LENGTH_MIN}`)
            .max(TASK_SUMMARY_MAX_LENGTH_MAX, `Máximo ${TASK_SUMMARY_MAX_LENGTH_MAX}`),
    })
    .superRefine((value, ctx) => {
        if (!value.enabled) return
        if (!value.provider) ctx.addIssue({ code: "custom", path: ["provider"], message: "Selecione o provedor" })
        if (!value.model) ctx.addIssue({ code: "custom", path: ["model"], message: "Selecione o modelo" })
    })

export type TaskSummarySettings = z.infer<typeof taskSummarySettingsSchema>

export const DEFAULT_TASK_SUMMARY_SETTINGS: TaskSummarySettings = {
    enabled: false,
    provider: null,
    model: null,
    agent: null,
    variant: null,
    temperature: null,
    maxOutputTokens: null,
    instructions: DEFAULT_TASK_SUMMARY_INSTRUCTIONS,
    maxLength: TASK_SUMMARY_MAX_LENGTH_DEFAULT,
}

/** Configuração da feature "Orçamentos" (prévia/estimativa do portal do cliente). */
export const budgetPreviewSettingsSchema = z
    .object({
        enabled: z.boolean(),
        provider: aiTextProviderIdSchema.nullable(),
        model: z.string().trim().max(200).nullable(),
        agent: z.string().trim().max(100).nullable(),
        variant: z.string().trim().max(50).nullable(),
        temperature: z.number({ error: "Informe um número" }).min(0, "Mínimo 0").max(2, "Máximo 2").nullable(),
        maxOutputTokens: z.number({ error: "Informe um número" }).int("Use um número inteiro").min(256, "Mínimo 256").max(65_536, "Máximo 65.536").nullable(),
        instructions: z.string().trim().min(1, "Informe as instruções").max(8000, "Até 8.000 caracteres"),
    })
    .superRefine((value, ctx) => {
        if (!value.enabled) return
        if (!value.provider) ctx.addIssue({ code: "custom", path: ["provider"], message: "Selecione o provedor" })
        if (!value.model) ctx.addIssue({ code: "custom", path: ["model"], message: "Selecione o modelo" })
    })

export type BudgetPreviewSettings = z.infer<typeof budgetPreviewSettingsSchema>

export const DEFAULT_BUDGET_PREVIEW_SETTINGS: BudgetPreviewSettings = {
    enabled: false,
    provider: null,
    model: null,
    agent: null,
    variant: null,
    temperature: null,
    maxOutputTokens: null,
    instructions: DEFAULT_BUDGET_PREVIEW_INSTRUCTIONS,
}

/** Configuração da feature "Estimar prazos" — estima as horas por tarefas semelhantes (modelo de texto ou de decisão). */
export const estimateHoursSettingsSchema = z
    .object({
        enabled: z.boolean(),
        provider: aiProviderIdSchema.nullable(),
        model: z.string().trim().max(200).nullable(),
        /** Modalidade do modelo (OPE-269): texto ou decisão (ausente = texto; o JEV é sempre decisão). */
        modality: modelModalitySchema,
        agent: z.string().trim().max(100).nullable(),
        variant: z.string().trim().max(50).nullable(),
        temperature: z.number({ error: "Informe um número" }).min(0, "Mínimo 0").max(2, "Máximo 2").nullable(),
        maxOutputTokens: z.number({ error: "Informe um número" }).int("Use um número inteiro").min(256, "Mínimo 256").max(65_536, "Máximo 65.536").nullable(),
        instructions: z.string().trim().min(1, "Informe as instruções").max(8000, "Até 8.000 caracteres"),
        similarLimit: z.number({ error: "Informe um número" }).int("Use um número inteiro").min(1, "Mínimo 1").max(20, "Máximo 20"),
    })
    .superRefine((value, ctx) => {
        addModalityIssue(ctx, value, ["model"])
        if (!value.enabled) return
        if (!value.provider) ctx.addIssue({ code: "custom", path: ["provider"], message: "Selecione o provedor" })
        if (!value.model) ctx.addIssue({ code: "custom", path: ["model"], message: "Selecione o modelo" })
    })

export type EstimateHoursSettings = z.infer<typeof estimateHoursSettingsSchema>

export const DEFAULT_ESTIMATE_HOURS_SETTINGS: EstimateHoursSettings = {
    enabled: false,
    provider: null,
    model: null,
    agent: null,
    variant: null,
    temperature: null,
    maxOutputTokens: null,
    instructions: DEFAULT_ESTIMATE_HOURS_INSTRUCTIONS,
    similarLimit: 5,
}

/** Entrada da taxonomia de tags (id estável + rótulo). */
export const taskTagDefSchema = z.object({
    id: z.string().trim().min(1, "Informe o identificador").max(TASK_TAG_ID_MAX, "Identificador muito longo"),
    label: z.string().trim().min(1, "Informe o rótulo").max(TASK_TAG_LABEL_MAX, "Rótulo muito longo"),
})

/**
 * Configuração da feature "Tags de tarefas" — provedor, modelo (de texto ou de decisão) e a **taxonomia
 * fechada** de tags. Com um modelo de decisão, cada tag vira uma pergunta `noul` e vale o `jevThreshold`.
 */
export const taskTagsSettingsSchema = z
    .object({
        enabled: z.boolean(),
        provider: aiProviderIdSchema.nullable(),
        model: z.string().trim().max(200).nullable(),
        /** Modalidade do modelo (OPE-269): texto ou decisão (ausente = texto; o JEV é sempre decisão). */
        modality: modelModalitySchema,
        agent: z.string().trim().max(100).nullable(),
        variant: z.string().trim().max(50).nullable(),
        temperature: z.number({ error: "Informe um número" }).min(0, "Mínimo 0").max(2, "Máximo 2").nullable(),
        maxOutputTokens: z.number({ error: "Informe um número" }).int("Use um número inteiro").min(256, "Mínimo 256").max(65_536, "Máximo 65.536").nullable(),
        instructions: z.string().trim().min(1, "Informe as instruções").max(8000, "Até 8.000 caracteres"),
        maxTags: z.number({ error: "Informe um número" }).int("Use um número inteiro").min(1, "Mínimo 1").max(MAX_TASK_TAGS, `Máximo ${MAX_TASK_TAGS}`),
        jevThreshold: z.number({ error: "Informe um número" }).min(0.05, "Mínimo 0,05").max(0.95, "Máximo 0,95"),
        taxonomy: z.array(taskTagDefSchema).max(MAX_TAXONOMY_TAGS, `Máximo ${MAX_TAXONOMY_TAGS} tags`),
    })
    .superRefine((value, ctx) => {
        addModalityIssue(ctx, value, ["model"])
        if (!value.enabled) return
        if (!value.provider) ctx.addIssue({ code: "custom", path: ["provider"], message: "Selecione o provedor" })
        if (!value.model) ctx.addIssue({ code: "custom", path: ["model"], message: "Selecione o modelo" })
        if (value.taxonomy.length === 0) ctx.addIssue({ code: "custom", path: ["taxonomy"], message: "Adicione ao menos uma tag à taxonomia" })
        const seen = new Set<string>()
        for (const [index, tag] of value.taxonomy.entries()) {
            if (seen.has(tag.id)) ctx.addIssue({ code: "custom", path: ["taxonomy", index, "id"], message: "Identificador repetido" })
            seen.add(tag.id)
        }
    })

export type TaskTagsSettings = z.infer<typeof taskTagsSettingsSchema>

export const DEFAULT_TASK_TAGS_SETTINGS: TaskTagsSettings = {
    enabled: false,
    provider: null,
    model: null,
    agent: null,
    variant: null,
    temperature: null,
    maxOutputTokens: null,
    instructions: DEFAULT_TASK_TAGS_INSTRUCTIONS,
    maxTags: 5,
    jevThreshold: 0.5,
    taxonomy: DEFAULT_TASK_TAXONOMY,
}

/**
 * Configuração do "Agente Refinador" (feature `task-refinement`) — agente do OpenCode que lê a
 * tarefa, faz perguntas (formulários) e reescreve a especificação técnica até ela ficar clara.
 * Exclusiva do OpenCode (depende de sessão longa e do sistema de perguntas), como "Estimar prazos".
 *
 * As instruções vêm do texto (`instructions`) ou de uma skill do OpenCode (`skill`, pelo id), conforme
 * `instructionsSource`. Os dois valores são sempre guardados: trocar de origem não apaga o outro, e o
 * texto é o fallback quando a skill não pode ser usada.
 */
export const taskRefinementSettingsSchema = z
    .object({
        enabled: z.boolean(),
        model: z.string().trim().max(200).nullable(),
        agent: z.string().trim().max(100).nullable(),
        variant: z.string().trim().max(50).nullable(),
        /** Modelos de fallback (OPE-181): tentados em ordem, no mesmo turno, quando o modelo falha no provedor. */
        fallbacks: fallbackListSchema,
        instructionsSource: z.enum(REFINEMENT_INSTRUCTIONS_SOURCES),
        instructions: z.string().trim().min(1, "Informe as instruções").max(8000, "Até 8.000 caracteres"),
        skill: z.string().trim().max(200).nullable(),
        include: z.object({ comments: z.boolean(), history: z.boolean() }),
    })
    .superRefine((value, ctx) => {
        addFallbackIssues(ctx, value.fallbacks, value, ["fallbacks"])
        if (value.instructionsSource === "skill" && !value.skill) ctx.addIssue({ code: "custom", path: ["skill"], message: "Selecione a skill" })
        if (!value.enabled) return
        if (!value.model) ctx.addIssue({ code: "custom", path: ["model"], message: "Selecione o modelo" })
    })

export type TaskRefinementSettings = z.infer<typeof taskRefinementSettingsSchema>

export const DEFAULT_TASK_REFINEMENT_SETTINGS: TaskRefinementSettings = {
    enabled: false,
    model: null,
    agent: "plan",
    variant: null,
    fallbacks: [],
    instructionsSource: "text",
    instructions: DEFAULT_TASK_REFINEMENT_INSTRUCTIONS,
    skill: null,
    include: { comments: true, history: true },
}


/** Configuração da feature "Descritivo de versão de plugin" (OPE-172) — mesmo schema na tela e na API. */
export const pluginVersionSummarySettingsSchema = z
    .object({
        enabled: z.boolean(),
        provider: aiTextProviderIdSchema.nullable(),
        model: z.string().trim().max(200).nullable(),
        agent: z.string().trim().max(100).nullable(),
        variant: z.string().trim().max(50).nullable(),
        temperature: z.number({ error: "Informe um número" }).min(0, "Mínimo 0").max(2, "Máximo 2").nullable(),
        maxOutputTokens: z.number({ error: "Informe um número" }).int("Use um número inteiro").min(256, "Mínimo 256").max(65_536, "Máximo 65.536").nullable(),
        instructions: z.string().trim().min(1, "Informe as instruções").max(8000, "Até 8.000 caracteres"),
    })
    .superRefine((value, ctx) => {
        if (!value.enabled) return
        if (!value.provider) ctx.addIssue({ code: "custom", path: ["provider"], message: "Selecione o provedor" })
        if (!value.model) ctx.addIssue({ code: "custom", path: ["model"], message: "Selecione o modelo" })
    })

export type PluginVersionSummarySettings = z.infer<typeof pluginVersionSummarySettingsSchema>

export const DEFAULT_PLUGIN_VERSION_SUMMARY_SETTINGS: PluginVersionSummarySettings = {
    enabled: false,
    provider: null,
    model: null,
    agent: null,
    variant: null,
    temperature: null,
    maxOutputTokens: null,
    instructions: DEFAULT_PLUGIN_VERSION_SUMMARY_INSTRUCTIONS,
}
