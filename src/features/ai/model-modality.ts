/**
 * Modalidade do modelo escolhido numa feature ou agente (módulo PURO, tela e servidor): texto (`streamAi`) ou decisão
 * (`decide`, perguntas tipadas com probabilidade). Fica salva ao lado de `{ provider, model }` porque o mesmo id pode
 * existir nas duas (ex.: `gpt-6-luna` na OpenAI). OPE-268 (Sentinela) e OPE-269 (demais consumidores).
 */

import { z } from "zod"
import { isAiDecisionProviderId, type AiDecisionProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"

export const MODEL_MODALITIES = ["text", "decision"] as const
export type ModelModality = (typeof MODEL_MODALITIES)[number]

/** Campo `modality` das configurações: ausente vale texto (o JEV é sempre decisão). */
export const modelModalitySchema = z.enum(MODEL_MODALITIES).optional()

/** Campos do `ProviderModelCard` nas features com o modelo na raiz do formulário e a modalidade ao lado. */
export const MODALITY_MODEL_NAMES = { provider: "provider", model: "model", agent: "agent", variant: "variant", modality: "modality" }

export const MODALITY_MESSAGE = "Este provedor não tem modelo desta modalidade"

/** O JEV só tem modelos de decisão: sem marcação (configuração de antes da modalidade), vale decisão. */
export const modalityOf = (provider: string | null | undefined, modality: string | null | undefined): ModelModality => (provider === "jev" || modality === "decision" ? "decision" : "text")

/** Decisão só nos provedores que têm modelos de decisão. */
export const primaryModalityAllowed = (provider: string, modality: ModelModality): boolean => modality !== "decision" || isAiDecisionProviderId(provider)

/** O modelo escolhido é de decisão (responde por `decide`). */
export function isDecisionChoice<T extends { provider?: string | null; modality?: string | null }>(choice: T): choice is T & { provider: AiDecisionProviderId } {
    return !!choice.provider && modalityOf(choice.provider, choice.modality) === "decision" && isAiDecisionProviderId(choice.provider)
}

/** Recusa, no campo do modelo, a decisão num provedor que não a oferece. */
export function addModalityIssue(ctx: z.RefinementCtx, value: { provider?: string | null; modality?: string | null }, path: (string | number)[]): void {
    if (value.provider && !primaryModalityAllowed(value.provider, modalityOf(value.provider, value.modality))) ctx.addIssue({ code: "custom", path, message: MODALITY_MESSAGE })
}

/** Configuração salva antes da modalidade: marca a do provedor (JEV = decisão) para a tela achar o modelo na lista. */
export function withSavedModality(saved: unknown): unknown {
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return saved
    const value = saved as Record<string, unknown>
    if (typeof value.provider !== "string") return saved
    return { ...value, modality: modalityOf(value.provider, typeof value.modality === "string" ? value.modality : null) }
}

/** Antes de gravar: modalidade explícita; o modelo de decisão não usa variante, agente, temperatura nem máximo de tokens. */
export function normalizeModality<T extends { provider?: string | null; modality?: ModelModality }>(settings: T): T {
    const modality = modalityOf(settings.provider, settings.modality)
    const next: Record<string, unknown> = { ...settings, modality }
    if (modality === "decision") for (const key of ["variant", "agent", "temperature", "maxOutputTokens"]) if (key in next) next[key] = null
    return next as T
}
