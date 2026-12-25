import type { GraphAnalysisDto, GraphCycleDto, GraphEvolutionDto } from "@/features/epics/graph/types"
import { PrognosticProposal, PrognosticRun, type IPrognosticProposal, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { ACTIVE_STATUSES } from "../constants"
import { comparisonsByRun, countResults, endOf } from "../logic/cycles"
import { currentText, sourceOf } from "../logic/proposals"
import { worstSeverity } from "../logic/task-draft"
import { loadCycleTasks, proposalRunId } from "./cycles"

/** Análises e propostas que o grafo do épico mostra (OPE-278). */

type Row = Pick<IPrognosticRun, "_id" | "status" | "stage" | "message" | "config" | "window" | "scope" | "checks" | "report" | "proposals" | "createdAt" | "finishedAt">

const FIELDS = { status: 1, stage: 1, message: 1, "config.settings.engine": 1, "config.modelLabel": 1, window: 1, "scope.whole": 1, "scope.deliveries.taskId": 1, "checks.taskId": 1, "report.findings.id": 1, "report.findings.severity": 1, "proposals.fingerprint": 1, createdAt: 1, finishedAt: 1 } as const

const iso = (date: Date) => new Date(date).toISOString()
export const analysisKey = (runId: string) => `analysis:${runId}`

function toAnalysis(run: Row, children: ReadonlySet<string>): GraphAnalysisDto {
    const id = String(run._id)
    const finished = run.status === "completed"
    const checked = new Set((run.checks ?? []).map(({ taskId }) => taskId))
    const chosen = run.scope.deliveries.map(({ taskId }) => taskId).filter((taskId) => children.has(taskId))
    return {
        key: analysisKey(id),
        id,
        status: run.status,
        stage: run.stage,
        message: run.message,
        engine: run.config.settings.engine,
        modelLabel: run.config.modelLabel,
        window: { from: iso(run.window.from), to: iso(run.window.to) },
        whole: run.scope.whole,
        taskIds: chosen.filter((taskId) => checked.has(taskId)),
        uncheckedIds: chosen.filter((taskId) => !checked.has(taskId)),
        findings: finished ? (run.report?.findings.length ?? 0) : null,
        proposals: finished ? run.proposals.length : null,
        createdAt: iso(run.createdAt),
        finishedAt: run.finishedAt ? iso(run.finishedAt) : null,
    }
}

/** A análise em curso, a última encerrada e as que têm proposta à espera ou tarefa no épico; as demais ficam no histórico. */
export async function loadEvolution(epicId: string, childIds: readonly string[]): Promise<GraphEvolutionDto> {
    const children = new Set(childIds)
    const [active, latest, saved, completed] = await Promise.all([
        PrognosticRun.find({ activeEpicId: epicId }).select({ _id: 1 }).lean<Pick<IPrognosticRun, "_id">[]>(),
        PrognosticRun.findOne({ epicId, status: { $nin: [...ACTIVE_STATUSES] } }).sort({ createdAt: -1 }).select({ _id: 1 }).lean<Pick<IPrognosticRun, "_id"> | null>(),
        PrognosticProposal.find({ epicId, status: { $in: ["open", "converting", "accepted"] } }).sort({ createdAt: 1, _id: 1 }).lean<IPrognosticProposal[]>(),
        PrognosticRun.find({ epicId, status: "completed" }).select({ "checks.taskId": 1, "checks.ready": 1, "comparisons.measures.metric": 1, "comparisons.measures.after": 1, "comparisons.measures.corrections": 1, "comparisons.key": 1, "comparisons.runId": 1, "comparisons.result": 1 }).sort({ createdAt: 1 }).lean<Pick<IPrognosticRun, "_id" | "checks" | "comparisons">[]>(),
    ])
    const originated = saved.filter(({ createdTaskId }) => createdTaskId && children.has(createdTaskId))
    const pending = saved.filter((proposal) => proposal.status !== "accepted" && !originated.includes(proposal))
    const ids = [...new Set([...active, ...(latest ? [latest] : [])].map(({ _id }) => String(_id)).concat([...pending, ...originated].map(proposalRunId)))]
    const runs = ids.length ? await PrognosticRun.find({ _id: { $in: ids } }).select(FIELDS).sort({ createdAt: 1 }).lean<Row[]>() : []
    const compared = comparisonsByRun(completed)
    const tasks = await loadCycleTasks(saved)
    const tasksOf = (runId: string) => saved.flatMap((proposal) => (proposalRunId(proposal) === runId ? (tasks.get(proposal.createdTaskId ?? "") ?? []) : []))
    const cycles = completed.flatMap(({ _id }, index): GraphCycleDto[] => {
        const id = String(_id)
        return ids.includes(id) ? [{ key: `cycle:${id}`, number: index + 1, analysisKey: analysisKey(id), superseded: endOf(id, completed.slice(index + 1), tasksOf(id)) !== null, results: countResults(compared.get(id) ?? []) }] : []
    })
    const byId = new Map(runs.map((run) => [String(run._id), run]))
    return {
        cycles,
        analyses: runs.map((run) => toAnalysis(run, children)),
        proposals: pending.flatMap((proposal) => {
            const run = byId.get(proposalRunId(proposal))
            if (!run) return []
            const { findings } = sourceOf(proposal)
            const cited = (run.report?.findings ?? []).filter(({ id }) => findings.includes(id))
            const { title, type } = currentText(proposal)
            const id = String(proposal._id)
            return [{ key: `proposal:${id}`, id, analysisKey: analysisKey(String(run._id)), status: proposal.status, title, type, severity: cited.length ? worstSeverity(cited) : null, code: proposal.code, operationKey: proposal.operationKey ?? null, createdTaskId: proposal.createdTaskId ?? null, edited: Boolean(proposal.edit) }]
        }),
        origins: originated.flatMap((proposal) => (byId.has(proposalRunId(proposal)) ? [{ taskId: proposal.createdTaskId!, analysisKey: analysisKey(proposalRunId(proposal)), proposalId: String(proposal._id), findings: proposal.origin?.findings.length ?? 0, operationKey: proposal.status === "converting" ? (proposal.operationKey ?? null) : null }] : [])),
    }
}
