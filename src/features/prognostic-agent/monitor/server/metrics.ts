import { avg, sum } from "@/features/agent-metrics/logic/common"
import { kpi, type MetricsContext } from "@/features/agent-metrics/server/context"
import type { AgentMetricsPart } from "@/features/agent-metrics/types"
import type { IPrognosticRun } from "@/lib/db/models/Prognostic"
import { PrognosticMonitorDay, type IPrognosticMonitorDay } from "@/lib/db/models/PrognosticMonitor"
import { COMPARISON_LABELS, COMPARISON_RESULTS } from "../../constants"
import { WAIT_LABELS, WAIT_REASONS } from "../constants"
import { dayKey } from "./events"

type Row = Pick<IPrognosticRun, "status" | "startedAt" | "finishedAt" | "cost" | "comparisons">

/** Indicadores do acompanhamento contínuo: somas do período, sem identificar épico, tarefa ou análise. */
export async function monitorMetrics({ from, to }: MetricsContext["range"], rows: readonly Row[]): Promise<Required<Pick<AgentMetricsPart, "kpis" | "bars">> & { checks: number }> {
    const days = await PrognosticMonitorDay.find({ _id: { $gte: dayKey(from), $lte: dayKey(to) } }).lean<IPrognosticMonitorDay[]>()
    const checks = sum(days.map((day) => day.checks))
    const started = sum(days.map((day) => day.started))
    const waits = WAIT_REASONS.map((reason) => ({ key: reason, label: WAIT_LABELS[reason], value: sum(days.map((day) => day.waits?.[reason])) })).filter(({ value }) => value > 0)
    const completed = rows.filter(({ status }) => status === "completed")
    const costs = completed.flatMap(({ cost }) => (typeof cost?.effectiveUsd === "number" ? [cost.effectiveUsd] : []))
    const minutes = completed.flatMap(({ startedAt, finishedAt }) => (startedAt && finishedAt ? [(new Date(finishedAt).getTime() - new Date(startedAt).getTime()) / 60_000] : []))
    const comparisons = completed.flatMap((run) => run.comparisons ?? [])
    const results = COMPARISON_RESULTS.map((result) => ({ key: result, label: COMPARISON_LABELS[result], value: comparisons.filter((comparison) => comparison.result === result).length }))
    const of = (key: (typeof COMPARISON_RESULTS)[number]) => results.find((item) => item.key === key)!.value
    return {
        checks,
        kpis: [
            kpi("monitorChecks", "Conferências automáticas", checks, "count", `${started} viraram análise; as demais não usaram IA`),
            kpi("monitorSaved", "Análises evitadas", sum(waits.map(({ value }) => value)), "count", "Conferências que terminaram em espera, sem gastar com IA"),
            kpi("monitorFailures", "Falhas de agendamento", sum(days.map((day) => day.failures)), "count", "Erros da própria rotina, sem relação com o motor"),
            kpi("cycleCost", "Custo médio por ciclo", avg(costs), "usd", `${costs.length} de ${completed.length} análises concluídas com custo conhecido`),
            kpi("cycleDuration", "Duração média por ciclo", avg(minutes), "duration", "Do início ao fim da análise concluída"),
            kpi("resolved", "Correções confirmadas", of("resolved"), "count", "Achados que voltaram ao nível anterior ao problema"),
            kpi("regressions", "Regressões", of("regression"), "count", "Achados que pioraram ou voltaram depois da correção"),
        ],
        bars: [
            { id: "waits", title: "Por que o acompanhamento esperou", description: "Conferências automáticas que não criaram análise, pelo motivo.", format: "count", items: waits },
            { id: "comparisons", title: "Resultado das correções", description: "Achados reavaliados depois da publicação da correção.", format: "count", items: results.filter(({ value }) => value > 0) },
        ],
    }
}
