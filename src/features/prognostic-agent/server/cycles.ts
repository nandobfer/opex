import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { Epic } from "@/lib/db/models/Epic"
import { PrognosticProposal, PrognosticRun, type IPrognosticProposal, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { taskKey } from "@/features/epics/keys"
import { loadNodeStates } from "@/features/epics/server/states"
import { cyclesOf } from "../logic/cycles"
import { sourceOf } from "../logic/proposals"
import type { CycleDto } from "../types"

/** Ciclos de evolução de um épico, montados na leitura a partir das análises e das tarefas aprovadas. */

type Row = Pick<IPrognosticRun, "_id" | "status" | "trigger" | "window" | "report" | "checks" | "comparisons" | "cost" | "createdAt" | "startedAt" | "finishedAt">

const iso = (date: Date) => new Date(date).toISOString()

/** A análise de onde a tarefa nasceu; sem tarefa ainda, a que sustenta a proposta. */
export const proposalRunId = (proposal: IPrognosticProposal): string => proposal.origin?.runId ?? sourceOf(proposal).runId

/** Tarefas criadas pelas propostas, pelo id. */
export async function loadCycleTasks(proposals: readonly Pick<IPrognosticProposal, "createdTaskId">[]): Promise<Map<string, CycleDto["tasks"][number]>> {
    const ids = proposals.flatMap(({ createdTaskId }) => createdTaskId ?? [])
    if (ids.length === 0) return new Map()
    const states = await loadNodeStates(ids.map(taskKey))
    return new Map(
        ids.flatMap((id) => {
            const state = states.get(taskKey(id))
            return state?.task ? [[id, { id, code: state.task.code, title: state.task.title, delivered: state.proof.delivered, cancelled: state.cancelled }] as const] : []
        }),
    )
}

export async function listCycles(epicId: string): Promise<CycleDto[]> {
    await dbConnect()
    if (!(await Epic.exists({ taskId: epicId }))) throw new DomainError(404, "Épico não encontrado", "EPIC_NOT_FOUND")
    const [runs, proposals] = await Promise.all([
        PrognosticRun.find({ epicId, status: "completed" }).select({ status: 1, trigger: 1, window: 1, "report.findings.id": 1, "checks.taskId": 1, "checks.hoursOnAir": 1, comparisons: 1, cost: 1, createdAt: 1, startedAt: 1, finishedAt: 1 }).sort({ createdAt: 1 }).lean<Row[]>(),
        PrognosticProposal.find({ epicId }).sort({ createdAt: 1, _id: 1 }).lean<IPrognosticProposal[]>(),
    ])
    const tasks = await loadCycleTasks(proposals)
    return cyclesOf(
        runs.map((run) => ({
            id: String(run._id),
            status: run.status,
            trigger: run.trigger?.kind ?? "manual",
            window: { from: iso(run.window.from), to: iso(run.window.to) },
            findings: run.report?.findings.length ?? 0,
            createdAt: iso(run.createdAt),
            durationMs: run.finishedAt ? new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime() : null,
            cost: run.cost,
            checks: run.checks ?? [],
            comparisons: run.comparisons ?? [],
        })),
        proposals.map((proposal) => ({ runId: proposalRunId(proposal), status: proposal.status, task: tasks.get(proposal.createdTaskId ?? "") ?? null })),
    )
}
