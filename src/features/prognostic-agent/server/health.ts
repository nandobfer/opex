import { dbConnect } from "@/lib/db"
import { PrognosticHealth, PrognosticProposal, PrognosticRun, type IPrognosticHealth, type IPrognosticProposal, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { ACTIVE_STATUSES } from "../constants"
import { expiredState } from "../format"
import { currentHealth } from "../logic/health"
import { lastPublication } from "../logic/lineage"
import { worstSeverity } from "../logic/task-draft"
import type { DeliveryHealthDto, EpicHealthDto, FindingDto } from "../types"
import { listFacts } from "./fact-store"
import { createdTasks, evidenceOf, toProposal } from "./proposals"
import { loadEpicRef, loadEpicScope, loadLineage } from "./scope"

const iso = (date: Date) => new Date(date).toISOString()
const windowOf = ({ from, to }: IPrognosticRun["window"]) => ({ from: iso(from), to: iso(to) })

type Evidence = Pick<IPrognosticRun, "_id" | "checks" | "report">

/** Cobertura e confiança em que o último resultado da entrega se apoia. */
function baseOf(run: Evidence | undefined, taskId: string): Pick<EpicHealthDto, "coverage" | "confidence"> {
    const findings: Pick<FindingDto, "taskId" | "severity" | "confidence">[] = (run?.report?.findings ?? []).filter((finding) => finding.taskId === taskId)
    return {
        coverage: run?.checks.find((check) => check.taskId === taskId)?.coverage ?? null,
        confidence: findings.find(({ severity }) => severity === worstSeverity(findings))?.confidence ?? null,
    }
}

/** Saúde atual de cada entrega: último resultado válido, última tentativa e publicações mais novas que ele. */
export async function getEpicHealth(epicId: string, now = Date.now()): Promise<EpicHealthDto[]> {
    await dbConnect()
    const [{ deliveries }, saved, lineage] = await Promise.all([loadEpicScope(epicId, null), PrognosticHealth.find({ epicId }).lean<IPrognosticHealth[]>(), loadLineage(), loadEpicRef(epicId)])
    const publications = new Map(deliveries.map(({ taskId, lastPublishedAt }) => [taskId, lastPublishedAt]))
    const byTask = new Map(saved.map((item) => [item.taskId, item]))
    const runIds = [...new Set(saved.flatMap(({ result }) => result?.runId ?? []))]
    const runs = runIds.length ? await PrognosticRun.find({ _id: { $in: runIds } }).select({ "checks.taskId": 1, "checks.coverage": 1, "report.findings.taskId": 1, "report.findings.severity": 1, "report.findings.confidence": 1 }).lean<Evidence[]>() : []
    const byRun = new Map(runs.map((run) => [String(run._id), run]))
    return deliveries.map(({ taskId, code, title, publishedAt }) => {
        const { result, lastAttempt } = byTask.get(taskId) ?? { result: null, lastAttempt: null }
        const health = currentHealth(
            {
                taskId,
                code,
                title,
                published: publishedAt !== null,
                // A publicação de uma correção também pede a reavaliação da entrega que a originou.
                lastPublishedAt: lastPublication(taskId, publications, lineage),
                result: result && { ...result, at: iso(result.at), windowTo: iso(result.windowTo) },
                lastAttempt: lastAttempt && { ...lastAttempt, at: iso(lastAttempt.at) },
            },
            now,
        )
        return { ...health, ...baseOf(result ? byRun.get(result.runId) : undefined, taskId) }
    })
}

const HISTORY_LIMIT = 20
type HistoryRow = Pick<IPrognosticRun, "_id" | "status" | "message" | "window" | "health" | "checks" | "createdAt" | "finishedAt">
type SourceRow = Pick<IPrognosticRun, "_id" | "window" | "report" | "createdAt" | "finishedAt">

/**
 * Aba Saúde (OPE-278). Com o id da tarefa principal vem o que as análises atribuíram só ao épico: um achado sem vínculo comprovado
 * nunca aparece numa entrega.
 */
export async function getDeliveryHealth(epicId: string, taskId: string, now = Date.now()): Promise<DeliveryHealthDto> {
    const root = taskId === epicId
    const target = root ? null : taskId
    const all = await getEpicHealth(epicId, now)
    const health = all.find((item) => item.taskId === taskId) ?? null
    const examined = root ? { epicId } : { epicId, "scope.deliveries.taskId": taskId }
    const [source, rows, saved] = await Promise.all([
        // Os achados são os do resultado em vigor, mesmo fora do histórico mostrado; sem ele, os da análise concluída mais recente.
        PrognosticRun.findOne(health?.result ? { _id: health.result.runId, epicId } : { ...examined, status: "completed" })
            .sort({ createdAt: -1 })
            .select({ window: 1, report: 1, createdAt: 1, finishedAt: 1 })
            .lean<SourceRow | null>(),
        PrognosticRun.find({ ...examined, status: { $nin: [...ACTIVE_STATUSES] } })
            .select({ status: 1, message: 1, window: 1, health: 1, checks: 1, createdAt: 1, finishedAt: 1 })
            .sort({ createdAt: -1 })
            .limit(HISTORY_LIMIT)
            .lean<HistoryRow[]>(),
        PrognosticProposal.find({ epicId, taskId: target }).sort({ createdAt: -1 }).lean<IPrognosticProposal[]>(),
    ])
    const facts = source ? await listFacts(String(source._id)) : []
    const byId = new Map(facts.map((fact) => [fact.id, fact]))
    const findings = (source?.report?.findings ?? []).filter((finding) => finding.taskId === target).map((finding) => ({ finding, facts: evidenceOf(finding, byId) }))
    const indicators = facts.filter((fact) => fact.taskId === target)
    const shown = [...new Map([...indicators, ...findings.flatMap((item) => item.facts)].map((fact) => [fact.id, fact])).values()]
    const tasks = await createdTasks(saved)
    return {
        health,
        source: source && { runId: String(source._id), window: windowOf(source.window), at: iso(source.finishedAt ?? source.createdAt) },
        findings,
        indicators,
        missing: rows[0]?.checks.find((check) => check.taskId === target)?.missing ?? [],
        history: rows.map((run) => {
            const decision = run.health.find((item) => item.taskId === taskId)
            return { runId: String(run._id), status: run.status, state: decision?.state ?? null, reason: decision?.reason || run.message || "", window: windowOf(run.window), at: iso(run.finishedAt ?? run.createdAt) }
        }),
        proposals: saved.map((proposal) => toProposal(proposal, tasks)),
        expiredFacts: Object.fromEntries(
            shown.flatMap((fact) => {
                const state = expiredState(fact, now)
                return state ? [[fact.id, state] as const] : []
            }),
        ),
    }
}
