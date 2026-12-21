import { DomainError } from "@/lib/api/route"
import { runAfterResponse } from "@/lib/after-response"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { AgenticWorkbench, type IAgenticWorkbench } from "@/lib/db/models/Agentic"
import { AgentMetricEvent } from "@/lib/db/models/AgentMetrics"
import { getLocalUser } from "@/lib/local-user"
import { publishAppEvent } from "@/lib/pusher/channels"
import { AI_FEATURE_UPDATED_EVENT } from "@/features/ai/constants"
import { CALIBRATION_THRESHOLDS, SENTINEL_AUDIT_ENTITY, SENTINEL_FEATURE, SENTINEL_CALIBRATION_CONSUMPTION_ORIGIN, SENTINEL_CALIBRATION_DECISION_FEATURE, SENTINEL_CALIBRATION_UPDATED_EVENT, SENTINEL_EXECUTION_LABELS, type SentinelExecution } from "../constants"
import { buildCalibrationReport, hunkHasFinding, normalizeCalibrationReport, type HunkSample, type PlanSample } from "../calibration"
import { executionRunSettings, runPolicy } from "../policy"
import { decidedReference } from "./decisions"
import { parseUnifiedDiff } from "../diff"
import type { CalibrationStartInput } from "../schemas"
import type { CalibrationDto, CalibrationEstimateDto } from "../types"
import { evaluateHunks } from "./deviations"
import { log, type SentinelUsage } from "./generate"
import { SentinelCalibration, sentinelDb, type ISentinelCalibration } from "./models"
import { applyExecutionThreshold, flushSentinelAuditOutbox, loadCalibrationApplied, loadSentinelSettings, sentinelModelsAvailability, type CalibrationApplied } from "./settings"
import { evaluatePlan } from "./triage"
import { mergeUsage, modelSwitchNotice } from "./model-chain"

/**
 * Calibração (backtest, OPE-232, D4): roda a triagem e a conferência de desvios SEM EFEITO nas mesas sobre
 * planos e PRs antigos e compara com o que aconteceu (planos que o dono pediu para revisar; trechos com
 * achado bloqueante do Adversário). Só consome IA (origem `sentinel-agent-calibration`). Uma por vez,
 * cancelável; a interrompida pelo reinício do app vira falha pelo batimento.
 */

const HEARTBEAT_STALE_MS = 3 * 60_000
const MAX_VERSIONS_PER_MESA = 4
/** Calibrações mostradas na lista (as mais recentes por criação). */
const CALIBRATION_LIST_LIMIT = 20

const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null)
const publish = (id: string) => publishAppEvent(SENTINEL_CALIBRATION_UPDATED_EVENT, { id }).catch(() => undefined)

/**
 * `applied`: o histórico do "Usar como limiar" desta calibração, gravado junto com o limiar na configuração (F10). Os
 * campos `appliedThresholds`/`appliedThreshold` do documento ficam como leitura do que foi aplicado antes.
 */
export function toCalibrationDto(doc: ISentinelCalibration, applied: Partial<Record<SentinelExecution, number>> = {}): CalibrationDto {
    return {
        id: String(doc._id),
        state: doc.state,
        params: doc.params,
        progress: doc.progress ?? { done: 0, total: 0, step: null },
        report: normalizeCalibrationReport(doc.report),
        error: doc.error ?? null,
        costUsd: doc.costUsd ?? 0,
        // O limiar aplicado antes da OPE-248 era o padrão único, que virou o da triagem.
        appliedThresholds: { triage: applied.triage ?? doc.appliedThresholds?.triage ?? doc.appliedThreshold ?? null, review: applied.review ?? doc.appliedThresholds?.review ?? null },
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
    const [docs, applied] = await Promise.all([SentinelCalibration.find().sort({ createdAt: -1 }).limit(CALIBRATION_LIST_LIMIT).lean(), appliedHistory()])
    return docs.map((doc) => toCalibrationDto(doc, applied[String(doc._id)]))
}

/** Histórico do "Usar como limiar"; reenvia antes as auditorias que ficaram na fila (F11). Nunca derruba a leitura. */
async function appliedHistory(): Promise<CalibrationApplied> {
    await flushSentinelAuditOutbox().catch((error: unknown) => log.warn({ reason: error instanceof Error ? error.message : String(error) }, "[sentinela] auditoria do limiar aplicado ainda na fila"))
    return loadCalibrationApplied().catch(() => ({}))
}

export async function getCalibration(id: string): Promise<CalibrationDto> {
    await sentinelDb()
    const doc = await SentinelCalibration.findById(id).lean().catch(() => null)
    if (!doc) throw new DomainError(404, "Calibração não encontrada", "SENTINEL_CALIBRATION_NOT_FOUND")
    return toCalibrationDto(doc, (await appliedHistory())[id])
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
        // Cada parte com a configuração da sua execução (OPE-248): planos pela triagem, trechos pela conferência.
        const triageRun = executionRunSettings(settings, "triage")
        const reviewRun = executionRunSettings(settings, "review")
        const triagePolicy = runPolicy(settings.defaults, "triage")
        const reviewPolicy = runPolicy(settings.defaults, "review")
        const total = planDocs.reduce((sum, mesa) => sum + versionsOf(mesa).length, 0) + prDocs.length
        let done = 0
        if (await setProgress(id, { state: "running", progress: { done, total, step: "Lendo as mesas" } })) throw new Error("cancelada")
        const planSamples: PlanSample[] = []
        let planFailures = 0
        const common = { origin: SENTINEL_CALIBRATION_CONSUMPTION_ORIGIN, decisionFeature: SENTINEL_CALIBRATION_DECISION_FEATURE }
        // Cada avaliação com a própria corrente (F3): o fallback de um plano ou da triagem não faz a avaliação
        // seguinte (nem a conferência) pular o modelo principal. Só custo e trocas somam no relatório.
        const evaluation = async <T>(run: (own: SentinelUsage) => Promise<T>): Promise<T> => {
            const own: SentinelUsage = { costUsd: 0 }
            try {
                return await run(own)
            } finally {
                mergeUsage(usage, own)
            }
        }
        for (const mesa of planDocs) {
            for (const plan of await planLabels(mesa)) {
                try {
                    const items = await evaluation((own) => evaluatePlan({ settings: triageRun, policy: triagePolicy, taskTitle: mesa.taskTitle, planText: plan.text, previous: [], cards: false, subject: mesa.taskId, ...common }, own))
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
                const decisions = plan ? await decidedReference(String(mesa._id), plan.version) : ""
                const hunks = await evaluation((own) => evaluateHunks({ settings: reviewRun, policy: reviewPolicy, taskTitle: mesa.taskTitle, planText: plan?.text ?? "", decisions, hunks: parsed.hunks, approved: new Set(), subject: mesa.taskId, ...common }, own))
                // F5: a amostra leva o que a tabela da conferência usa para decidir se para (cobertura, categorias, obrigatório).
                for (const hunk of hunks) hunkSamples.push({ score: hunk.score, finding: hunkHasFinding(hunk, findings), inPlan: hunk.inPlan, categories: hunk.categories, forcedBy: hunk.forcedBy })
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
                "Desvios: diff dos PRs mergeados (GitHub) contra o plano aprovado; achado = arquivo/linha de achado bloqueante do Adversário (±3 linhas); \"marcado\" = o trecho pararia a mesa pela tabela da conferência (nota, cobertura pelo decidido, categoria sensível e tema/caminho obrigatório).",
                "Nenhuma mesa foi alterada; só houve consumo de IA (origem sentinel-agent-calibration).",
                // Trocas de modelo pela corrente de fallback (D12).
                ...(usage.switches ?? []).map((change) => modelSwitchNotice(change)),
            ],
        })
        await SentinelCalibration.updateOne({ _id: id }, { $set: { state: "done", report, costUsd: usage.costUsd, progress: { done: total, total, step: null }, finishedAt: new Date(), heartbeatAt: new Date() } })
        await recordAudit({ userId: getLocalUser().id, entidade: SENTINEL_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.EXECUTAR, depois: { calibracao: "concluída", planos: report.plans.evaluated, trechos: report.deviations.hunks, limiarSugeridoTriagem: report.suggested.triage.threshold, limiarSugeridoConferencia: report.suggested.review.threshold } })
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
    // Só as execuções calibradas precisam dos modelos (OPE-248): planos → triagem; desvios → conferência.
    const parts: SentinelExecution[] = [...(params.plans ? (["triage"] as const) : []), ...(params.deviations ? (["review"] as const) : [])]
    for (const execution of parts) {
        const ready = await sentinelModelsAvailability(settings, execution)
        if (!ready.available) throw new DomainError(409, ready.reason ?? `Configure o redator e quem dá a nota da ${SENTINEL_EXECUTION_LABELS[execution].toLowerCase()} antes de calibrar`, "SENTINEL_UNAVAILABLE")
    }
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

/**
 * "Usar como limiar da triagem" / "… da conferência" (OPE-248): grava só o limiar daquela execução no padrão global
 * das centrais; o da outra execução fica como está. Limiar, histórico desta calibração e o registro de auditoria
 * entram numa gravação só (`applyExecutionThreshold`, F10/F11): não há aplicação pela metade nem reversão. A
 * auditoria sai da fila em seguida; se o `AuditLog` falhar, ela continua gravada na fila e é reenviada na próxima
 * leitura ou gravação — a aplicação já valeu e nunca fica sem o registro dela.
 */
export async function applyCalibrationThreshold(id: string, threshold: number, execution: SentinelExecution, actorId: string): Promise<CalibrationDto> {
    await sentinelDb()
    const doc = await SentinelCalibration.findById(id).lean()
    if (!doc || doc.state !== "done") throw new DomainError(409, "Use o limiar de uma calibração concluída", "SENTINEL_CALIBRATION_NOT_DONE")
    // Retenção do histórico (F13/F15): o corte é a criação da mais antiga que a lista mostra (as 20 mais recentes);
    // só saem calibrações criadas antes dele, então uma calibração nova aplicada no meio nunca perde o aplicado.
    const visible = await SentinelCalibration.find().sort({ createdAt: -1 }).limit(CALIBRATION_LIST_LIMIT).select({ createdAt: 1 }).lean()
    const oldest = visible.length >= CALIBRATION_LIST_LIMIT ? visible.at(-1) : undefined
    await applyExecutionThreshold(id, execution, threshold, actorId, { createdAt: new Date(doc.createdAt).getTime(), cutoff: oldest ? new Date(oldest.createdAt).getTime() : null })
    await publishAppEvent(AI_FEATURE_UPDATED_EVENT, { feature: SENTINEL_FEATURE }).catch(() => undefined)
    await publish(id)
    return getCalibration(id)
}
