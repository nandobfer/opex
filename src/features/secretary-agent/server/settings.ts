import { z } from "zod"
import { normalizeModality } from "@/features/ai/model-modality"
import { availability, loadFeature, persistFeature } from "@/features/ai/server/settings"
import { SECRETARY_FEATURE } from "../constants"
import { DEFAULT_SECRETARY_SETTINGS, secretarySettingsSchema, withSecretaryDefaults, type SecretarySettings } from "../schemas"

export function loadSecretarySettings() {
    return loadFeature(SECRETARY_FEATURE, z.preprocess(withSecretaryDefaults, secretarySettingsSchema), DEFAULT_SECRETARY_SETTINGS)
}

export async function getSecretarySettings() {
    const state = await loadSecretarySettings()
    return { settings: state.settings, updatedAt: state.updatedAt?.toISOString() ?? null }
}

export async function secretaryAvailability() {
    const { settings } = await loadSecretarySettings()
    return availability({ enabled: settings.enabled, provider: settings.main.provider, model: settings.main.model }, "Agente Secretário")
}

export async function saveSecretarySettings(settings: SecretarySettings, actor: string) {
    // Quem decide o assunto grava a modalidade explícita (o modelo de decisão não usa variante nem agente).
    const next: SecretarySettings = { ...settings, decision: { model: normalizeModality(settings.decision.model) } }
    await persistFeature(SECRETARY_FEATURE, next, actor, await loadSecretarySettings())
    return getSecretarySettings()
}
