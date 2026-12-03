import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { AiFeatureSetting } from "@/lib/db/models/Ai"
import { assertCatalog, availability, persistFeature } from "@/features/ai/server/settings"
import type { AiFeatureAvailability } from "@/features/ai/types"
import { SENTINEL_EXECUTION_LABELS, SENTINEL_EXECUTIONS, SENTINEL_FEATURE, type SentinelExecution } from "../constants"
import { executionPolicy, executionRunSettings, resolveCentralSentinel, runPolicy } from "../policy"
import { DEFAULT_SENTINEL_SETTINGS, legacySentinelFields, sentinelSettingsSchema, withSentinelDefaults, type SentinelPolicy, type SentinelRunPolicy, type SentinelRunSettings, type SentinelSettings } from "../schemas"
import type { SentinelSettingsDto } from "../types"

/** Documento da configuração como está no banco: existe? foi interpretado? e a revisão (`updatedAt`) lida. */
interface SentinelDocument {
    exists: boolean
    valid: boolean
    settings: SentinelSettings
    updatedAt: Date | null
    /**
     * Revisão (ms) que gravou o limiar de cada execução por "Usar como limiar" (F4, rodada 3): a reversão de uma
     * execução olha só a dela, e uma gravação da outra execução não a impede. O salvar do formulário não a grava (a
     * revisão some e a reversão não desfaz o que o dono salvou depois).
     */
    thresholdRevisions: Partial<Record<SentinelExecution, number>>
    /**
     * Trava persistida por execução (F9, rodada 4): limiar aplicado e ainda sem histórico/auditoria concluídos — a
     * revisão que o gravou e até quando vale (o processo pode cair no meio). Enquanto vale, outra aplicação na mesma
     * execução é recusada, então nenhuma usa como "valor anterior" um limiar ainda pendente de auditoria.
     */
    thresholdPending: Partial<Record<SentinelExecution, { revision: number; until: number; before?: number }>>
}

/**
 * Leitura única da configuração (carregamento e "Usar como limiar"; OPE-248, F7). O documento salvo vai DIRETO para
 * `withSentinelDefaults`, sem antes ganhar os blocos `triage`/`review` vazios dos valores iniciais: é isso que deixa a
 * configuração única antiga (redator, nota, fallbacks, tempo e limiar) valer para as duas execuções.
 */
async function readSentinelDocument(): Promise<SentinelDocument> {
    await dbConnect()
    const raw = (await AiFeatureSetting.findOne({ feature: SENTINEL_FEATURE }).lean()) as { settings?: unknown; updatedAt?: Date | null } | null
    if (!raw) return { exists: false, valid: true, settings: DEFAULT_SENTINEL_SETTINGS, updatedAt: null, thresholdRevisions: {}, thresholdPending: {} }
    const parsed = settingsSchema.safeParse(raw.settings ?? {})
    const saved = (raw.settings ?? {}) as { thresholdRevisions?: unknown; thresholdPending?: unknown }
    const objectOr = <T>(value: unknown): T => (value && typeof value === "object" ? (value as T) : ({} as T))
    return {
        exists: true,
        valid: parsed.success,
        settings: parsed.success ? parsed.data : DEFAULT_SENTINEL_SETTINGS,
        updatedAt: raw.updatedAt ? new Date(raw.updatedAt) : null,
        thresholdRevisions: objectOr(saved.thresholdRevisions),
        thresholdPending: objectOr(saved.thresholdPending),
    }
}

export async function loadSentinelSettings(): Promise<{ settings: SentinelSettings; isDefault: boolean; updatedAt: Date | null }> {
    const doc = await readSentinelDocument()
    return { settings: doc.settings, isDefault: !doc.exists || !doc.valid, updatedAt: doc.updatedAt }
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

/** Quanto vale a trava de um limiar pendente (o processo pode cair entre a gravação e a auditoria). */
export const THRESHOLD_PENDING_MS = 2 * 60_000

const pendingActive = (doc: SentinelDocument, execution: SentinelExecution, now = Date.now()) => {
    const pending = doc.thresholdPending[execution]
    return Boolean(pending && pending.until > now)
}

/**
 * Grava a configuração com o limiar da execução (e a trava dela) trocados, só se o documento ainda está na revisão
 * lida. `lock`: grava o limiar e trava a execução até a auditoria; `release`: solta a trava (com ou sem trocar o
 * limiar — a reversão grava o anterior; a conclusão mantém o aplicado e a revisão dele).
 */
async function compareAndSetThreshold(doc: SentinelDocument, execution: SentinelExecution, threshold: number, actorId: string, pending: { lock: number } | "release", keepRevision = false): Promise<Date | null> {
    const next: SentinelSettings = { ...doc.settings, defaults: { ...doc.settings.defaults, [execution]: { ...doc.settings.defaults[execution], threshold } } }
    const revision = new Date(Math.max(Date.now(), (doc.updatedAt?.getTime() ?? 0) + 1))
    const thresholdRevisions = keepRevision ? doc.thresholdRevisions : { ...doc.thresholdRevisions, [execution]: revision.getTime() }
    const { [execution]: _released, ...otherPending } = doc.thresholdPending
    void _released
    // A trava guarda o último limiar confirmado (`before`): a aplicação pendente nunca vira o "valor anterior" (F9).
    const thresholdPending = pending === "release" ? otherPending : { ...otherPending, [execution]: { revision: revision.getTime(), until: Date.now() + THRESHOLD_PENDING_MS, before: pending.lock } }
    const set = { $set: { settings: { ...next, ...legacySentinelFields(next), thresholdRevisions, thresholdPending }, updatedAt: revision, updatedBy: actorId } }
    try {
        const result = doc.exists ? await AiFeatureSetting.updateOne({ feature: SENTINEL_FEATURE, updatedAt: doc.updatedAt }, set) : await AiFeatureSetting.updateOne({ feature: SENTINEL_FEATURE }, set, { upsert: true })
        return result.matchedCount > 0 || result.upsertedCount > 0 ? revision : null
    } catch (error) {
        // Duas inserções do primeiro documento ao mesmo tempo: a perdedora relê e tenta de novo.
        if ((error as { code?: number }).code !== 11000) throw error
        return null
    }
}

/** Um documento salvo que não pôde ser interpretado nunca é regravado (perderia os modelos e os fallbacks). */
function assertReadable(doc: SentinelDocument): void {
    if (doc.exists && !doc.valid) throw new DomainError(409, "A configuração salva do Agente Sentinela não pôde ser lida; revise-a em Integrações › IA › Agente Sentinela e salve antes de aplicar o limiar", "SENTINEL_SETTINGS_UNREADABLE")
}

/**
 * Grava só o limiar de uma execução no padrão global (OPE-248, F4: "Usar como limiar" da calibração), sem perder
 * uma gravação concorrente: compara-e-grava pelo `updatedAt` lido (avançado sempre), repetindo no conflito. O resto do
 * documento (inclusive a configuração antiga, F7) segue como foi lido. Devolve o limiar anterior e a revisão gravada
 * (para a reversão condicionada). Não audita.
 */
export async function writeExecutionThreshold(execution: SentinelExecution, threshold: number, actorId: string): Promise<{ before: number; revision: Date }> {
    for (let attempt = 0; attempt < THRESHOLD_WRITE_ATTEMPTS; attempt++) {
        const doc = await readSentinelDocument()
        assertReadable(doc)
        // F9: o "valor anterior" nunca é um limiar ainda sem auditoria — outra aplicação na mesma execução espera.
        if (pendingActive(doc, execution)) throw new DomainError(409, "Outro limiar desta execução ainda está sendo aplicado; tente de novo em instantes", "SENTINEL_THRESHOLD_PENDING")
        // Trava vencida (a aplicação anterior não concluiu): o anterior é o último confirmado que ela guardou, não o
        // limiar dela, que nunca foi auditado (F9, rodada 5).
        const before = doc.thresholdPending[execution]?.before ?? doc.settings.defaults[execution].threshold
        const revision = await compareAndSetThreshold(doc, execution, threshold, actorId, { lock: before })
        if (revision) return { before, revision }
    }
    throw new DomainError(409, "A configuração do Agente Sentinela mudou ao mesmo tempo; tente aplicar o limiar de novo", "SENTINEL_SETTINGS_CONFLICT")
}

/**
 * Desfaz uma gravação de `writeExecutionThreshold` (falha parcial): só se o limiar DESTA execução ainda é o que ela
 * gravou (a revisão da execução, F4 rodada 3) — uma gravação posterior da mesma execução, ou um salvar do formulário,
 * vence; uma gravação da outra execução não impede e é preservada (compara-e-grava com repetição). Devolve se desfez.
 */
export async function revertExecutionThreshold(execution: SentinelExecution, before: number, revision: Date, actorId: string): Promise<boolean> {
    for (let attempt = 0; attempt < THRESHOLD_WRITE_ATTEMPTS; attempt++) {
        const doc = await readSentinelDocument()
        if (!doc.exists || !doc.valid || doc.thresholdRevisions[execution] !== revision.getTime()) return false
        // Volta ao anterior e solta a trava desta execução.
        if (await compareAndSetThreshold(doc, execution, before, actorId, "release")) return true
    }
    throw new DomainError(409, "A configuração do Agente Sentinela mudou ao mesmo tempo; o limiar aplicado não pôde ser desfeito", "SENTINEL_SETTINGS_CONFLICT")
}

/**
 * Conclui a aplicação (histórico e auditoria gravados): solta a trava da execução, mantendo o limiar e a revisão
 * aplicados. Só se a trava ainda é desta operação. Devolve se soltou (sem soltar, a trava vence sozinha no prazo).
 */
export async function releaseExecutionThreshold(execution: SentinelExecution, revision: Date, actorId: string): Promise<boolean> {
    for (let attempt = 0; attempt < THRESHOLD_WRITE_ATTEMPTS; attempt++) {
        const doc = await readSentinelDocument()
        if (!doc.exists || !doc.valid || doc.thresholdPending[execution]?.revision !== revision.getTime()) return false
        if (await compareAndSetThreshold(doc, execution, doc.settings.defaults[execution].threshold, actorId, "release", true)) return true
    }
    return false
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
