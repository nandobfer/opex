import { MIN_SAMPLE_COMPARE } from "@/features/observability/constants"
import { MIN_HOURS_ON_AIR, type ComparisonResult, type RunStatus, type RunTrigger } from "../constants"
import type { CycleDto, EvidenceCheckDto, FindingComparisonDto, MeasureComparisonDto, RunCostDto } from "../types"
import { covered } from "./precheck"

/**
 * Ciclos de evolução, derivados: cada análise concluída abre um, com as tarefas aprovadas dela, e a primeira que
 * mediu as correções entregues o encerra; sem correção, a seguinte. Não há registro próprio, então não há dois lugares para divergir.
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
    checks: readonly Pick<EvidenceCheckDto, "taskId" | "ready">[]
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

interface Evaluation {
    checks?: readonly Pick<EvidenceCheckDto, "taskId" | "ready">[]
    comparisons?: readonly (Pick<FindingComparisonDto, "runId"> & { measures: readonly Pick<MeasureComparisonDto, "metric" | "after" | "corrections">[] })[]
}

/** Leitura feita depois da correção com tempo no ar, coleta e medições suficientes: o mesmo mínimo de qualquer avaliação. */
const measured = ({ metric, after }: Pick<MeasureComparisonDto, "metric" | "after">) =>
    after !== null && (after.hours ?? 0) >= MIN_HOURS_ON_AIR && covered(after.coverage) && (metric === "error_rate" ? after.attempts : after.count) >= MIN_SAMPLE_COMPARE

/**
 * A análise mediu esta correção do ciclo depois de publicada? Tempo no ar sem medição não conta: faltou uso ou coleta. A medição de
 * outra correção do mesmo achado também não, se esta já tinha saído do ar.
 */
function evaluated({ checks = [], comparisons = [] }: Evaluation, cycleRunId: string, taskId: string): boolean {
    const compared = comparisons.some(({ runId, measures }) => runId === cycleRunId && measures.some((measure) => measure.corrections?.includes(taskId) && measured(measure)))
    return compared || checks.some((check) => check.taskId === taskId && check.ready)
}

/** Análise que encerra o ciclo, entre as concluídas depois dele. Uma que terminou sem medir as correções não o encerra. */
export function endOf<T extends Evaluation>(cycleRunId: string, later: readonly T[], tasks: readonly { id: string; delivered: boolean; cancelled: boolean }[]): T | null {
    if (!tasks.every(taskSettled)) return null
    const waiting = new Set(tasks.filter(({ cancelled }) => !cancelled).map(({ id }) => id))
    return later.find((run) => {
        for (const id of waiting) if (evaluated(run, cycleRunId, id)) waiting.delete(id)
        return waiting.size === 0
    }) ?? null
}

export function cyclesOf(runs: readonly CycleRun[], proposals: readonly CycleProposal[]): CycleDto[] {
    const completed = runs.filter(({ status }) => status === "completed").sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    const compared = comparisonsByRun(completed)
    return completed.map((run, index) => {
        const own = proposals.filter(({ runId }) => runId === run.id)
        const tasks = own.flatMap(({ task }) => task ?? [])
        const next = endOf(run.id, completed.slice(index + 1), tasks)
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
            settled: next !== null && openProposals === 0,
            durationMs: run.durationMs,
            cost: run.cost,
        }
    })
}
