import { eachBucketLabel, valueSeries } from "@/features/agent-metrics/logic/common"
import { kpi, type MetricsContext } from "@/features/agent-metrics/server/context"
import type { AgentMetricsPart } from "@/features/agent-metrics/types"
import { dbConnect } from "@/lib/db"
import { PrognosticRun, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { CATEGORY_LABELS, FINDING_CATEGORIES, type RunStatus } from "../constants"

type Row = Pick<IPrognosticRun, "status" | "report" | "proposals" | "finishedAt">

/** Visão geral do Agente Prognóstico: análises encerradas no período. */
export async function prognosticMetrics(ctx: MetricsContext): Promise<AgentMetricsPart> {
    await dbConnect()
    const rows = await PrognosticRun.find({ finishedAt: { $gte: ctx.range.from, $lte: ctx.range.to } }).select({ status: 1, "report.findings.category": 1, "proposals.fingerprint": 1, finishedAt: 1 }).lean<Row[]>()
    const count = (...statuses: RunStatus[]) => rows.filter(({ status }) => statuses.includes(status)).length
    const completed = rows.filter(({ status }) => status === "completed").map(({ report, proposals, finishedAt }) => ({ at: new Date(finishedAt!).getTime(), findings: report?.findings ?? [], proposals: proposals?.length ?? 0 }))
    const findings = completed.flatMap((run) => run.findings)
    const proposals = completed.reduce((sum, run) => sum + run.proposals, 0)
    return {
        baseCount: rows.length,
        baseLabel: `${rows.length} ${rows.length === 1 ? "análise" : "análises"}`,
        emptyReason: "Nenhuma análise encerrada no período.",
        kpis: [
            kpi("analyses", "Análises", rows.length, "count", "Encerradas no período, com qualquer resultado"),
            kpi("completed", "Concluídas", completed.length, "count", "Chegaram a um relatório validado"),
            kpi("noEvidence", "Sem evidência suficiente", count("no_evidence"), "count", "Pararam antes de usar IA por falta de dados"),
            kpi("notCompleted", "Falhas e interrupções", count("failed", "interrupted"), "count", "Não chegaram a um resultado"),
            kpi("findings", "Achados", findings.length, "count", "Achados validados das análises concluídas"),
            kpi("proposals", "Propostas", proposals, "count", "Propostas validadas das análises concluídas"),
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
                id: "categories",
                title: "Achados por categoria",
                description: "Achados validados no período.",
                format: "count",
                items: FINDING_CATEGORIES.map((category) => ({ key: category, label: CATEGORY_LABELS[category], value: findings.filter((finding) => finding.category === category).length })).filter(({ value }) => value > 0),
            },
        ],
        notices: [],
    }
}
