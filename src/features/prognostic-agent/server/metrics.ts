import { eachBucketLabel, pct, valueSeries } from "@/features/agent-metrics/logic/common"
import { kpi, type MetricsContext } from "@/features/agent-metrics/server/context"
import type { AgentMetricsPart } from "@/features/agent-metrics/types"
import { dbConnect } from "@/lib/db"
import { PrognosticProposal, PrognosticRun, type IPrognosticProposal, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { CATEGORY_LABELS, FINDING_CATEGORIES, RUN_STAGES, RUN_STATUS_LABELS, STAGE_LABELS, type FindingCategory, type RunStatus } from "../constants"
import { sourceOf } from "../logic/proposals"
import { monitorMetrics } from "../monitor/server/metrics"

type Row = Pick<IPrognosticRun, "status" | "stage" | "checks" | "report" | "proposals" | "startedAt" | "finishedAt" | "cost" | "comparisons">

/** Fins sem resultado, separados: cada um pede uma ação diferente. */
const UNFINISHED = ["failed", "interrupted", "cancelled"] as const satisfies readonly RunStatus[]

/** Propostas decididas no período, com as categorias dos achados que as originaram. */
async function loadDecisions({ from, to }: MetricsContext["range"]): Promise<{ accepted: boolean; categories: FindingCategory[] }[]> {
    const proposals = await PrognosticProposal.find({ status: { $in: ["accepted", "discarded"] }, "decision.at": { $gte: from, $lte: to } }).lean<IPrognosticProposal[]>()
    if (!proposals.length) return []
    const sources = proposals.map((proposal) => proposal.origin ?? sourceOf(proposal))
    const runs = await PrognosticRun.find({ _id: { $in: [...new Set(sources.map(({ runId }) => runId))] } }).select({ "report.findings.id": 1, "report.findings.category": 1 }).lean<Pick<IPrognosticRun, "_id" | "report">[]>()
    const reports = new Map(runs.map((run) => [String(run._id), run.report?.findings ?? []]))
    return proposals.map(({ status }, index) => {
        const { runId, findings } = sources[index]!
        return { accepted: status === "accepted", categories: [...new Set((reports.get(runId) ?? []).filter(({ id }) => findings.includes(id)).map(({ category }) => category))] }
    })
}

/** Visão geral do Agente Prognóstico: análises encerradas no período. */
export async function prognosticMetrics(ctx: MetricsContext): Promise<AgentMetricsPart> {
    await dbConnect()
    const rows = await PrognosticRun.find({ finishedAt: { $gte: ctx.range.from, $lte: ctx.range.to } }).select({ status: 1, stage: 1, "checks.taskId": 1, "checks.ready": 1, "report.findings.category": 1, "proposals.fingerprint": 1, startedAt: 1, finishedAt: 1, "cost.effectiveUsd": 1, "comparisons.result": 1 }).lean<Row[]>()
    const [decisions, monitor] = await Promise.all([loadDecisions(ctx.range), monitorMetrics(ctx.range, rows)])
    const accepted = decisions.filter((decision) => decision.accepted).length
    const count = (...statuses: RunStatus[]) => rows.filter(({ status }) => statuses.includes(status)).length
    const completed = rows.filter(({ status }) => status === "completed").map(({ report, proposals, finishedAt }) => ({ at: new Date(finishedAt!).getTime(), findings: report?.findings ?? [], proposals: proposals?.length ?? 0 }))
    const findings = completed.flatMap((run) => run.findings)
    const proposals = completed.reduce((sum, run) => sum + run.proposals, 0)
    // Entregas conferidas na coleta; a linha do próprio épico não tem tarefa.
    const checked = rows.flatMap(({ checks }) => (checks ?? []).filter(({ taskId }) => taskId !== null))
    const ready = checked.filter((check) => check.ready).length
    return {
        // Só conferências automáticas também contam: sem elas, um épico em espera pareceria parado.
        baseCount: rows.length || monitor.checks,
        baseLabel: `${rows.length} ${rows.length === 1 ? "análise" : "análises"}`,
        emptyReason: "Nenhuma análise encerrada nem conferência automática no período.",
        kpis: [
            kpi("analyses", "Análises", rows.length, "count", "Encerradas no período, com qualquer resultado"),
            kpi("completed", "Concluídas", completed.length, "count", "Chegaram a um relatório validado"),
            kpi("noEvidence", "Sem evidência suficiente", count("no_evidence"), "count", "Pararam antes de usar IA por falta de dados"),
            kpi("evidence", "Entregas com evidência suficiente", pct(ready, checked.length), "percent", `${ready} de ${checked.length} entregas conferidas na coleta`),
            kpi("failed", "Falhas", count("failed"), "count", "Motor, limite, isolamento ou relatório inválido"),
            kpi("interrupted", "Interrompidas", count("interrupted"), "count", "O servidor parou durante a análise"),
            kpi("findings", "Achados", findings.length, "count", "Achados validados das análises concluídas"),
            kpi("proposals", "Propostas", proposals, "count", "Propostas validadas das análises concluídas"),
            kpi("approval", "Propostas aprovadas", pct(accepted, decisions.length), "percent", `${accepted} de ${decisions.length} propostas decididas no período`),
            ...monitor.kpis,
        ],
        lines: [
            {
                id: "results",
                title: "Achados e propostas ao longo do tempo",
                description: `Soma das análises concluídas ${eachBucketLabel(ctx.mode)}.`,
                format: "count",
                sampleLabel: "análises concluídas",
                series: [
                    { key: "findings", label: "Achados", defaultSelected: true },
                    { key: "proposals", label: "Propostas", defaultSelected: true },
                ],
                points: valueSeries(
                    completed.map((run) => ({ at: run.at, values: { findings: run.findings.length, proposals: run.proposals } })),
                    ["findings", "proposals"] as const,
                    ctx.bucket,
                ),
            },
        ],
        bars: [
            {
                id: "terminalStage",
                title: "Onde as análises pararam",
                description: "Análises sem resultado, pela etapa em que terminaram.",
                format: "count",
                items: UNFINISHED.flatMap((status) => RUN_STAGES.map((stage) => ({ key: `${status}:${stage}`, label: `${RUN_STATUS_LABELS[status]} · ${STAGE_LABELS[stage]}`, value: rows.filter((row) => row.status === status && row.stage === stage).length }))).filter(({ value }) => value > 0),
            },
            {
                id: "categories",
                title: "Achados por categoria",
                description: "Achados validados no período.",
                format: "count",
                items: FINDING_CATEGORIES.map((category) => ({ key: category, label: CATEGORY_LABELS[category], value: findings.filter((finding) => finding.category === category).length })).filter(({ value }) => value > 0),
            },
            {
                id: "approval",
                title: "Aprovação por categoria",
                description: "Parte aprovada das propostas decididas no período; o restante foi descartado. Uma proposta conta em cada categoria dos achados que a originaram.",
                format: "percent",
                items: FINDING_CATEGORIES.flatMap((category) => {
                    const own = decisions.filter(({ categories }) => categories.includes(category))
                    const approved = own.filter((decision) => decision.accepted).length
                    return own.length ? [{ key: category, label: `${CATEGORY_LABELS[category]} (${approved} de ${own.length})`, value: pct(approved, own.length)! }] : []
                }),
            },
            ...monitor.bars,
        ],
        notices: [],
    }
}
