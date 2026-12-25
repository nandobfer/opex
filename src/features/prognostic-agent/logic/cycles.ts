import type { ComparisonResult, RunStatus, RunTrigger } from "../constants"
import type { CycleDto, FindingComparisonDto, RunCostDto } from "../types"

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
    durationMs: number | null
    cost: RunCostDto
    comparisons: readonly FindingComparisonDto[]
}

export interface CycleProposal {
    /** Análise da qual a tarefa nasceu ou que sustenta a proposta. */
    runId: string
    status: "open" | "converting" | "accepted" | "discarded"
    task: CycleDto["tasks"][number] | null
}

/** Reavaliações por análise de origem. A última de cada achado é a que vale; `runs` vem da mais antiga para a mais nova. */
export function comparisonsByRun<T extends Pick<FindingComparisonDto, "key" | "runId">>(runs: readonly { comparisons?: readonly T[] }[]): Map<string, T[]> {
    const latest = new Map(runs.flatMap(({ comparisons = [] }) => comparisons.map((item) => [item.key, item] as const)))
    return Map.groupBy(latest.values(), ({ runId }) => runId)
}

export function countResults(comparisons: readonly { result: ComparisonResult }[]): Partial<Record<ComparisonResult, number>> {
    const counts: Partial<Record<ComparisonResult, number>> = {}
    for (const { result } of comparisons) counts[result] = (counts[result] ?? 0) + 1
    return counts
}

/** Entregue ou cancelada: não há mais o que esperar dela. */
export const taskSettled = ({ delivered, cancelled }: { delivered: boolean; cancelled: boolean }) => delivered || cancelled

export function cyclesOf(runs: readonly CycleRun[], proposals: readonly CycleProposal[]): CycleDto[] {
    const completed = runs.filter(({ status }) => status === "completed").sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    const compared = comparisonsByRun(completed)
    return completed.map((run, index) => {
        const next = completed[index + 1] ?? null
        const own = proposals.filter(({ runId }) => runId === run.id)
        const tasks = own.flatMap(({ task }) => task ?? [])
        const openProposals = own.filter(({ status }) => status === "open" || status === "converting").length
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
            comparisons: compared.get(run.id) ?? [],
            settled: next !== null && openProposals === 0 && tasks.every(taskSettled),
            durationMs: run.durationMs,
            cost: run.cost,
        }
    })
}
