import { DomainError } from "@/lib/api/route"
import { runAfterResponse } from "@/lib/after-response"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { AgenticWorkbench, type IAgenticWorkbench } from "@/lib/db/models/Agentic"
import { AgentMetricEvent } from "@/lib/db/models/AgentMetrics"
import { getLocalUser } from "@/lib/local-user"
import { publishAppEvent } from "@/lib/pusher/channels"
import { CALIBRATION_THRESHOLDS, SENTINEL_AUDIT_ENTITY, SENTINEL_CALIBRATION_CONSUMPTION_ORIGIN, SENTINEL_CALIBRATION_JEV_FEATURE, SENTINEL_CALIBRATION_UPDATED_EVENT } from "../constants"
import { buildCalibrationReport, hunkHasFinding, type HunkSample, type PlanSample } from "../calibration"
import { parseUnifiedDiff } from "../diff"
import type { CalibrationStartInput } from "../schemas"
import type { CalibrationDto, CalibrationEstimateDto } from "../types"
import { evaluateHunks } from "./deviations"
import { log, type SentinelUsage } from "./generate"
import { SentinelCalibration, sentinelDb, type ISentinelCalibration } from "./models"
import { loadSentinelSettings, saveSentinelSettings, sentinelModelsAvailability } from "./settings"
import { evaluatePlan } from "./triage"
import { modelSwitchNotice } from "./model-chain"

/**
 * Calibração (backtest, OPE-232, D4): roda a triagem e a conferência de desvios SEM EFEITO nas mesas sobre
 * planos e PRs antigos e compara com o que aconteceu (planos que o dono pediu para revisar; trechos com
 * achado bloqueante do Adversário). Só consome IA (origem `sentinel-agent-calibration`). Uma por vez,
 * cancelável; a interrompida pelo reinício do app vira falha pelo batimento.
 */

const HEARTBEAT_STALE_MS = 3 * 60_000
const MAX_VERSIONS_PER_MESA = 4

const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null)
const publish = (id: string) => publishAppEvent(SENTINEL_CALIBRATION_UPDATED_EVENT, { id }).catch(() => undefined)

export function toCalibrationDto(doc: ISentinelCalibration): CalibrationDto {
    return {
        id: String(doc._id),
        state: doc.state,
        params: doc.params,
        progress: doc.progress ?? { done: 0, total: 0, step: null },
        report: doc.report ?? null,
        error: doc.error ?? null,
        costUsd: doc.costUsd ?? 0,
        appliedThreshold: doc.appliedThreshold ?? null,
        createdAt: iso(doc.createdAt)!,
        finishedAt: iso(doc.finishedAt),
    }
}

/** Execução "rodando" sem batimento recente (o app reiniciou): vira falha antes de listar. */
async function failStale(): Promise<void> {
    const limit = new Date(Date.now() - HEARTBEAT_STALE_MS)
    await SentinelCalibration.updateMany(
        { state: { $in: ["queued", "running"] }, $or: [{ heartbeatAt: { $lt: limit } }, { heartbeatAt: null, createdAt: { $lt: limit } }] },
        { $set: { state: "failed", error: "A calibração foi interrompida (o app reiniciou durante a execução).", finishedAt: new Date() } },
    )
}

export async function listCalibrations(): Promise<CalibrationDto[]> {
    await sentinelDb()
    await failStale()
    return (await SentinelCalibration.find().sort({ createdAt: -1 }).limit(20).lean()).map(toCalibrationDto)
}

export async function getCalibration(id: string): Promise<CalibrationDto> {
    await sentinelDb()
    const doc = await SentinelCalibration.findById(id).lean().catch(() => null)
    if (!doc) throw new DomainError(404, "Calibração não encontrada", "SENTINEL_CALIBRATION_NOT_FOUND")
    return toCalibrationDto(doc)
}

/** Amostras: os planos das mesas mais recentes e as mesas com PR mergeado. */
async function samples(params: CalibrationStartInput): Promise<{ planDocs: IAgenticWorkbench[]; prDocs: IAgenticWorkbench[] }> {
    await dbConnect()
    const select = { taskId: 1, taskCode: 1, taskTitle: 1, centralId: 1, plans: 1, approvedPlanVersion: 1, pr: 1, createdAt: 1 }
    const [planDocs, prDocs] = await Promise.all([
        params.plans ? AgenticWorkbench.find({ "plans.0": { $exists: true } }).sort({ updatedAt: -1 }).limit(params.sampleSize).select(select).lean() : Promise.resolve([]),
        params.deviations ? AgenticWorkbench.find({ "pr.state": "merged", "plans.0": { $exists: true } }).sort({ updatedAt: -1 }).limit(params.sampleSize).select(select).lean() : Promise.resolve([]),
    ])
    return { planDocs: planDocs as IAgenticWorkbench[], prDocs: prDocs as IAgenticWorkbench[] }
}

const versionsOf = (doc: IAgenticWorkbench) => (doc.plans ?? []).slice(-MAX_VERSIONS_PER_MESA)

export async function estimateCalibration(params: CalibrationStartInput): Promise<CalibrationEstimateDto> {
    const { planDocs, prDocs } = await samples(params)
    const plans = planDocs.reduce((sum, doc) => sum + versionsOf(doc).length, 0)
    // Por plano: a divisão em itens + ~15 notas; por mesa com PR: ~40 trechos.
    return { plans, mesas: prDocs.length, calls: plans * 16 + prDocs.length * 40 }
}

/**
 * Rótulo de cada versão: "revisada" quando o dono pediu correção do PLANO antes da versão seguinte (evento de
 * métrica `correction` com `kind: "plan"`). Mesa sem esses eventos (anterior às métricas): a versão seguinte com
 * pedido e esta versão não aprovada contam como revisão — heurística registrada no relatório.
 */
async function planLabels(doc: IAgenticWorkbench): Promise<{ version: number; text: string; revised: boolean }[]> {
    const plans = versionsOf(doc)
    const events = await AgentMetricEvent.find({ workbenchId: String(doc._id), type: "correction" }).select({ at: 1, data: 1 }).lean<{ at: Date; data?: { kind?: string } | null }[]>()
    const planEvents = events.filter((event) => event.data?.kind === "plan").map((event) => new Date(event.at).getTime())
    return plans.map((plan, index) => {
        const next = plans[index + 1]
        if (!next) return { version: plan.version, text: plan.text, revised: false }
        const from = new Date(plan.createdAt).getTime()
        const to = new Date(next.createdAt).getTime()
        const revised = events.length ? planEvents.some((at) => at >= from && at <= to) : Boolean(next.feedback) && doc.approvedPlanVersion !== plan.version
        return { version: plan.version, text: plan.text, revised }
    })
}

async function prDiff(doc: IAgenticWorkbench): Promise<string> {
    const { repoFromPrUrl } = await import("@/features/agentic/server/pr-watch")
    const { githubRequest } = await import("@/features/github/client")
    const repo = doc.pr?.url ? repoFromPrUrl(doc.pr.url) : null
    if (!repo || !doc.pr) return ""
    const files = await githubRequest<{ filename: string; patch?: string }[]>(`/repos/${repo}/pulls/${doc.pr.number}/files?per_page=100`)
    return (files ?? []).filter((file) => file.patch).map((file) => `diff --git a/${file.filename} b/${file.filename}\n--- a/${file.filename}\n+++ b/${file.filename}\n${file.patch}`).join("\n")
}

async function blockingFindings(workbenchId: string): Promise<{ file: string | null; line: number | null }[]> {
    const { AdversarialReview } = await import("@/features/adversarial-agent/server/models")
    const reviews = await AdversarialReview.find({ workbenchId }).select({ findings: 1 }).lean()
    return reviews.flatMap((review) => (review.findings ?? []).filter((finding) => finding.blocking).map((finding) => ({ file: (finding as { file?: string | null }).file ?? null, line: (finding as { line?: number | null }).line ?? null })))
}

async function setProgress(id: string, set: Partial<ISentinelCalibration>): Promise<boolean> {
    const doc = await SentinelCalibration.findByIdAndUpdate(id, { $set: { ...set, heartbeatAt: new Date() } }, { new: true }).select({ cancelRequested: 1 }).lean()
    await publish(id)
    return Boolean(doc?.cancelRequested)
}

async function runCalibration(id: string): Promise<void> {
    const usage: SentinelUsage = { costUsd: 0 }
    try {
        const doc = await SentinelCalibration.findById(id).lean()
        if (!doc) return
        const { settings } = await loadSentinelSettings()
        const { planDocs, prDocs } = await samples(doc.params)
        const policy = settings.defaults
        const total = planDocs.reduce((sum, mesa) => sum + versionsOf(mesa).length, 0) + prDocs.length
        let done = 0
        if (await setProgress(id, { state: "running", progress: { done, total, step: "Lendo as mesas" } })) throw new Error("cancelada")
        const planSamples: PlanSample[] = []
        let planFailures = 0
        const common = { origin: SENTINEL_CALIBRATION_CONSUMPTION_ORIGIN, jevFeature: SENTINEL_CALIBRATION_JEV_FEATURE }
        for (const mesa of planDocs) {
            for (const plan of await planLabels(mesa)) {
                try {
                    const items = await evaluatePlan({ settings, policy, taskTitle: mesa.taskTitle, planText: plan.text, previous: [], cards: false, subject: mesa.taskId, ...common }, usage)
                    planSamples.push({ revised: plan.revised, items: items.map((item) => ({ score: item.score, forced: Boolean(item.forcedBy) })) })
                } catch (error) {
                    planFailures++
                    log.warn({ calibrationId: id, task: mesa.taskCode, reason: error instanceof Error ? error.message : String(error) }, "[sentinela] calibração: plano não avaliado")
                }
                done++
                if (await setProgress(id, { progress: { done, total, step: `Plano ${mesa.taskCode} v${plan.version}` }, costUsd: usage.costUsd })) throw new Error("cancelada")
            }
        }
        const hunkSamples: HunkSample[] = []
        let hunkFailures = 0
        for (const mesa of prDocs) {
            try {
                const parsed = parseUnifiedDiff(await prDiff(mesa))
                const findings = await blockingFindings(String(mesa._id))
                const plan = (mesa.plans ?? []).find((entry) => entry.version === mesa.approvedPlanVersion) ?? (mesa.plans ?? []).at(-1)
                const hunks = await evaluateHunks({ settings, policy, taskTitle: mesa.taskTitle, planText: plan?.text ?? "", hunks: parsed.hunks, approved: new Set(), subject: mesa.taskId, ...common }, usage)
                for (const hunk of hunks) hunkSamples.push({ score: hunk.score, finding: hunkHasFinding(hunk, findings) })
            } catch (error) {
                hunkFailures++
                log.warn({ calibrationId: id, task: mesa.taskCode, reason: error instanceof Error ? error.message : String(error) }, "[sentinela] calibração: PR não avaliado")
            }
            done++
            if (await setProgress(id, { progress: { done, total, step: `PR de ${mesa.taskCode}` }, costUsd: usage.costUsd })) throw new Error("cancelada")
        }
        const report = buildCalibrationReport({
            plans: planSamples,
            planFailures,
            hunks: hunkSamples,
            mesas: prDocs.length,
            hunkFailures,
            notes: [
                `Limiares avaliados: ${CALIBRATION_THRESHOLDS.join(", ")}%.`,
                'Plano "revisado" = houve pedido de correção do plano antes da versão seguinte (eventos de métrica); nas mesas anteriores às métricas, versão seguinte com pedido e esta não aprovada.',
                "Desvios: diff dos PRs mergeados (GitHub) contra o plano aprovado; achado = arquivo/linha de achado bloqueante do Adversário (±3 linhas).",
                "Nenhuma mesa foi alterada; só houve consumo de IA (origem sentinel-agent-calibration).",
                // Trocas de modelo pela corrente de fallback (D12).
                ...(usage.switches ?? []).map((change) => modelSwitchNotice(change)),
            ],
        })
        await SentinelCalibration.updateOne({ _id: id }, { $set: { state: "done", report, costUsd: usage.costUsd, progress: { done: total, total, step: null }, finishedAt: new Date(), heartbeatAt: new Date() } })
        await recordAudit({ userId: getLocalUser().id, entidade: SENTINEL_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.EXECUTAR, depois: { calibracao: "concluída", planos: report.plans.evaluated, trechos: report.deviations.hunks, limiarSugerido: report.suggestedThreshold } })
        await publish(id)
    } catch (error) {
        const cancelled = error instanceof Error && error.message === "cancelada"
        await SentinelCalibration.updateOne({ _id: id }, { $set: { state: cancelled ? "cancelled" : "failed", error: cancelled ? null : error instanceof Error ? error.message : String(error), costUsd: usage.costUsd, finishedAt: new Date() } }).catch(() => undefined)
        await publish(id)
    }
}

/** Inicia uma calibração (os modelos precisam estar configurados; o agente pode estar desligado). */
export async function startCalibration(params: CalibrationStartInput, actorId: string): Promise<CalibrationDto> {
    await sentinelDb()
    await failStale()
    const { settings } = await loadSentinelSettings()
    const ready = await sentinelModelsAvailability(settings)
    if (!ready.available) throw new DomainError(409, ready.reason ?? "Configure o redator e quem dá a nota do Agente Sentinela antes de calibrar", "SENTINEL_UNAVAILABLE")
    if (await SentinelCalibration.exists({ state: { $in: ["queued", "running"] } })) throw new DomainError(409, "Já há uma calibração em andamento", "SENTINEL_CALIBRATION_RUNNING")
    const doc = (await SentinelCalibration.create({ state: "queued", params, heartbeatAt: new Date() })).toObject()
    await recordAudit({ userId: actorId, entidade: SENTINEL_AUDIT_ENTITY, entidadeId: String(doc._id), acao: AcaoAuditoria.EXECUTAR, depois: { calibracao: "iniciada", amostra: params.sampleSize, planos: params.plans, desvios: params.deviations } })
    await publish(String(doc._id))
    runAfterResponse("sentinel-calibration", () => runCalibration(String(doc._id)))
    return toCalibrationDto(doc)
}

export async function cancelCalibration(id: string, actorId: string): Promise<CalibrationDto> {
    await sentinelDb()
    const doc = await SentinelCalibration.findOneAndUpdate({ _id: id, state: { $in: ["queued", "running"] } }, { $set: { cancelRequested: true } }, { new: true }).lean()
    if (!doc) throw new DomainError(409, "A calibração não está em andamento", "SENTINEL_CALIBRATION_NOT_RUNNING")
    await recordAudit({ userId: actorId, entidade: SENTINEL_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.ABORTAR, depois: { calibracao: "cancelamento pedido" } })
    await publish(id)
    return toCalibrationDto(doc)
}

/** "Usar como limiar padrão": grava o limiar no padrão global das centrais (auditado). */
export async function applyCalibrationThreshold(id: string, threshold: number, actorId: string): Promise<CalibrationDto> {
    await sentinelDb()
    const doc = await SentinelCalibration.findById(id).lean()
    if (!doc || doc.state !== "done") throw new DomainError(409, "Use o limiar de uma calibração concluída", "SENTINEL_CALIBRATION_NOT_DONE")
    const { settings } = await loadSentinelSettings()
    await saveSentinelSettings({ ...settings, defaults: { ...settings.defaults, threshold } }, actorId)
    await SentinelCalibration.updateOne({ _id: id }, { $set: { appliedThreshold: threshold } })
    await recordAudit({ userId: actorId, entidade: SENTINEL_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.ATUALIZAR, antes: { limiarPadrao: settings.defaults.threshold }, depois: { limiarPadrao: threshold, origem: "calibração" } })
    await publish(id)
    return getCalibration(id)
}
