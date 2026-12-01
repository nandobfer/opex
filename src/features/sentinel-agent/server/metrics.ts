import type { AgentMetricsPart } from "@/features/agent-metrics/types"
import { eachBucketLabel, mergeLineSeries, percentSeries } from "@/features/agent-metrics/logic/common"
import { kpi, loadTasks, matchesFilters, type MetricsContext } from "@/features/agent-metrics/server/context"
import { summarizeSentinel } from "../metrics"
import { decisionCounts, deviationCounts } from "../progress"
import { SentinelReview, SentinelTriage, sentinelDb } from "./models"

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** Visão geral do Agente Sentinela (OPE-232): triagens e conferências do período, com os filtros de cliente e repositório. */
export async function sentinelMetrics(ctx: MetricsContext): Promise<AgentMetricsPart> {
    await sentinelDb()
    const range = { $gte: ctx.range.from, $lte: ctx.range.to }
    const [triageDocs, reviewDocs] = await Promise.all([
        SentinelTriage.find({ state: { $ne: "running" }, finishedAt: range }).select({ taskId: 1, state: 1, outcome: 1, items: 1, finishedAt: 1 }).lean(),
        SentinelReview.find({ state: { $ne: "running" }, finishedAt: range }).select({ taskId: 1, state: 1, outcome: 1, hunks: 1, finishedAt: 1 }).lean(),
    ])
    const tasks = await loadTasks([...triageDocs, ...reviewDocs].map((doc) => doc.taskId))
    const visible = (taskId: string) => {
        const task = tasks.get(taskId)
        return Boolean(task && !task.archived && matchesFilters(ctx, task))
    }
    const triages = triageDocs.filter((doc) => visible(doc.taskId)).map((doc) => ({ at: new Date(doc.finishedAt!).getTime(), ok: doc.state === "done", autoApproved: doc.outcome === "auto-approved", items: doc.items ?? [] }))
    const reviews = reviewDocs.filter((doc) => visible(doc.taskId)).map((doc) => ({ at: new Date(doc.finishedAt!).getTime(), ok: doc.state === "done", blocked: ["blocked", "approved", "replanned"].includes(doc.outcome ?? ""), hunks: doc.hunks ?? [] }))
    const summary = summarizeSentinel(triages, reviews)
    const base = summary.triages + summary.reviews
    return {
        baseCount: base,
        baseLabel: plural(base, "avaliação", "avaliações"),
        emptyReason: "Nenhuma triagem de plano nem conferência de desvios no período com estes filtros.",
        kpis: [
            kpi("triages", "Triagens de plano", summary.triages, "count", "Planos avaliados no período"),
            kpi("decisionsPerPlan", "Decisões por plano", summary.decisionsPerPlan, "decimal", "Média das triagens concluídas"),
            kpi("withDecisions", "% de planos com decisão", summary.plansWithDecisions, "percent", "Triagens com ao menos uma decisão do dono"),
            kpi("autoApproved", "Aprovações automáticas", summary.autoApproved, "count", "Planos sem decisão que seguiram sozinhos"),
            kpi("deviations", "Desvios encontrados", summary.deviationsFound, "count", "Trechos do diff que o plano aprovado não previa"),
            kpi("kept", "% de desvios mantidos", summary.deviationsKept, "percent", 'Desvios decididos como "Manter a mudança"'),
            kpi("failures", "Falhas", summary.failures, "count", "Avaliações que falharam (a mesa seguiu sem o Sentinela)"),
        ],
        lines: [
            {
                id: "percentages",
                title: "Métricas ao longo do tempo",
                description: `Porcentagem das avaliações concluídas ${eachBucketLabel(ctx.mode)}. Nos dias sem avaliações, a linha liga os pontos vizinhos.`,
                format: "percent",
                sampleLabel: "avaliações concluídas",
                series: [
                    { key: "withDecisions", label: "% de planos com decisão", defaultSelected: true },
                    { key: "autoApproved", label: "% de planos aprovados sozinhos", defaultSelected: true },
                    { key: "withDeviations", label: "% de implementações paradas por desvio", defaultSelected: true },
                ],
                points: mergeLineSeries(
                    percentSeries(
                        triages.filter((triage) => triage.ok).map((triage) => ({ at: triage.at, flags: { withDecisions: decisionCounts(triage.items).total > 0, autoApproved: triage.autoApproved } })),
                        ["withDecisions", "autoApproved"] as const,
                        ctx.bucket,
                    ),
                    percentSeries(
                        reviews.filter((review) => review.ok).map((review) => ({ at: review.at, flags: { withDeviations: review.blocked && deviationCounts(review.hunks).deviations > 0 } })),
                        ["withDeviations"] as const,
                        ctx.bucket,
                    ),
                ),
            },
        ],
        bars: [],
        notices: [],
    }
}
