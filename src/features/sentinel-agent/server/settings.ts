import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { AiFeatureSetting } from "@/lib/db/models/Ai"
import { assertCatalog, availability, loadFeature, persistFeature } from "@/features/ai/server/settings"
import type { AiFeatureAvailability } from "@/features/ai/types"
import { SENTINEL_EXECUTION_LABELS, SENTINEL_EXECUTIONS, SENTINEL_FEATURE, type SentinelExecution } from "../constants"
import { executionPolicy, executionRunSettings, resolveCentralSentinel, runPolicy } from "../policy"
import { DEFAULT_SENTINEL_SETTINGS, legacySentinelFields, sentinelSettingsSchema, withSentinelDefaults, type SentinelPolicy, type SentinelRunPolicy, type SentinelRunSettings, type SentinelSettings } from "../schemas"
import type { SentinelSettingsDto } from "../types"

export async function loadSentinelSettings(): Promise<{ settings: SentinelSettings; isDefault: boolean; updatedAt: Date | null }> {
    return loadFeature<SentinelSettings>(SENTINEL_FEATURE, settingsSchema, DEFAULT_SENTINEL_SETTINGS)
}

/** Pode rodar a execução? Agente ativo e os dois modelos dela (redator e quem dá a nota) conectados (OPE-248). */
export async function sentinelExecutionAvailability(settings: SentinelSettings, execution: SentinelExecution): Promise<AiFeatureAvailability> {
    const own = settings[execution]
    const label = SENTINEL_EXECUTION_LABELS[execution].toLowerCase()
    const writer = await availability({ enabled: settings.enabled, provider: own.writer.provider, model: own.writer.model }, `"Agente Sentinela" (redator da ${label})`)
    if (!writer.available) return writer
    return availability({ enabled: settings.enabled, provider: own.scorer.provider, model: own.scorer.model }, `"Agente Sentinela" (nota da ${label})`)
}

/** Disponibilidade do agente: ativo e ao menos uma execução ligada no padrão global com os modelos conectados. */
export async function sentinelAvailability(settings: SentinelSettings): Promise<AiFeatureAvailability> {
    const executions = await sentinelExecutionsAvailability(settings)
    const enabled = SENTINEL_EXECUTIONS.filter((execution) => settings.defaults[execution].enabled)
    const ready = enabled.find((execution) => executions[execution].available)
    if (ready) return executions[ready]
    return executions[enabled[0] ?? "triage"]
}

async function sentinelExecutionsAvailability(settings: SentinelSettings): Promise<Record<SentinelExecution, AiFeatureAvailability>> {
    const [triage, review] = await Promise.all(SENTINEL_EXECUTIONS.map((execution) => sentinelExecutionAvailability(settings, execution)))
    return { triage: triage!, review: review! }
}

/** Os modelos da execução estão configurados e conectados, mesmo com o agente desligado (a calibração roda antes de ligar). */
export async function sentinelModelsAvailability(settings: SentinelSettings, execution: SentinelExecution): Promise<AiFeatureAvailability> {
    return sentinelExecutionAvailability({ ...settings, enabled: true }, execution)
}

export async function getSentinelSettings(): Promise<SentinelSettingsDto> {
    const { settings, isDefault, updatedAt } = await loadSentinelSettings()
    return { settings, isDefault, availability: await sentinelAvailability(settings), executions: await sentinelExecutionsAvailability(settings), updatedAt: updatedAt ? updatedAt.toISOString() : null }
}

export function normalizeSentinelSettings(input: SentinelSettings): SentinelSettings {
    const model = <T extends { provider: unknown; model: string | null; variant: string | null }>(value: T): T => (value.provider ? { ...value, variant: value.variant || null } : { ...value, provider: null, model: null, variant: null })
    const unique = (list: readonly string[]) => [...new Set(list.map((value) => value.trim()).filter(Boolean))]
    return {
        ...input,
        triage: { ...input.triage, writer: model(input.triage.writer), scorer: model(input.triage.scorer) },
        review: { ...input.review, writer: model(input.review.writer), scorer: model(input.review.scorer) },
        defaults: { ...input.defaults, alwaysOwner: { topics: unique(input.defaults.alwaysOwner.topics), paths: unique(input.defaults.alwaysOwner.paths) } },
    }
}

/**
 * Salva conferindo no catálogo os modelos do redator e de quem dá a nota das duas execuções (auditoria `FeatureIA`
 * pela biblioteca). Grava junto os campos da configuração única antiga, espelhando a triagem (`legacySentinelFields`).
 */
export async function saveSentinelSettings(input: SentinelSettings, actorId: string): Promise<SentinelSettingsDto> {
    const next = normalizeSentinelSettings(input)
    for (const execution of SENTINEL_EXECUTIONS) {
        for (const part of [next[execution].writer, next[execution].scorer]) {
            if (part.provider) await assertCatalog({ enabled: next.enabled, provider: part.provider, model: part.model, agent: null, variant: part.variant, temperature: null, maxOutputTokens: null })
        }
    }
    const before = await loadSentinelSettings()
    await persistFeature<SentinelSettings>(SENTINEL_FEATURE, { ...next, ...legacySentinelFields(next) }, actorId, before)
    return getSentinelSettings()
}

const settingsSchema = z.preprocess(withSentinelDefaults, sentinelSettingsSchema)
const THRESHOLD_WRITE_ATTEMPTS = 5

/**
 * Grava só o limiar de uma execução no padrão global (OPE-248, F4: "Usar como limiar" da calibração), sem perder
 * uma gravação concorrente da outra execução: compara-e-grava pelo `updatedAt` lido (avançado sempre), repetindo
 * no conflito. Devolve o limiar anterior e a revisão gravada (para a reversão condicionada). Não audita.
 */
export async function writeExecutionThreshold(execution: SentinelExecution, threshold: number, actorId: string, expected?: number): Promise<{ before: number; revision: Date }> {
    for (let attempt = 0; attempt < THRESHOLD_WRITE_ATTEMPTS; attempt++) {
        const raw = (await AiFeatureSetting.findOne({ feature: SENTINEL_FEATURE }).lean()) as { settings?: unknown; updatedAt?: Date | null } | null
        const parsed = settingsSchema.safeParse({ ...DEFAULT_SENTINEL_SETTINGS, ...((raw?.settings as object | undefined) ?? {}) })
        const settings = parsed.success ? parsed.data : DEFAULT_SENTINEL_SETTINGS
        const before = settings.defaults[execution].threshold
        // Reversão condicionada: só desfaz se o limiar ainda é o que esta operação gravou.
        if (expected !== undefined && before !== expected) return { before, revision: raw?.updatedAt ?? new Date() }
        const next: SentinelSettings = { ...settings, defaults: { ...settings.defaults, [execution]: { ...settings.defaults[execution], threshold } } }
        const previous = raw?.updatedAt ? new Date(raw.updatedAt) : null
        const revision = new Date(Math.max(Date.now(), (previous?.getTime() ?? 0) + 1))
        const set = { $set: { settings: { ...next, ...legacySentinelFields(next) }, updatedAt: revision, updatedBy: actorId } }
        try {
            const result = raw ? await AiFeatureSetting.updateOne({ feature: SENTINEL_FEATURE, updatedAt: previous }, set) : await AiFeatureSetting.updateOne({ feature: SENTINEL_FEATURE }, set, { upsert: true })
            if (result.matchedCount > 0 || result.upsertedCount > 0) return { before, revision }
        } catch (error) {
            // Duas inserções do primeiro documento ao mesmo tempo: a perdedora relê e tenta de novo.
            if ((error as { code?: number }).code !== 11000) throw error
        }
    }
    throw new DomainError(409, "A configuração do Agente Sentinela mudou ao mesmo tempo; tente aplicar o limiar de novo", "SENTINEL_SETTINGS_CONFLICT")
}

/** Execução pronta na central: os modelos e a política (com o limiar da execução). */
export interface SentinelExecutionReady {
    status: "ready"
    run: SentinelRunSettings
    policy: SentinelRunPolicy
    settings: SentinelSettings
    central: SentinelPolicy
}

/**
 * Situação de uma execução do Sentinela na central (OPE-248): `ready`, `off` (agente desligado, execução desligada
 * ou erro ao ler) ou `unavailable` (ligada, mas sem os modelos conectados — a mesa segue sem ela, com aviso). Nunca lança.
 */
export type SentinelExecutionStatus = SentinelExecutionReady | { status: "off" } | { status: "unavailable"; reason: string }

export async function sentinelExecutionFor(centralId: string, execution: SentinelExecution): Promise<SentinelExecutionStatus> {
    try {
        const { settings } = await loadSentinelSettings()
        if (!settings.enabled) return { status: "off" }
        const { loadCentral } = await import("@/features/agentic/server/centrals")
        const { config } = await loadCentral(centralId)
        const central = resolveCentralSentinel(settings, config.sentinel)
        if (!executionPolicy(central, execution).enabled) return { status: "off" }
        const ready = await sentinelExecutionAvailability(settings, execution)
        if (!ready.available) return { status: "unavailable", reason: ready.reason ?? "os modelos não estão configurados" }
        return { status: "ready", run: executionRunSettings(settings, execution), policy: runPolicy(central, execution), settings, central }
    } catch {
        return { status: "off" }
    }
}

/** A mesa desta central passa pela execução (ou, sem `execution`, por alguma das duas)? */
export async function sentinelApplies(centralId: string, execution?: SentinelExecution): Promise<boolean> {
    if (execution) return (await sentinelExecutionFor(centralId, execution)).status === "ready"
    const [triage, review] = await Promise.all(SENTINEL_EXECUTIONS.map((entry) => sentinelExecutionFor(centralId, entry)))
    return triage!.status === "ready" || review!.status === "ready"
}

/** Quais execuções se aplicam à central (resumo da mesa). */
export async function sentinelExecutionsFor(centralId: string): Promise<Record<SentinelExecution, boolean>> {
    const [triage, review] = await Promise.all(SENTINEL_EXECUTIONS.map((entry) => sentinelExecutionFor(centralId, entry)))
    return { triage: triage!.status === "ready", review: review!.status === "ready" }
}
