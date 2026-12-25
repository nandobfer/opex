import type { RunStatus, RunTrigger } from "../constants"
import type { CycleDto, FindingComparisonDto } from "../types"

/**
 * Ciclos de evolução, derivados: cada análise concluída abre um, com as tarefas aprovadas dela, e a próxima concluída o encerra.
 * Não há registro próprio, então não há dois lugares para divergir.
 */

export interface CycleRun {
    id: string
    status: RunStatus
    trigger: RunTrigger
    window: { from: string; to: string }
    findings: number
    createdAt: string
    finishedAt: string | null
    durationMs: number | null
    costUsd: number | null
    comparisons: readonly FindingComparisonDto[]
}

export interface CycleProposal {
    /** Análise da qual a tarefa nasceu ou que sustenta a proposta. */
    runId: string
    status: "open" | "converting" | "accepted" | "discarded"
    task: CycleDto["tasks"][number] | null
}

export function cyclesOf(runs: readonly CycleRun[], proposals: readonly CycleProposal[]): CycleDto[] {
    const completed = runs.filter(({ status }) => status === "completed").sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    const compared = completed.flatMap((run) => run.comparisons)
    return completed.map((run, index) => {
        const next = completed[index + 1] ?? null
        const own = proposals.filter(({ runId }) => runId === run.id)
        const tasks = own.flatMap(({ task }) => (task ? [task] : []))
        const openProposals = own.filter(({ status }) => status === "open" || status === "converting").length
        // A última reavaliação de cada achado é a que vale.
        const comparisons = [...new Map(compared.filter(({ runId }) => runId === run.id).map((item) => [item.key, item])).values()]
        return {
            number: index + 1,
            runId: run.id,
            trigger: run.trigger,
            startedAt: run.createdAt,
            window: run.window,
            findings: run.findings,
            tasks,
            openProposals,
            nextRunId: next?.id ?? null,
            endedAt: next ? next.createdAt : null,
            comparisons,
            settled: next !== null && openProposals === 0 && tasks.every(({ delivered }) => delivered),
            durationMs: run.durationMs,
            costUsd: run.costUsd,
        }
    })
}
