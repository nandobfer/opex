import type { AgentId } from "../catalog"
import type { AgentMetricsQuery } from "../period"
import type { AgentMetricsDto, AgentMetricsPart } from "../types"
import { finalizeLineChart, runKpis, type RunKpiId } from "../logic/common"
import { styleBarChart, styleLineChart } from "../series-style"
import { adversarialMetrics, architectMetrics, budgetMetrics, catalogMetrics, conversationMetrics, mentorMetrics, routineMetrics, refinerMetrics, reviewerMetrics } from "./agents"
import { cacheTotalsOf, createMetricsContext, filterOptions, iso, lastUsedAt, runTotalsOf, usageOf, type MetricsContext } from "./context"
import { developerMetrics } from "./developer"
import { ensureFreshRuns } from "./usage-daily"
import { agentAvailability } from "./availability"
import { secretaryMetrics } from "@/features/secretary-agent/server/metrics"

const USAGE_UNITS: Record<AgentId, string> = {
    opex: "respostas",
    maddox: "respostas",
    orcamentista: "gerações",
    catalogador: "gerações",
    refinador: "turnos",
    desenvolvedor: "turnos",
    arquiteto: "versões de diagrama",
    sentinela: "avaliações",
    adversario: "rodadas",
    revisor: "revisões",
    mentor: "execuções",
    prognostico: "análises",
    rotineiros: "execuções",
    secretario: "mensagens",
}

/**
 * KPIs comuns das execuções que o agente já mostra com o mesmo significado (decisão do dono na
 * OPE-141: fica o KPI do agente, sem cartão repetido).
 */
export const RUN_KPIS_COVERED: Readonly<Partial<Record<AgentId, readonly RunKpiId[]>>> = {
    revisor: ["run-duration", "run-failures"],
    mentor: ["run-failures"],
    catalogador: ["run-failures"],
    prognostico: ["runs"],
    rotineiros: ["runs", "run-failures"],
}

const COMPUTE: Record<AgentId, (ctx: MetricsContext) => Promise<AgentMetricsPart>> = {
    opex: (ctx) => conversationMetrics(ctx, "opex"),
    maddox: (ctx) => conversationMetrics(ctx, "maddox"),
    orcamentista: budgetMetrics,
    catalogador: catalogMetrics,
    refinador: refinerMetrics,
    desenvolvedor: developerMetrics,
    arquiteto: architectMetrics,
    sentinela: async (ctx) => (await import("@/features/sentinel-agent/server/metrics")).sentinelMetrics(ctx),
    adversario: adversarialMetrics,
    revisor: reviewerMetrics,
    mentor: mentorMetrics,
    prognostico: async (ctx) => (await import("@/features/prognostic-agent/server/metrics")).prognosticMetrics(ctx),
    rotineiros: routineMetrics,
    secretario: secretaryMetrics,
}

/**
 * Visão geral de um agente (OPE-122): bloco comum (Último uso, Uso por data, opções dos filtros) e as
 * métricas próprias do agente, tudo calculado no servidor. Sincroniza antes as execuções recentes.
 */
export async function getAgentMetrics(agent: AgentId, query: AgentMetricsQuery, now: Date = new Date()): Promise<AgentMetricsDto> {
    await ensureFreshRuns(agent, now.getTime())
    const ctx = await createMetricsContext(agent, query, now)
    const [specific, usage, last, options, availability, totals, cache] = await Promise.all([COMPUTE[agent](ctx), usageOf(ctx), lastUsedAt(agent), filterOptions(), agentAvailability(agent), runTotalsOf(ctx), cacheTotalsOf(ctx)])
    return {
        agent,
        range: { from: ctx.range.from.toISOString(), to: ctx.range.to.toISOString() },
        bucketMode: ctx.mode,
        lastUsedAt: last,
        usageUnit: USAGE_UNITS[agent],
        usage,
        kpis: specific.kpis ?? [],
        runKpis: runKpis(totals, RUN_KPIS_COVERED[agent] ?? [], { totals: cache, since: iso(ctx.since("cache-tokens")) }),
        lines: (specific.lines ?? []).map((chart) => finalizeLineChart(styleLineChart(chart))),
        bars: (specific.bars ?? []).map(styleBarChart),
        baseCount: specific.baseCount ?? 0,
        baseLabel: specific.baseLabel ?? "",
        emptyReason: specific.emptyReason ?? "Sem dados no período.",
        notices: specific.notices ?? [],
        availability,
        clients: options.clients,
        projects: options.projects,
    }
}
