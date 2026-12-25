import { ObservabilityHour } from "@/lib/db/models/Observability"
import { PrognosticRun, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { isActiveStatus, RUN_TRIGGERS } from "../../constants"
import type { PrognosticSettings } from "../../schemas"
import { collectEvidence } from "../../server/collect"
import { loadEpicScope, loadLineage, loadLinks, resolveAnalysisWindow, splitOwnership, type EpicScope } from "../../server/scope"
import type { DeliveryScopeDto, EvidenceCheckDto } from "../../types"
import { monthStart, spendOf, type Spend } from "../logic/budget"
import type { MonitorConfig } from "../schemas"

/** Leituras do acompanhamento: gasto do mês, dados novos e base para avaliar. Nenhuma usa IA. */

const AUTOMATIC = RUN_TRIGGERS.filter((kind) => kind !== "manual")

type SpendRow = Pick<IPrognosticRun, "status" | "usage" | "cost" | "calls" | "config">

export async function monthSpend(epicId: string, now: number): Promise<Spend & { from: string; runs: number }> {
    const from = monthStart(now)
    const rows = await PrognosticRun.find({ epicId, "trigger.kind": { $in: AUTOMATIC }, createdAt: { $gte: new Date(from) } })
        .select({ status: 1, usage: 1, cost: 1, calls: 1, "config.settings.limits": 1 })
        .lean<SpendRow[]>()
    const spent = spendOf(rows.map(({ status, usage, cost, calls, config }) => ({ usage, cost, calls, limits: config.settings.limits, active: isActiveStatus(status) })))
    return { ...spent, from: new Date(from).toISOString(), runs: rows.length }
}

/** Entrada de cada entrega em produção: a primeira e a mais recente. */
export const publicationsOf = (deliveries: readonly Pick<DeliveryScopeDto, "publishedAt" | "lastPublishedAt">[]): number[] => [
    ...new Set(deliveries.flatMap(({ publishedAt, lastPublishedAt }) => [publishedAt, lastPublishedAt].flatMap((at) => (at ? [Date.parse(at)] : [])))),
]

/** Horas consolidadas ou publicação depois do último período analisado. */
export async function hasNewData(since: number | null, { deliveries }: Pick<EpicScope, "deliveries">): Promise<boolean> {
    if (since === null || publicationsOf(deliveries).some((at) => at > since)) return true
    const projects = [...new Set(deliveries.flatMap(({ project }) => project?.id ?? []))]
    return projects.length > 0 && (await ObservabilityHour.exists({ project: { $in: projects }, environment: "production", hour: { $gte: new Date(since) } })) !== null
}

export interface EvidenceInput {
    epicId: string
    from: string
    to: string
    config: Pick<MonitorConfig, "minSample">
    signal: AbortSignal
}

/** A mesma coleta da análise, sem criá-la. */
export async function checkEvidence({ epicId, from, to, config, signal }: EvidenceInput, now: number): Promise<EvidenceCheckDto[]> {
    const window = resolveAnalysisWindow({ from, to }, now)
    const [scope, lineage] = await Promise.all([loadEpicScope(epicId, window, now), loadLineage()])
    const deliveries = scope.deliveries.filter(({ selectable }) => selectable)
    if (deliveries.length === 0) return []
    const { checks } = await collectEvidence({
        scope: { kind: "grant", id: `monitor:${epicId}`, projects: [...new Set(deliveries.flatMap(({ project }) => project?.id ?? []))], environments: ["production"], from: window.previousFrom, to: window.to },
        window,
        epic: { code: "", title: "Épico" },
        deliveries,
        ownership: splitOwnership(await loadLinks(scope, deliveries, lineage), lineage),
        minSample: config.minSample,
        checkOnly: true,
        signal,
        onCheck: async () => {},
        onStep: async () => {},
    })
    return checks
}

export const limitsOf = ({ limits }: PrognosticSettings) => ({ maxTokens: limits.maxTokens, maxCostUsd: limits.maxCostUsd })
