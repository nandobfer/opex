import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { Epic } from "@/lib/db/models/Epic"
import { PrognosticRun, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { PrognosticMonitor, type IPrognosticMonitor } from "@/lib/db/models/PrognosticMonitor"
import type { LocalUser } from "@/lib/local-user"
import { ACTIVE_STATUSES, isAutomatic } from "../../constants"
import type { PrognosticSettings } from "../../schemas"
import { engineStatus } from "../../server/consumption"
import { cancelRun } from "../../server/runs"
import { loadEpicScope } from "../../server/scope"
import { settingsForRun } from "../../server/settings"
import { FREQUENCY_MS, PROGNOSTIC_MONITOR_AUDIT_ENTITY, type MonitorState } from "../constants"
import { usdRequired } from "../logic/billing"
import { budgetProblem } from "../logic/budget"
import { evidenceWait } from "../logic/decision"
import { analysisWindow, consideredUntil, observationMs, publicationDue } from "../logic/schedule"
import { monitorState } from "../logic/state"
import type { MonitorConfig, SaveMonitorData } from "../schemas"
import type { BillingDto, MonitorDto } from "../types"
import { readBilling } from "./authorization"
import { publishMonitor } from "./events"
import { checkEvidence, limitsOf, monthSpend, publicationsOf } from "./precheck"

/** Acompanhamento de um épico: configurar, autorizar a cobrança, pausar, retomar e desativar. */

const iso = (date: Date | string) => new Date(date).toISOString()
const load = (epicId: string) => PrognosticMonitor.findById(epicId).lean<IPrognosticMonitor | null>()
type RunRow = Pick<IPrognosticRun, "_id" | "status" | "trigger" | "createdAt" | "window">
const lastRunOf = (epicId: string, filter: object = {}) => PrognosticRun.findOne({ epicId, ...filter }).sort({ createdAt: -1 }).select({ status: 1, trigger: 1, createdAt: 1, window: 1 }).lean<RunRow | null>()

export async function getMonitor(epicId: string, now = Date.now()): Promise<MonitorDto> {
    await dbConnect()
    if (!(await Epic.exists({ taskId: epicId }))) throw new DomainError(404, "Épico não encontrado", "EPIC_NOT_FOUND")
    const [monitor, { settings }, last, active, spend] = await Promise.all([load(epicId), settingsForRun(epicId), lastRunOf(epicId), lastRunOf(epicId, { status: { $in: [...ACTIVE_STATUSES] } }), monthSpend(epicId, now)])
    const [status, billing] = await Promise.all([engineStatus(settings), readBilling(settings)])
    const { state, config, nextAt, publication, wait, checkedAt, checks, notices } = monitor ?? { state: "disabled" as const, config: null, nextAt: null, publication: null, wait: null, checkedAt: null, checks: [], notices: [] }
    return {
        epicId,
        state: monitorState({ stored: state, running: active !== null, checked: checkedAt !== null, wait: wait?.reason ?? null }),
        config,
        nextAt: state === "active" && nextAt ? iso(nextAt) : null,
        publicationAt: publication ? iso(publication.at) : null,
        wait: wait && { reason: wait.reason, message: wait.message, nextAt: wait.nextAt ? iso(wait.nextAt) : null },
        checkedAt: checkedAt ? iso(checkedAt) : null,
        checks,
        lastRun: last && { id: String(last._id), status: last.status, trigger: last.trigger?.kind ?? "manual", at: iso(last.createdAt) },
        activeRunId: active ? String(active._id) : null,
        spend,
        notices: [...notices].reverse(),
        engine: { ok: status.ok, reason: status.reason, engine: settings.engine, providerLabel: status.providerLabel, modelLabel: status.modelLabel, ...limitsOf(settings) },
        billing,
        authorized: billing !== null && billing.fingerprint === monitor?.billing?.fingerprint,
        usdRequired: billing !== null && usdRequired(billing.kind),
    }
}

/** Estado de vários épicos de uma vez, para listas e para o grafo. */
export async function monitorStates(epicIds: readonly string[]): Promise<Map<string, MonitorState>> {
    if (epicIds.length === 0) return new Map()
    const [monitors, active] = await Promise.all([
        PrognosticMonitor.find({ _id: { $in: [...epicIds] }, state: { $ne: "disabled" } }).select({ state: 1, checkedAt: 1, wait: 1 }).lean<Pick<IPrognosticMonitor, "_id" | "state" | "checkedAt" | "wait">[]>(),
        PrognosticRun.find({ activeEpicId: { $in: [...epicIds] } }).select({ epicId: 1 }).lean<Pick<IPrognosticRun, "epicId">[]>(),
    ])
    const running = new Set(active.map(({ epicId }) => epicId))
    return new Map(monitors.map(({ _id, state, checkedAt, wait }) => [_id, monitorState({ stored: state, running: running.has(_id), checked: checkedAt !== null, wait: wait?.reason ?? null })]))
}

async function currentBilling(epicId: string): Promise<{ settings: PrognosticSettings; billing: BillingDto }> {
    const { settings } = await settingsForRun(epicId)
    const billing = await readBilling(settings)
    if (!billing) throw new DomainError(422, "Não foi possível identificar a origem da cobrança. Confira o motor, o modelo e as chaves ou contas em uso.", "BILLING_UNKNOWN")
    return { settings, billing }
}

const billingChanged = () => new DomainError(409, "A origem da cobrança mudou desde que a tela foi aberta. Confira a nova e autorize de novo.", "BILLING_CHANGED")
const authorization = ({ fingerprint, engine, providerLabel, kind }: BillingDto, user: LocalUser, at: Date): NonNullable<IPrognosticMonitor["billing"]> => ({ fingerprint, engine, providerLabel, kind, at, by: { id: user.id, name: user.name } })

/** Próxima data a partir do que já foi analisado; sem nenhuma análise, já na próxima passada da rotina. */
async function schedule(epicId: string, config: MonitorConfig, now: Date): Promise<Pick<IPrognosticMonitor, "publication" | "consideredUntil" | "nextAt" | "publicationsReadAt">> {
    const at = now.getTime()
    const [last, { deliveries }] = await Promise.all([lastRunOf(epicId, { status: "completed" }), loadEpicScope(epicId, null, at)])
    const considered = last ? consideredUntil(new Date(last.window.to).getTime(), config.observation, config.minIntervalHours) : at - observationMs(config.observation)
    const publication = config.afterPublication ? publicationDue(publicationsOf(deliveries), considered, config.observation) : null
    const periodic = last ? new Date(last.createdAt).getTime() + FREQUENCY_MS(config.frequencyDays) : at
    return {
        publication: publication && { at: new Date(publication.at), dueAt: new Date(publication.dueAt) },
        consideredUntil: new Date(considered),
        nextAt: new Date(Math.max(at, publication?.dueAt ?? periodic)),
        publicationsReadAt: now,
    }
}

const audit = (epicId: string, user: LocalUser, acao: (typeof AcaoAuditoria)[keyof typeof AcaoAuditoria], antes: Record<string, unknown> | null, depois: Record<string, unknown>) =>
    recordAudit({ userId: user.id, entidade: PROGNOSTIC_MONITOR_AUDIT_ENTITY, entidadeId: epicId, acao, ...(antes ? { antes } : {}), depois })
const billingAudit = ({ engine, providerLabel, kind }: Pick<BillingDto, "engine" | "providerLabel" | "kind">) => ({ motor: engine, provedor: providerLabel, cobranca: kind })

/** Ativa ou edita. Editar um acompanhamento pausado não o retoma. */
export async function saveMonitor(epicId: string, { config, billing: accepted }: SaveMonitorData, user: LocalUser, now = new Date()): Promise<MonitorDto> {
    await dbConnect()
    const epic = await Epic.findOne({ taskId: epicId }).select({ status: 1 }).lean()
    if (!epic) throw new DomainError(404, "Épico não encontrado", "EPIC_NOT_FOUND")
    if (epic.status === "archived") throw new DomainError(409, "Um épico arquivado não pode ser acompanhado. Retome o desenvolvimento dele antes.", "EPIC_ARCHIVED")
    const [before, { settings, billing }] = await Promise.all([load(epicId), currentBilling(epicId)])
    if (accepted ? accepted !== billing.fingerprint : before?.billing?.fingerprint !== billing.fingerprint) {
        throw accepted ? billingChanged() : new DomainError(422, "Autorize a origem da cobrança para ativar o acompanhamento", "BILLING_REQUIRED")
    }
    const problem = budgetProblem({ monthlyTokens: config.monthlyTokens, monthlyUsd: config.monthlyUsd, limits: limitsOf(settings), usdRequired: usdRequired(billing.kind) })
    if (problem) throw new DomainError(422, problem, "INVALID_BUDGET")
    const agenda = await schedule(epicId, config, now)
    const state = before?.state === "paused" ? "paused" : "active"
    await PrognosticMonitor.updateOne(
        { _id: epicId },
        {
            // Com uma análise já pedida, a agenda só muda quando ela terminar.
            $set: { state, config, wait: null, updatedAt: now, ...(before?.attempt ? {} : agenda), ...(accepted ? { billing: authorization(billing, user, now) } : {}) },
            $setOnInsert: { createdAt: now, ...(before?.attempt ? agenda : {}) },
            $inc: { revision: 1 },
        },
        { upsert: true },
    )
    await audit(epicId, user, before ? AcaoAuditoria.ATUALIZAR : AcaoAuditoria.CRIAR, before && { situacao: before.state, configuracao: before.config }, { situacao: state, configuracao: config, ...(accepted ? { autorizacao: billingAudit(billing) } : {}) })
    await publishMonitor(epicId)
    return getMonitor(epicId)
}

async function existing(epicId: string): Promise<IPrognosticMonitor> {
    await dbConnect()
    const monitor = await load(epicId)
    if (!monitor || monitor.state === "disabled") throw new DomainError(409, "O acompanhamento deste épico está desativado", "MONITOR_DISABLED")
    return monitor
}

export async function authorizeMonitor(epicId: string, fingerprint: string, user: LocalUser, now = new Date()): Promise<MonitorDto> {
    const monitor = await existing(epicId)
    const { settings, billing } = await currentBilling(epicId)
    if (billing.fingerprint !== fingerprint) throw billingChanged()
    const problem = budgetProblem({ monthlyTokens: monitor.config.monthlyTokens, monthlyUsd: monitor.config.monthlyUsd, limits: limitsOf(settings), usdRequired: usdRequired(billing.kind) })
    if (problem) throw new DomainError(422, problem, "INVALID_BUDGET")
    const waiting = monitor.wait?.reason === "billing"
    await PrognosticMonitor.updateOne({ _id: epicId }, { $set: { billing: authorization(billing, user, now), updatedAt: now, ...(waiting ? { wait: null, nextAt: now } : {}) }, $inc: { revision: 1 } })
    await audit(epicId, user, AcaoAuditoria.ATUALIZAR, monitor.billing && { autorizacao: billingAudit(monitor.billing) }, { autorizacao: billingAudit(billing) })
    await publishMonitor(epicId)
    return getMonitor(epicId)
}

/** Pausar não interrompe a análise em andamento e não mexe na execução das mesas. */
export async function setMonitorPaused(epicId: string, paused: boolean, user: LocalUser, now = new Date()): Promise<MonitorDto> {
    const monitor = await existing(epicId)
    const state = paused ? "paused" : "active"
    if (monitor.state !== state) {
        await PrognosticMonitor.updateOne({ _id: epicId }, { $set: { state, updatedAt: now, ...(paused || monitor.attempt ? {} : { wait: null, ...(await schedule(epicId, monitor.config, now)) }) }, $inc: { revision: 1 } })
        await audit(epicId, user, AcaoAuditoria.ATUALIZAR, { situacao: monitor.state }, { situacao: state })
        await publishMonitor(epicId)
    }
    return getMonitor(epicId)
}

/** A configuração e os avisos ficam: reativar não começa do zero. `cancelActive` encerra a análise que a rotina pediu. */
export async function disableMonitor(epicId: string, user: LocalUser, { cancelActive = false } = {}, now = new Date()): Promise<void> {
    await dbConnect()
    const monitor = await load(epicId)
    if (!monitor || monitor.state === "disabled") return
    await PrognosticMonitor.updateOne({ _id: epicId }, { $set: { state: "disabled", nextAt: null, attempt: null, publication: null, wait: null, updatedAt: now }, $inc: { revision: 1 } })
    await audit(epicId, user, AcaoAuditoria.ATUALIZAR, { situacao: monitor.state }, { situacao: "disabled" })
    if (cancelActive) {
        const active = await lastRunOf(epicId, { status: { $in: [...ACTIVE_STATUSES] } })
        if (active && isAutomatic(active.trigger?.kind ?? "manual")) await cancelRun(String(active._id), user)
    }
    await publishMonitor(epicId)
}

/** Confere já se há dados, sem IA e sem criar análise. */
export async function checkMonitorNow(epicId: string, now = new Date()): Promise<MonitorDto> {
    const { config } = await existing(epicId)
    const at = now.getTime()
    const checks = await checkEvidence({ epicId, ...analysisWindow(at, config.observation, null), config, signal: AbortSignal.timeout(60_000) }, at)
    const lacking = evidenceWait(checks, at)
    const monitor = await existing(epicId)
    // Com base agora, a espera por dados acaba e a rotina decide na próxima passada.
    const change = lacking || monitor.wait?.reason !== "evidence" ? {} : { wait: null, nextAt: now }
    await PrognosticMonitor.updateOne({ _id: epicId, state: { $ne: "disabled" } }, { $set: { checks, checkedAt: now, updatedAt: now, ...change } })
    await publishMonitor(epicId)
    return getMonitor(epicId)
}
