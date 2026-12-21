import { createHash } from "node:crypto"
import { Types } from "mongoose"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, dbConnect, recordAudit, recordAuditStrict } from "@/lib/db"
import { AiFeatureSetting } from "@/lib/db/models/Ai"
import { publishAppEvent } from "@/lib/pusher/channels"
import { AI_AUDIT_ENTITY, AI_FEATURE_UPDATED_EVENT } from "@/features/ai/constants"
import { assertCatalog, availability } from "@/features/ai/server/settings"
import type { AiFeatureAvailability } from "@/features/ai/types"
import { SENTINEL_AUDIT_ENTITY, SENTINEL_EXECUTION_LABELS, SENTINEL_EXECUTIONS, SENTINEL_FEATURE, type SentinelExecution } from "../constants"
import { executionPolicy, executionRunSettings, resolveCentralSentinel, runPolicy } from "../policy"
import { assertScorerDecisionCatalog } from "./decision-catalog"
import { DEFAULT_SENTINEL_SETTINGS, legacySentinelFields, modalityOf, sentinelSettingsSchema, withSentinelDefaults, type SentinelPolicy, type SentinelRunPolicy, type SentinelRunSettings, type SentinelSettings } from "../schemas"
import type { SentinelSettingsDto } from "../types"

/** Documento da configuração como está no banco: existe? foi interpretado? e a revisão (`updatedAt`) lida. */
interface SentinelDocument {
    exists: boolean
    valid: boolean
    settings: SentinelSettings
    updatedAt: Date | null
    /** Histórico do "Usar como limiar": limiar aplicado por calibração e execução, gravado junto com o limiar (F10). */
    calibrationApplied: CalibrationApplied
    /** Auditorias do "Usar como limiar" gravadas junto com o limiar e ainda não enviadas ao `AuditLog` (F11). */
    auditOutbox: SentinelAuditEntry[]
    /** Revisão da configuração (ms), avançada só quando ela muda; `null` num documento anterior (F17). */
    settingsRevision: number | null
}

/** Por calibração: o limiar aplicado em cada execução e quando a calibração foi criada (ms; ordena a retenção, F15). */
export type CalibrationApplied = Record<string, Partial<Record<SentinelExecution, number>> & { createdAt?: number }>

/** Retenção do histórico: a calibração aplicada e o corte (criação da mais antiga que a lista mostra). */
export interface AppliedRetention {
    createdAt: number
    cutoff: number | null
}

export interface SentinelAuditEntry {
    id: string
    calibrationId: string
    execution: SentinelExecution
    before: number
    threshold: number
    actorId: string
    /** Instante em que a mudança valeu (a revisão da gravação, ms; estritamente crescente) — o `timestamp` da auditoria. */
    at: number
    /** Reservada por um envio até este instante (ms). */
    claimedUntil?: number | null
}

/**
 * Leitura única da configuração (carregamento e "Usar como limiar"; OPE-248, F7). O documento salvo vai DIRETO para
 * `withSentinelDefaults`, sem antes ganhar os blocos `triage`/`review` vazios dos valores iniciais: é isso que deixa a
 * configuração única antiga (redator, nota, fallbacks, tempo e limiar) valer para as duas execuções.
 */
async function readSentinelDocument(): Promise<SentinelDocument> {
    await dbConnect()
    const raw = (await AiFeatureSetting.findOne({ feature: SENTINEL_FEATURE }).lean()) as { settings?: unknown; updatedAt?: Date | null } | null
    if (!raw) return { exists: false, valid: true, settings: DEFAULT_SENTINEL_SETTINGS, updatedAt: null, calibrationApplied: {}, auditOutbox: [], settingsRevision: null }
    const parsed = settingsSchema.safeParse(raw.settings ?? {})
    const saved = (raw.settings ?? {}) as { calibrationApplied?: unknown; auditOutbox?: unknown; settingsRevision?: unknown }
    return {
        exists: true,
        valid: parsed.success,
        settings: parsed.success ? parsed.data : DEFAULT_SENTINEL_SETTINGS,
        updatedAt: raw.updatedAt ? new Date(raw.updatedAt) : null,
        calibrationApplied: saved.calibrationApplied && typeof saved.calibrationApplied === "object" && !Array.isArray(saved.calibrationApplied) ? (saved.calibrationApplied as CalibrationApplied) : {},
        auditOutbox: Array.isArray(saved.auditOutbox) ? (saved.auditOutbox as SentinelAuditEntry[]) : [],
        settingsRevision: typeof saved.settingsRevision === "number" ? saved.settingsRevision : null,
    }
}

export async function loadSentinelSettings(): Promise<{ settings: SentinelSettings; isDefault: boolean; updatedAt: Date | null; revision: number | null }> {
    const doc = await readSentinelDocument()
    return { settings: doc.settings, isDefault: !doc.exists || !doc.valid, updatedAt: doc.updatedAt, revision: doc.settingsRevision }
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
    const { settings, isDefault, updatedAt, revision } = await loadSentinelSettings()
    return { settings, isDefault, availability: await sentinelAvailability(settings), executions: await sentinelExecutionsAvailability(settings), updatedAt: updatedAt ? updatedAt.toISOString() : null, revision }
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

const settingsSchema = z.preprocess(withSentinelDefaults, sentinelSettingsSchema)
const WRITE_ATTEMPTS = 5

/**
 * Grava o documento só se ele ainda está na revisão lida (`updatedAt`, avançado sempre). O histórico das calibrações e
 * as auditorias a gravar seguem junto em TODA gravação (inclusive o salvar do formulário), para nenhuma se perder.
 */
/** `_id` determinístico do documento da configuração do Sentinela (o mesmo em toda instância; F16). */
export const SENTINEL_SETTINGS_ID = new Types.ObjectId(createHash("sha1").update(`ai_feature_settings:${SENTINEL_FEATURE}`).digest("hex").slice(0, 24))

/** Revisão da próxima gravação: agora, sempre depois da lida (estritamente crescente entre gravações). */
const nextRevision = (doc: SentinelDocument) => new Date(Math.max(Date.now(), (doc.updatedAt?.getTime() ?? 0) + 1))

async function compareAndSet(doc: SentinelDocument, next: SentinelSettings, extras: Pick<SentinelDocument, "calibrationApplied" | "auditOutbox">, actorId: string, revision = nextRevision(doc), settingsChanged = false): Promise<boolean> {
    // A revisão da configuração (F17) só avança quando a configuração muda (salvar ou aplicar um limiar), não quando
    // só a fila de auditoria anda: o formulário carregado antes de uma entrega da fila continua podendo salvar.
    const settingsRevision = settingsChanged ? revision.getTime() : doc.settingsRevision
    const settings = { ...next, ...legacySentinelFields(next), calibrationApplied: extras.calibrationApplied, auditOutbox: extras.auditOutbox, settingsRevision }
    try {
        if (!doc.exists) {
            // Primeira gravação (F16): só insere, com um `_id` fixo da configuração do Sentinela — a unicidade do `_id` o
            // Mongo sempre garante, mesmo antes de o índice único de `feature` existir. A segunda inserção recebe 11000 e a
            // perdedora relê e refaz sobre o documento inserido.
            await AiFeatureSetting.create({ _id: SENTINEL_SETTINGS_ID, feature: SENTINEL_FEATURE, settings, updatedAt: revision, updatedBy: actorId })
            return true
        }
        const result = await AiFeatureSetting.updateOne({ feature: SENTINEL_FEATURE, updatedAt: doc.updatedAt }, { $set: { settings, updatedAt: revision, updatedBy: actorId } })
        return result.matchedCount > 0
    } catch (error) {
        // Duas inserções do primeiro documento ao mesmo tempo: a perdedora relê e tenta de novo.
        if ((error as { code?: number }).code !== 11000) throw error
        return false
    }
}

/** Um documento salvo que não pôde ser interpretado nunca é regravado (perderia os modelos e os fallbacks). */
function assertReadable(doc: SentinelDocument, action: string): void {
    if (doc.exists && !doc.valid) throw new DomainError(409, `A configuração salva do Agente Sentinela não pôde ser lida; revise-a em Integrações › IA › Agente Sentinela antes de ${action}`, "SENTINEL_SETTINGS_UNREADABLE")
}

const conflict = () => new DomainError(409, "A configuração do Agente Sentinela mudou ao mesmo tempo; tente de novo", "SENTINEL_SETTINGS_CONFLICT")

/**
 * Salva conferindo no catálogo os modelos do redator e de quem dá a nota das duas execuções, com a auditoria `FeatureIA`
 * e o evento `ai-feature-updated` (os mesmos da biblioteca). Grava junto os campos da configuração única antiga,
 * espelhando a triagem (`legacySentinelFields`), e preserva o histórico e as auditorias pendentes do "Usar como limiar".
 */
export async function saveSentinelSettings(input: SentinelSettings, actorId: string, loadedRevision: number | null): Promise<SentinelSettingsDto> {
    const next = normalizeSentinelSettings(input)
    for (const execution of SENTINEL_EXECUTIONS) {
        const { writer, scorer } = next[execution]
        if (writer.provider) await assertCatalog({ enabled: next.enabled, provider: writer.provider, model: writer.model, agent: null, variant: writer.variant, temperature: null, maxOutputTokens: null })
        // Nota (OPE-268): o modelo de texto pela conferência comum; os de decisão (principal e fallbacks) no catálogo de decisão.
        if (scorer.provider && modalityOf(scorer.provider, scorer.modality) === "text") {
            await assertCatalog({ enabled: next.enabled, provider: scorer.provider, model: scorer.model, agent: null, variant: scorer.variant, temperature: null, maxOutputTokens: null })
        }
        await assertScorerDecisionCatalog(next.enabled, scorer)
    }
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
        const doc = await readSentinelDocument()
        // F17: o formulário envia a configuração inteira; se ela mudou desde que ele carregou (outra aba ou "Usar como
        // limiar"), salvar desfaria essa mudança — recusa, e o dono recarrega antes.
        if (doc.settingsRevision !== loadedRevision) throw new DomainError(409, "A configuração do Agente Sentinela mudou desde que você abriu a tela (em outra aba ou pela calibração); recarregue e refaça a alteração", "SENTINEL_SETTINGS_STALE")
        if (!(await compareAndSet(doc, next, doc, actorId, nextRevision(doc), true))) continue
        const created = !doc.exists || !doc.valid
        await recordAudit({ userId: actorId, entidade: AI_AUDIT_ENTITY, entidadeId: SENTINEL_FEATURE, acao: created ? AcaoAuditoria.CRIAR : AcaoAuditoria.ATUALIZAR, antes: created ? undefined : doc.settings, depois: next })
        await publishAppEvent(AI_FEATURE_UPDATED_EVENT, { feature: SENTINEL_FEATURE }).catch(() => undefined)
        await flushSentinelAuditOutbox().catch(() => undefined)
        return getSentinelSettings()
    }
    throw conflict()
}

/** Limiares aplicados por calibração (o histórico do "Usar como limiar", gravado junto com o limiar). */
export async function loadCalibrationApplied(): Promise<CalibrationApplied> {
    return (await readSentinelDocument()).calibrationApplied
}

/**
 * "Usar como limiar" (OPE-248; F4, F9, F10, F11 da revisão): UMA gravação compara-e-grava leva juntos o limiar da
 * execução, o histórico da calibração e o registro de auditoria a gravar (`auditOutbox`). Não há estado intermediário:
 * ou tudo vale, ou nada foi gravado. O "antes" é o limiar lido nessa mesma revisão. A auditoria sai da fila logo em
 * seguida (`flushSentinelAuditOutbox`) e, se falhar, continua gravada na fila e é reenviada na próxima leitura ou gravação.
 */
export async function applyExecutionThreshold(calibrationId: string, execution: SentinelExecution, threshold: number, actorId: string, retention?: AppliedRetention): Promise<SentinelAuditEntry> {
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
        const doc = await readSentinelDocument()
        assertReadable(doc, "aplicar o limiar")
        const before = doc.settings.defaults[execution].threshold
        const next: SentinelSettings = { ...doc.settings, defaults: { ...doc.settings.defaults, [execution]: { ...doc.settings.defaults[execution], threshold } } }
        // F13/F15: o histórico só descarta calibrações CRIADAS antes da mais antiga que a lista mostrava — pela data de
        // criação gravada em cada entrada, nunca pela ordem das aplicações nem pela ausência numa lista lida antes: uma
        // calibração criada depois dessa leitura é mais nova que o corte e nunca sai. Entradas sem a data ficam.
        const cutoff = retention?.cutoff ?? null
        const kept = Object.entries(doc.calibrationApplied).filter(([id, entry]) => id === calibrationId || cutoff === null || entry.createdAt === undefined || entry.createdAt >= cutoff)
        const calibrationApplied: CalibrationApplied = {
            ...Object.fromEntries(kept),
            [calibrationId]: { ...doc.calibrationApplied[calibrationId], [execution]: threshold, ...(retention ? { createdAt: retention.createdAt } : {}) },
        }
        // F12/F14: id do registro de auditoria (entrega idempotente) e o instante de efetivação = a revisão desta
        // gravação (estritamente crescente), que a auditoria usa como `timestamp`.
        const revision = nextRevision(doc)
        const entry: SentinelAuditEntry = { id: new Types.ObjectId().toHexString(), calibrationId, execution, before, threshold, actorId, at: revision.getTime() }
        if (await compareAndSet(doc, next, { calibrationApplied, auditOutbox: [...doc.auditOutbox, entry] }, actorId, revision, true)) return entry
    }
    throw conflict()
}

/** Quanto vale a reserva de uma auditoria da fila por um envio (outro envio só a pega depois, se este caiu). */
const AUDIT_CLAIM_MS = 60_000

/** Troca a fila por compara-e-grava, relendo no conflito. `false` quando `change` não tem o que fazer. */
async function updateOutbox(change: (outbox: SentinelAuditEntry[]) => SentinelAuditEntry[] | null): Promise<boolean> {
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
        const doc = await readSentinelDocument()
        if (doc.exists && !doc.valid) return false
        const outbox = change(doc.auditOutbox)
        if (!outbox) return false
        if (await compareAndSet(doc, doc.settings, { calibrationApplied: doc.calibrationApplied, auditOutbox: outbox }, doc.auditOutbox[0]?.actorId ?? "local")) return true
    }
    throw conflict()
}

/**
 * Grava as auditorias pendentes do "Usar como limiar" e as tira da fila. Cada uma é reservada antes (compara-e-grava),
 * então envios simultâneos não a gravam duas vezes; se o envio cair depois de gravar e antes de tirar da fila, a reserva
 * vence e ela é gravada de novo (pelo menos uma vez — nunca se perde). Documento ilegível nunca é regravado: a fila
 * espera o dono salvar a configuração. Devolve quantas ficaram na fila.
 */
export async function flushSentinelAuditOutbox(): Promise<number> {
    const pending = (await readSentinelDocument()).auditOutbox
    for (const { id } of pending) {
        const now = Date.now()
        let claimed: SentinelAuditEntry | null = null
        const reserved = await updateOutbox((outbox) => {
            const entry = outbox.find((item) => item.id === id)
            if (!entry || (entry.claimedUntil ?? 0) > now) return null
            claimed = { ...entry, claimedUntil: now + AUDIT_CLAIM_MS }
            return outbox.map((item) => (item.id === id ? claimed! : item))
        })
        if (!reserved || !claimed) continue
        const entry: SentinelAuditEntry = claimed
        const label = SENTINEL_EXECUTION_LABELS[entry.execution]
        try {
            await recordAuditStrict({
                // Idempotente (F12): o id do evento é o do registro; uma segunda entrega do mesmo evento cai na chave duplicada.
                id: Types.ObjectId.isValid(entry.id) ? entry.id : undefined,
                // F14: o instante em que a mudança valeu, não o da entrega.
                timestamp: new Date(entry.at),
                userId: entry.actorId,
                entidade: SENTINEL_AUDIT_ENTITY,
                entidadeId: entry.calibrationId,
                acao: AcaoAuditoria.ATUALIZAR,
                antes: { execucao: label, limiar: entry.before },
                depois: { execucao: label, limiar: entry.threshold, origem: "calibração" },
            }).catch((error: unknown) => {
                // Já entregue por outro envio (reserva vencida com este em andamento): conta como entregue.
                if ((error as { code?: number }).code !== 11000) throw error
            })
        } catch (error) {
            // Falhou: solta a reserva para o próximo envio tentar de novo.
            await updateOutbox((outbox) => outbox.map((item) => (item.id === id ? { ...item, claimedUntil: null } : item))).catch(() => false)
            throw error
        }
        await updateOutbox((outbox) => (outbox.some((item) => item.id === id) ? outbox.filter((item) => item.id !== id) : null))
    }
    return (await readSentinelDocument()).auditOutbox.length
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
