import { randomUUID } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { Epic } from "@/lib/db/models/Epic"
import { PrognosticRun, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { PrognosticMonitor, type IPrognosticMonitor, type MonitorAttempt } from "@/lib/db/models/PrognosticMonitor"
import { getLocalUser } from "@/lib/local-user"
import { loggerFor } from "@/lib/logger"
import { telemetry } from "@/lib/telemetry/server"
import { isActiveStatus, MAX_ACTIVE_RUNS } from "../../constants"
import { engineStatus } from "../../server/consumption"
import { errorForLog } from "../../server/log"
import { startAutomaticRun } from "../../server/runs"
import { loadEpicScope, type EpicScope } from "../../server/scope"
import { settingsForRun } from "../../server/settings"
import { CLAIM_MS, MAX_AUTOMATIC_RUNS, MONITORS_PER_TICK, PUBLICATIONS_EVERY_MS, RETRY_LATER_MS, RETRY_SLOTS_MS, WAIT_LABELS } from "../constants"
import { usdRequired } from "../logic/billing"
import { billingWait, endsRetry, evidenceWait, noChangeWait, scheduleWait, slotsWait, spendingWait, unreadWait, type Wait } from "../logic/decision"
import { analysisWindow, isCurrentAttempt, occurrenceKey, publicationDue } from "../logic/schedule"
import { readBilling } from "./authorization"
import { chosenSettings } from "./chosen"
import { addNotices, countDay, publishMonitor } from "./events"
import { checkEvidence, findNewData, limitsOf, monthSpend, publicationsOf } from "./precheck"
import { afterRun, failureNotice, settleMonitor } from "./settle"

/**
 * Rotina do acompanhamento (OPE-279): decide quando reavaliar cada épico e pede uma única análise. Nunca aprova proposta, libera
 * tarefa nem abre mesa.
 */

const log = loggerFor({ feature: "prognostic-agent" })
type Result = "idle" | "waiting" | "started"
type Patch = Partial<Omit<IPrognosticMonitor, "_id">>

const free = (now: Date) => ({ $or: [{ claimedUntil: null }, { claimedUntil: { $lte: now } }] })

/** Reserva o épico: duas passadas simultâneas nunca tratam o mesmo. */
const claim = (id: string, now: Date) =>
    PrognosticMonitor.findOneAndUpdate({ _id: id, state: "active", ...free(now) }, { $set: { claimToken: randomUUID(), claimedUntil: new Date(now.getTime() + CLAIM_MS) } }, { returnDocument: "after" }).lean<IPrognosticMonitor | null>()

/** Só grava enquanto a reserva é desta passada e o dono não mudou nada desde a leitura. */
const ownedBy = ({ _id, claimToken, revision }: IPrognosticMonitor) => ({ _id, claimToken, revision, state: "active" as const })
async function patch(monitor: IPrognosticMonitor, set: Patch): Promise<boolean> {
    return (await PrognosticMonitor.updateOne(ownedBy(monitor), { $set: { ...set, updatedAt: new Date() } })).matchedCount > 0
}

const changed = () => new DomainError(409, "O acompanhamento mudou durante a conferência.", "MONITOR_CHANGED")
const billingRefused = ({ reason, message }: Wait) => new DomainError(409, message, reason === "billing" ? "BILLING_CHANGED" : "BILLING_UNREADABLE")

/** Uma recusa do disparo é uma espera como as outras. */
function refusalWait(error: DomainError, now: number): Wait {
    if (error.code === "RUNS_FULL") return slotsWait(now)
    if (error.code === "BILLING_CHANGED") return { reason: "billing", message: error.message, nextAt: null }
    if (error.code === "NOTHING_PUBLISHED" || error.code === "INVALID_RANGE") return { reason: "evidence", message: error.message, nextAt: now + RETRY_LATER_MS }
    if (error.code === "BILLING_UNREADABLE") return { reason: "engine", message: error.message, nextAt: now + RETRY_SLOTS_MS }
    if (error.code === "ENGINE_BLOCKED") return { reason: "engine", message: error.message, nextAt: now + RETRY_LATER_MS }
    return { reason: "running", message: error.message, nextAt: now + RETRY_SLOTS_MS }
}

async function hold(monitor: IPrognosticMonitor, wait: Wait, now: Date, extra: Patch = {}): Promise<Result> {
    const nextAt = wait.nextAt === null ? null : new Date(wait.nextAt)
    // A nova tentativa mantém a chave e o período; a primeira é decidida de novo.
    const saved = await patch(monitor, { ...extra, attempt: monitor.attempt?.retryOf ? monitor.attempt : null, wait: { ...wait, nextAt }, nextAt })
    if (!saved) return "idle"
    await countDay(now, { checks: 1, wait: wait.reason })
    if (wait.reason === "billing") await addNotices(monitor._id, [{ key: `${monitor._id}|billing|${monitor.revision}`, kind: "billing", title: "Cobrança a confirmar", message: wait.message, severity: null, runId: null, findingId: null }], now)
    await publishMonitor(monitor._id)
    return "waiting"
}

/**
 * Encerra a nova tentativa que ficou presa a uma configuração já trocada pelo dono. O próximo ciclo segue na próxima janela com a atual; a
 * tentativa nunca troca de motor.
 */
async function endRetry(monitor: IPrognosticMonitor, failed: IPrognosticRun, { reason }: Wait, now: Date): Promise<Result> {
    const message = `A nova tentativa foi encerrada: ela repetiria a configuração da análise que falhou, que já foi trocada, e não pôde rodar (${WAIT_LABELS[reason].toLowerCase()}). A próxima avaliação usa a configuração atual.`
    if (!(await patch(monitor, afterRun(monitor, { ...failed, message }, now)))) return "idle"
    await countDay(now, { checks: 1, wait: "failure" })
    await addNotices(monitor._id, [failureNotice(monitor._id, failed, message)], now)
    await publishMonitor(monitor._id)
    return "waiting"
}

/** Termina ou espera a análise já pedida. `null` = ela não chegou a ser criada. */
async function followAttempt(monitor: IPrognosticMonitor, attempt: MonitorAttempt, now: Date): Promise<Result | null> {
    const run = await PrognosticRun.findOne({ key: attempt.key }).lean<IPrognosticRun | null>()
    if (!run) return null
    if (isActiveStatus(run.status)) await patch(monitor, { nextAt: new Date(now.getTime() + RETRY_SLOTS_MS) })
    else await settleMonitor(run, now)
    return "idle"
}

/** Relê as publicações do épico. A primeira ainda não avaliada marca a data; as seguintes não a adiam. */
async function readPublications(monitor: IPrognosticMonitor, scope: EpicScope, now: Date): Promise<IPrognosticMonitor | null> {
    const { config, consideredUntil, publication, attempt, nextAt } = monitor
    const found = config.afterPublication && !publication ? publicationDue(publicationsOf(scope.deliveries), new Date(consideredUntil).getTime(), config.observation) : null
    const set: Patch = { publicationsReadAt: now, ...(found ? { publication: { at: new Date(found.at), dueAt: new Date(found.dueAt) }, ...(attempt ? {} : { nextAt: new Date(found.dueAt) }) } : {}) }
    if (!(await patch(monitor, set))) return null
    if (found) await publishMonitor(monitor._id)
    return { ...monitor, nextAt, ...set }
}

type LastRun = Pick<IPrognosticRun, "createdAt" | "window">

async function evaluate(monitor: IPrognosticMonitor, scope: EpicScope, now: Date): Promise<Result> {
    const { _id: epicId, config, revision } = monitor
    const attempt = monitor.attempt && isCurrentAttempt(monitor.attempt, revision) ? monitor.attempt : null
    const at = now.getTime()
    const [last, running, slot] = await Promise.all([
        PrognosticRun.findOne({ epicId, status: { $in: ["completed", "no_evidence"] } }).sort({ createdAt: -1 }).select({ createdAt: 1, window: 1 }).lean<LastRun | null>(),
        PrognosticRun.exists({ activeEpicId: epicId }),
        PrognosticRun.exists({ activeSlot: { $gte: MAX_ACTIVE_RUNS - MAX_AUTOMATIC_RUNS } }),
    ])
    const early = scheduleWait({
        now: at,
        minIntervalHours: config.minIntervalHours,
        lastRunAt: last ? new Date(last.createdAt).getTime() : null,
        running: running !== null,
        slotTaken: slot !== null,
    })
    if (early) return hold(monitor, early, now)
    const since = last && new Date(last.window.to).getTime()
    const news = await findNewData({ epicId, since, scope, config, signal: AbortSignal.timeout(CLAIM_MS / 4) }, at)
    if (!news.found) return hold(monitor, news.failure ? unreadWait(news.failure, at) : noChangeWait(at), now)

    const { chosen, outdated } = await chosenSettings(epicId, attempt)
    const { settings } = chosen
    const refuse = (held: IPrognosticMonitor, wait: Wait) => (outdated && attempt && endsRetry(wait, new Date(attempt.at).getTime()) ? endRetry(held, outdated, wait, now) : hold(held, wait, now))
    const [status, billing, spent] = await Promise.all([engineStatus(settings), readBilling(settings), monthSpend(epicId, at)])
    const spending = spendingWait({
        now: at,
        engine: status,
        quota: status.consumption.quota,
        billing: billingWait(billing, monitor.billing?.fingerprint, at),
        budget: { monthlyTokens: config.monthlyTokens, monthlyUsd: config.monthlyUsd, limits: limitsOf(settings), usdRequired: billing !== null && usdRequired(billing.kind) },
        spent,
    })
    if (spending) return refuse(monitor, spending)

    const publication = monitor.publication && new Date(monitor.publication.dueAt).getTime() <= at ? { at: new Date(monitor.publication.at).getTime(), dueAt: new Date(monitor.publication.dueAt).getTime() } : null
    const window = attempt ? { from: new Date(attempt.from).toISOString(), to: new Date(attempt.to).toISOString() } : analysisWindow(at, config.observation, publication)
    const checks = await checkEvidence({ epicId, ...window, config, signal: AbortSignal.timeout(CLAIM_MS / 2) }, at)
    const evidence = evidenceWait(checks, at)
    if (evidence) return hold(monitor, evidence, now, { checks, checkedAt: now })

    const next: MonitorAttempt = attempt ?? {
        key: occurrenceKey(epicId, new Date(monitor.nextAt ?? now).getTime(), revision),
        at: now,
        from: new Date(window.from),
        to: new Date(window.to),
        publicationAt: publication && new Date(publication.at),
        retryOf: null,
    }
    // A chave vem antes da análise: se o processo cair entre as duas, a próxima passada repete a mesma.
    if (!(await patch(monitor, { attempt: next, checks, checkedAt: now, wait: null, nextAt: new Date(at + RETRY_SLOTS_MS) }))) return "idle"
    const confirm = async () => {
        // Orçamento, cobrança e plano saem da mesma configuração: se ela mudou no caminho, a próxima passada confere tudo de novo.
        if (!next.retryOf && !isDeepStrictEqual(await settingsForRun(epicId), chosen)) throw changed()
        const refused = billingWait(await readBilling(settings), monitor.billing?.fingerprint, at)
        if (refused) throw billingRefused(refused)
        if (!(await PrognosticMonitor.exists(ownedBy(monitor)))) throw changed()
    }
    try {
        await startAutomaticRun({ key: next.key, chosen, epicId, ...window, retryOf: next.retryOf, trigger: { kind: next.publicationAt ? "publication" : "periodic", minSample: config.minSample }, confirm }, getLocalUser())
    } catch (error) {
        if (!(error instanceof DomainError)) throw error
        return refuse({ ...monitor, attempt: next }, refusalWait(error, at))
    }
    await countDay(now, { checks: 1, started: 1 })
    await publishMonitor(epicId)
    return "started"
}

async function visit(monitor: IPrognosticMonitor, now: Date): Promise<Result> {
    const epic = await Epic.findOne({ taskId: monitor._id }).select({ status: 1 }).lean()
    if (!epic || epic.status === "archived") {
        await patch(monitor, { state: "disabled", nextAt: null, attempt: null, wait: null })
        await publishMonitor(monitor._id)
        return "idle"
    }
    const followed = monitor.attempt && (await followAttempt(monitor, monitor.attempt, now))
    if (followed) return followed
    const scope = await loadEpicScope(monitor._id, null, now.getTime())
    const current = await readPublications(monitor, scope, now)
    if (!current?.nextAt || new Date(current.nextAt) > now) return "idle"
    return evaluate(current, scope, now)
}

export async function runPrognosticMonitor(now = new Date()): Promise<string> {
    await dbConnect()
    const stale = new Date(now.getTime() - PUBLICATIONS_EVERY_MS)
    const due = await PrognosticMonitor.find({ state: "active", $and: [free(now), { $or: [{ nextAt: { $lte: now } }, { publicationsReadAt: null }, { publicationsReadAt: { $lte: stale } }] }] })
        .select({ _id: 1 })
        .sort({ nextAt: 1 })
        .limit(MONITORS_PER_TICK)
        .lean<Pick<IPrognosticMonitor, "_id">[]>()
    const results: Record<Result | "failed", number> = { idle: 0, waiting: 0, started: 0, failed: 0 }
    for (const { _id } of due) {
        const monitor = await claim(_id, now)
        if (!monitor) continue
        try {
            results[await telemetry.measure("prognostic.monitor.check", () => visit(monitor, now))]++
        } catch (error) {
            results.failed++
            log.error({ ...errorForLog(error), epicId: _id }, "[prognostic] falha ao conferir o épico acompanhado")
            await patch(monitor, { nextAt: new Date(now.getTime() + RETRY_SLOTS_MS), publicationsReadAt: now })
            await countDay(now, { checks: 1, failures: 1 })
        } finally {
            await PrognosticMonitor.updateOne({ _id, claimToken: monitor.claimToken }, { $set: { claimToken: null, claimedUntil: null } })
        }
    }
    return `${results.started} análise(s) iniciada(s), ${results.waiting} em espera, ${results.idle} sem mudança, ${results.failed} falha(s)`
}
