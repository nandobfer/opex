import { z } from "zod"
import { assertCatalog, availability, loadFeature, persistFeature } from "@/features/ai/server/settings"
import type { AiFeatureAvailability } from "@/features/ai/types"
import { SENTINEL_FEATURE } from "../constants"
import { resolveCentralSentinel } from "../policy"
import { DEFAULT_SENTINEL_SETTINGS, sentinelSettingsSchema, withSentinelDefaults, type SentinelPolicy, type SentinelSettings } from "../schemas"
import type { SentinelSettingsDto } from "../types"

export async function loadSentinelSettings(): Promise<{ settings: SentinelSettings; isDefault: boolean; updatedAt: Date | null }> {
    return loadFeature<SentinelSettings>(SENTINEL_FEATURE, z.preprocess(withSentinelDefaults, sentinelSettingsSchema), DEFAULT_SENTINEL_SETTINGS)
}

/** Pode rodar? Ativo e os dois modelos (redator e quem dá a nota) conectados. */
export async function sentinelAvailability(settings: SentinelSettings): Promise<AiFeatureAvailability> {
    const writer = await availability({ enabled: settings.enabled, provider: settings.writer.provider, model: settings.writer.model }, '"Agente Sentinela" (redator)')
    if (!writer.available) return writer
    return availability({ enabled: settings.enabled, provider: settings.scorer.provider, model: settings.scorer.model }, '"Agente Sentinela" (nota)')
}

/** Os modelos estão configurados e conectados, mesmo com o agente desligado (a calibração roda antes de ligar). */
export async function sentinelModelsAvailability(settings: SentinelSettings): Promise<AiFeatureAvailability> {
    return sentinelAvailability({ ...settings, enabled: true })
}

export async function getSentinelSettings(): Promise<SentinelSettingsDto> {
    const { settings, isDefault, updatedAt } = await loadSentinelSettings()
    return { settings, isDefault, availability: await sentinelAvailability(settings), updatedAt: updatedAt ? updatedAt.toISOString() : null }
}

export function normalizeSentinelSettings(input: SentinelSettings): SentinelSettings {
    const model = <T extends { provider: unknown; model: string | null; variant: string | null }>(value: T): T => (value.provider ? { ...value, variant: value.variant || null } : { ...value, provider: null, model: null, variant: null })
    const unique = (list: readonly string[]) => [...new Set(list.map((value) => value.trim()).filter(Boolean))]
    return {
        ...input,
        writer: model(input.writer),
        scorer: model(input.scorer),
        defaults: { ...input.defaults, alwaysOwner: { topics: unique(input.defaults.alwaysOwner.topics), paths: unique(input.defaults.alwaysOwner.paths) } },
    }
}

/** Salva conferindo no catálogo os modelos do redator e de quem dá a nota (auditoria `FeatureIA` pela biblioteca). */
export async function saveSentinelSettings(input: SentinelSettings, actorId: string): Promise<SentinelSettingsDto> {
    const next = normalizeSentinelSettings(input)
    for (const part of [next.writer, next.scorer]) {
        if (part.provider) await assertCatalog({ enabled: next.enabled, provider: part.provider, model: part.model, agent: null, variant: part.variant, temperature: null, maxOutputTokens: null })
    }
    const before = await loadSentinelSettings()
    await persistFeature(SENTINEL_FEATURE, next, actorId, before)
    return getSentinelSettings()
}

/**
 * Política efetiva do Sentinela na central, ou `null` quando ele não age nela (agente desligado, política da
 * central desligada ou modelos indisponíveis). Nunca lança: na dúvida, a mesa segue sem o Sentinela.
 */
export async function sentinelPolicyFor(centralId: string): Promise<{ settings: SentinelSettings; policy: SentinelPolicy } | null> {
    try {
        const { settings } = await loadSentinelSettings()
        if (!settings.enabled) return null
        const { loadCentral } = await import("@/features/agentic/server/centrals")
        const { config } = await loadCentral(centralId)
        const policy = resolveCentralSentinel(settings, config.sentinel)
        if (!policy.enabled) return null
        const ready = await sentinelAvailability(settings)
        return ready.available ? { settings, policy } : null
    } catch {
        return null
    }
}

/** A mesa desta central passa pelo Sentinela (triagem do plano e conferência de desvios)? */
export async function sentinelApplies(centralId: string): Promise<boolean> {
    return (await sentinelPolicyFor(centralId)) !== null
}
