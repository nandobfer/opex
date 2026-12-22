import { z, type ZodType } from "zod"
import { DomainError } from "@/lib/api/route"
import { runAfterResponse } from "@/lib/after-response"
import { listAiSkills } from "@nandobfer/integracoes/modules/integrations/ia/ai/catalog"
import { confirmAiProviderConnection } from "@nandobfer/integracoes/modules/integrations/ia/ai/connection"
import { AiProviderError } from "@nandobfer/integracoes/modules/integrations/ia/ai/errors"
import {
    agentAvailability,
    assertAgentCatalog,
    loadAgentSettings,
    normalizeProviderFields,
    persistAgentSettings,
    type AiProviderSettings,
    type LoadedAgentSettings,
} from "@nandobfer/integracoes/ia/agents/server"
import { normalizeTaxonomy } from "@/features/tasks/tags"
import { modalityOf, normalizeModality, withSavedModality } from "../model-modality"
import { resolveRefinementSkill } from "../refinement-skill"
import { assertDecisionModels } from "./decision-catalog"
import { normalizeFallbacks, type ModelChoice } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/model-fallbacks"
import {
    DEFAULT_BUDGET_PREVIEW_SETTINGS,
    DEFAULT_ESTIMATE_HOURS_SETTINGS,
    DEFAULT_PLUGIN_VERSION_SUMMARY_SETTINGS,
    pluginVersionSummarySettingsSchema,
    type PluginVersionSummarySettings,
    DEFAULT_TASK_REFINEMENT_SETTINGS,
    DEFAULT_TASK_SUMMARY_SETTINGS,
    DEFAULT_TASK_TAGS_SETTINGS,
    budgetPreviewSettingsSchema,
    estimateHoursSettingsSchema,
    taskRefinementSettingsSchema,
    taskSummarySettingsSchema,
    taskTagsSettingsSchema,
    type BudgetPreviewSettings,
    type EstimateHoursSettings,
    type TaskRefinementSettings,
    type TaskSummarySettings,
    type TaskTagsSettings,
} from "../schemas"
import type { AiFeatureAvailability, BudgetPreviewSettingsDto, EstimateHoursSettingsDto, PluginVersionSummarySettingsDto, RefinementSkillStateDto, TaskRefinementSettingsDto, TaskSummarySettingsDto, TaskTagsSettingsDto } from "../types"
import { PR_REVIEW_FEATURE } from "@/features/pr-review/constants"
import { DEFAULT_PR_REVIEW_SETTINGS, prReviewSettingsSchema, type PrReviewSettings } from "@/features/pr-review/schemas"
import type { PrReviewSettingsDto } from "@/features/pr-review/types"

const TASK_SUMMARY_FEATURE = "task-summary"
const TASK_TAGS_FEATURE = "task-tags"
const BUDGET_PREVIEW_FEATURE = "budget-preview"
const ESTIMATE_HOURS_FEATURE = "estimate-hours"
const TASK_REFINEMENT_FEATURE = "task-refinement"
const PLUGIN_VERSION_SUMMARY_FEATURE = "plugin-version-summary"

/**
 * Configuração das features e agentes de IA do Opex. Desde a OPE-230 o core (configuração salva em
 * `ai_feature_settings`, disponibilidade, conferência do catálogo, auditoria `FeatureIA` e o evento
 * `ai-feature-updated`) é da biblioteca (`@nandobfer/integracoes/ia/agents/server`); aqui ficam os schemas, os
 * valores iniciais e as regras de cada feature do Opex.
 */

/** Campos de provedor comuns a toda feature de IA. */
export type ProviderSettings = AiProviderSettings

/** Configuração salva (validada); inválida ou ausente cai nos valores iniciais. */
export function loadFeature<T>(feature: string, schema: ZodType<T>, defaults: T): Promise<LoadedAgentSettings<T>> {
    return loadAgentSettings(feature, schema, defaults)
}

/** Pode ser usada agora? Sem `available`, `reason` explica (botão desabilitado com o motivo). */
export function availability(settings: Pick<ProviderSettings, "enabled" | "provider" | "model">, featureLabel: string): Promise<AiFeatureAvailability> {
    return agentAvailability(settings, featureLabel)
}

/** Confere no provedor o modelo, a variante e o agente escolhidos e, no OpenCode, os modelos de fallback (OPE-181). */
export function assertCatalog(settings: ProviderSettings, fallbacks: readonly ModelChoice[] = []): Promise<void> {
    return assertAgentCatalog(settings, fallbacks)
}

/** Confere o modelo no catálogo da modalidade escolhida (OPE-269): decisão no de decisão, texto na conferência comum. */
export async function assertModelCatalog(settings: ProviderSettings & { modality?: string | null }): Promise<void> {
    if (!settings.provider || modalityOf(settings.provider, settings.modality) === "text") return assertCatalog(settings)
    if (settings.model) await assertDecisionModels(settings.enabled, [{ provider: settings.provider, model: settings.model }])
}

const normalizeProvider = normalizeProviderFields

export function normalizeTaskSummarySettings(input: TaskSummarySettings): TaskSummarySettings {
    return normalizeProvider(input)
}

export function persistFeature<T>(feature: string, next: T, actorId: string, before: { isDefault: boolean; settings: T }): Promise<void> {
    return persistAgentSettings(feature, next, actorId, before)
}

// ── Resumos de tarefas ───────────────────────────────────────────────────────

export async function loadTaskSummarySettings(): Promise<{ settings: TaskSummarySettings; isDefault: boolean; updatedAt: Date | null }> {
    return loadFeature(TASK_SUMMARY_FEATURE, taskSummarySettingsSchema, DEFAULT_TASK_SUMMARY_SETTINGS)
}

export async function availabilityOfTaskSummary(settings: TaskSummarySettings): Promise<AiFeatureAvailability> {
    return availability(settings, '"Resumos de tarefas"')
}

export async function getTaskSummarySettings(): Promise<TaskSummarySettingsDto> {
    const { settings, isDefault, updatedAt } = await loadTaskSummarySettings()
    return { settings, isDefault, availability: await availabilityOfTaskSummary(settings), updatedAt: updatedAt ? updatedAt.toISOString() : null }
}

/** Ao ativar a feature, varre as tarefas não concluídas que ainda não têm resumo (em segundo plano). */
function scheduleTaskSummaryBackfill(): void {
    runAfterResponse("task-summary-backfill", async () => {
        const { runTaskSummaryBackfill } = await import("./task-summary")
        await runTaskSummaryBackfill()
    })
}

export async function saveTaskSummarySettings(input: TaskSummarySettings, actorId: string): Promise<TaskSummarySettingsDto> {
    const next = normalizeTaskSummarySettings(input)
    await assertCatalog(next)
    const before = await loadTaskSummarySettings()
    await persistFeature(TASK_SUMMARY_FEATURE, next, actorId, before)
    if (next.enabled && !before.settings.enabled) scheduleTaskSummaryBackfill()
    return getTaskSummarySettings()
}

// ── Tags de tarefas (modelo de texto ou de decisão, pela taxonomia fechada) ──

export async function loadTaskTagsSettings(): Promise<{ settings: TaskTagsSettings; isDefault: boolean; updatedAt: Date | null }> {
    return loadFeature<TaskTagsSettings>(TASK_TAGS_FEATURE, z.preprocess(withSavedModality, taskTagsSettingsSchema), DEFAULT_TASK_TAGS_SETTINGS)
}

/** A feature pode ser usada agora (qualquer provedor conectado, modelo de texto ou de decisão). */
export async function availabilityOfTaskTags(settings: TaskTagsSettings): Promise<AiFeatureAvailability> {
    return availability(settings, '"Tags de tarefas"')
}

export async function getTaskTagsSettings(): Promise<TaskTagsSettingsDto> {
    const { settings, isDefault, updatedAt } = await loadTaskTagsSettings()
    return { settings, isDefault, availability: await availabilityOfTaskTags(settings), updatedAt: updatedAt ? updatedAt.toISOString() : null }
}

/** Campos que não se aplicam ao provedor viram vazios; a taxonomia é normalizada (ids/duplicatas). */
export function normalizeTaskTagsSettings(input: TaskTagsSettings): TaskTagsSettings {
    const normalized = normalizeModality(normalizeProvider(input))
    return { ...normalized, taxonomy: normalizeTaxonomy(normalized.taxonomy) }
}

/** Ao ativar a feature, varre as tarefas não concluídas que ainda não têm tags (em segundo plano). */
function scheduleTaskTagsBackfill(): void {
    runAfterResponse("task-tags-backfill", async () => {
        const { runTaskTagsBackfill } = await import("./task-tags")
        await runTaskTagsBackfill()
    })
}

export async function saveTaskTagsSettings(input: TaskTagsSettings, actorId: string): Promise<TaskTagsSettingsDto> {
    const next = normalizeTaskTagsSettings(input)
    await assertModelCatalog(next)
    const before = await loadTaskTagsSettings()
    await persistFeature(TASK_TAGS_FEATURE, next, actorId, before)
    if (next.enabled && !before.settings.enabled) scheduleTaskTagsBackfill()
    return getTaskTagsSettings()
}

// ── Orçamentos (prévia do portal do cliente) ─────────────────────────────────

export async function loadBudgetPreviewSettings(): Promise<{ settings: BudgetPreviewSettings; isDefault: boolean; updatedAt: Date | null }> {
    return loadFeature(BUDGET_PREVIEW_FEATURE, budgetPreviewSettingsSchema, DEFAULT_BUDGET_PREVIEW_SETTINGS)
}

export async function availabilityOfBudgetPreview(settings: BudgetPreviewSettings): Promise<AiFeatureAvailability> {
    return availability(settings, '"Orçamentos"')
}

export async function getBudgetPreviewSettings(): Promise<BudgetPreviewSettingsDto> {
    const { settings, isDefault, updatedAt } = await loadBudgetPreviewSettings()
    return { settings, isDefault, availability: await availabilityOfBudgetPreview(settings), updatedAt: updatedAt ? updatedAt.toISOString() : null }
}

export function normalizeBudgetPreviewSettings(input: BudgetPreviewSettings): BudgetPreviewSettings {
    return normalizeProvider(input)
}

export async function saveBudgetPreviewSettings(input: BudgetPreviewSettings, actorId: string): Promise<BudgetPreviewSettingsDto> {
    const next = normalizeBudgetPreviewSettings(input)
    await assertCatalog(next)
    const before = await loadBudgetPreviewSettings()
    await persistFeature(BUDGET_PREVIEW_FEATURE, next, actorId, before)
    return getBudgetPreviewSettings()
}

// ── Estimar prazos (agente OpenCode que consulta o banco) ────────────────────

export async function loadEstimateHoursSettings(): Promise<{ settings: EstimateHoursSettings; isDefault: boolean; updatedAt: Date | null }> {
    return loadFeature<EstimateHoursSettings>(ESTIMATE_HOURS_FEATURE, z.preprocess(withSavedModality, estimateHoursSettingsSchema), DEFAULT_ESTIMATE_HOURS_SETTINGS)
}

/** A feature pode usar modelos de texto ou de decisão (resposta estruturada). */
export async function availabilityOfEstimateHours(settings: EstimateHoursSettings): Promise<AiFeatureAvailability> {
    return availability(settings, '"Estimar prazos"')
}

export async function getEstimateHoursSettings(): Promise<EstimateHoursSettingsDto> {
    const { settings, isDefault, updatedAt } = await loadEstimateHoursSettings()
    return { settings, isDefault, availability: await availabilityOfEstimateHours(settings), updatedAt: updatedAt ? updatedAt.toISOString() : null }
}

export function normalizeEstimateHoursSettings(input: EstimateHoursSettings): EstimateHoursSettings {
    return normalizeModality(normalizeProvider(input))
}

export async function saveEstimateHoursSettings(input: EstimateHoursSettings, actorId: string): Promise<EstimateHoursSettingsDto> {
    const next = normalizeEstimateHoursSettings(input)
    await assertModelCatalog(next)
    const before = await loadEstimateHoursSettings()
    await persistFeature(ESTIMATE_HOURS_FEATURE, next, actorId, before)
    return getEstimateHoursSettings()
}

// ── Agente Refinador (agente OpenCode que conduz perguntas até a spec ficar clara) ──

export async function loadTaskRefinementSettings(): Promise<{ settings: TaskRefinementSettings; isDefault: boolean; updatedAt: Date | null }> {
    return loadFeature(TASK_REFINEMENT_FEATURE, taskRefinementSettingsSchema, DEFAULT_TASK_REFINEMENT_SETTINGS)
}

/** A feature é exclusiva do OpenCode (depende da sessão longa e do sistema de perguntas). */
export async function availabilityOfTaskRefinement(settings: TaskRefinementSettings): Promise<AiFeatureAvailability> {
    return availability({ enabled: settings.enabled, provider: "opencode", model: settings.model }, '"Agente Refinador"')
}

/** Situação da skill salva (só com origem "skill"); OpenCode fora do ar vira `unavailable`, sem erro. */
async function refinementSkillState(settings: TaskRefinementSettings): Promise<RefinementSkillStateDto | null> {
    if (settings.instructionsSource !== "skill") return null
    const skills = await listAiSkills().catch(() => null)
    const { status, name, message } = resolveRefinementSkill(settings.skill, skills)
    return { status, name, message }
}

export async function getTaskRefinementSettings(): Promise<TaskRefinementSettingsDto> {
    const { settings, isDefault, updatedAt } = await loadTaskRefinementSettings()
    const [featureAvailability, skill] = await Promise.all([availabilityOfTaskRefinement(settings), refinementSkillState(settings)])
    return { settings, isDefault, availability: featureAvailability, skill, updatedAt: updatedAt ? updatedAt.toISOString() : null }
}

export function normalizeTaskRefinementSettings(input: TaskRefinementSettings): TaskRefinementSettings {
    return { ...input, agent: input.agent || null, variant: input.variant || null, fallbacks: normalizeFallbacks(input.fallbacks), skill: input.skill || null }
}

/**
 * Com origem "skill", confere no OpenCode que a skill existe e tem conteúdo. OpenCode desconectado só
 * bloqueia quando a feature está sendo ativada (mesma regra do catálogo).
 */
export async function assertRefinementSkill(settings: TaskRefinementSettings): Promise<void> {
    if (settings.instructionsSource !== "skill") return
    const status = await confirmAiProviderConnection("opencode")
    if (!status.connected) {
        if (settings.enabled) throw new DomainError(409, `OpenCode não está conectado${status.detail ? ` (${status.detail})` : ""}: não foi possível conferir a skill`, "AI_PROVIDER_DISCONNECTED")
        return
    }
    let skills
    try {
        skills = await listAiSkills({ fresh: true })
    } catch (error) {
        if (error instanceof AiProviderError) throw new DomainError(502, error.message, "AI_PROVIDER_ERROR")
        throw error
    }
    const state = resolveRefinementSkill(settings.skill, skills)
    if (state.status === "not_found") throw new DomainError(400, `A skill "${settings.skill}" não está instalada no OpenCode`, "AI_SKILL_NOT_FOUND")
    if (state.status === "empty") throw new DomainError(400, `A skill "${state.name}" está vazia: escolha outra ou use instruções de texto`, "AI_SKILL_EMPTY")
}

export async function saveTaskRefinementSettings(input: TaskRefinementSettings, actorId: string): Promise<TaskRefinementSettingsDto> {
    const next = normalizeTaskRefinementSettings(input)
    await assertCatalog({ enabled: next.enabled, provider: "opencode", model: next.model, agent: next.agent, variant: next.variant, temperature: null, maxOutputTokens: null }, next.fallbacks)
    await assertRefinementSkill(next)
    const before = await loadTaskRefinementSettings()
    await persistFeature(TASK_REFINEMENT_FEATURE, next, actorId, before)
    return getTaskRefinementSettings()
}

// ── Agente Revisor (agente OpenCode que executa a skill de code review) ──────

export async function loadPrReviewSettings(): Promise<{ settings: PrReviewSettings; isDefault: boolean; updatedAt: Date | null }> {
    return loadFeature(PR_REVIEW_FEATURE, prReviewSettingsSchema, DEFAULT_PR_REVIEW_SETTINGS)
}

/** Exclusiva do OpenCode (sessão com ferramentas, `gh` e skills). */
export async function availabilityOfPrReview(settings: PrReviewSettings): Promise<AiFeatureAvailability> {
    return availability({ enabled: settings.enabled, provider: "opencode", model: settings.model }, '"Agente Revisor"')
}

export async function getPrReviewSettings(): Promise<PrReviewSettingsDto> {
    const { settings, isDefault, updatedAt } = await loadPrReviewSettings()
    return { settings, isDefault, availability: await availabilityOfPrReview(settings), updatedAt: updatedAt ? updatedAt.toISOString() : null }
}

export function normalizePrReviewSettings(input: PrReviewSettings): PrReviewSettings {
    return { ...input, agent: input.agent || null, variant: input.variant || null, fallbacks: normalizeFallbacks(input.fallbacks) }
}

export async function savePrReviewSettings(input: PrReviewSettings, actorId: string): Promise<PrReviewSettingsDto> {
    const next = normalizePrReviewSettings(input)
    await assertCatalog({ enabled: next.enabled, provider: "opencode", model: next.model, agent: next.agent, variant: next.variant, temperature: null, maxOutputTokens: null }, next.fallbacks)
    const before = await loadPrReviewSettings()
    await persistFeature(PR_REVIEW_FEATURE, next, actorId, before)
    return getPrReviewSettings()
}

// ── Descritivo de versão de plugin (OPE-172) ─────────────────────────────────

export async function loadPluginVersionSummarySettings(): Promise<{ settings: PluginVersionSummarySettings; isDefault: boolean; updatedAt: Date | null }> {
    return loadFeature(PLUGIN_VERSION_SUMMARY_FEATURE, pluginVersionSummarySettingsSchema, DEFAULT_PLUGIN_VERSION_SUMMARY_SETTINGS)
}

export async function availabilityOfPluginVersionSummary(settings: PluginVersionSummarySettings): Promise<AiFeatureAvailability> {
    return availability(settings, '"Descritivo de versão de plugin"')
}

export async function getPluginVersionSummarySettings(): Promise<PluginVersionSummarySettingsDto> {
    const { settings, isDefault, updatedAt } = await loadPluginVersionSummarySettings()
    return { settings, isDefault, availability: await availabilityOfPluginVersionSummary(settings), updatedAt: updatedAt ? updatedAt.toISOString() : null }
}

export async function savePluginVersionSummarySettings(input: PluginVersionSummarySettings, actorId: string): Promise<PluginVersionSummarySettingsDto> {
    const next = normalizeProvider(input)
    await assertCatalog(next)
    const before = await loadPluginVersionSummarySettings()
    await persistFeature(PLUGIN_VERSION_SUMMARY_FEATURE, next, actorId, before)
    return getPluginVersionSummarySettings()
}
