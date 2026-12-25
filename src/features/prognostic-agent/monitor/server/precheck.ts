import { PrognosticRun, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { DAY_MS, isActiveStatus, RUN_TRIGGERS, WINDOW_PERIOD_DAYS } from "../../constants"
import { exposureIn, floorHour } from "../../logic/precheck"
import type { PrognosticSettings } from "../../schemas"
import { collectEvidence, readChunks, readOnAir } from "../../server/collect"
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

const projectsOf = (deliveries: readonly DeliveryScopeDto[]) => [...new Set(deliveries.flatMap(({ project }) => project?.id ?? []))]

/** Entrada de cada entrega em produção: a primeira e a mais recente. */
export const publicationsOf = (deliveries: readonly Pick<DeliveryScopeDto, "publishedAt" | "lastPublishedAt">[]): number[] => [
    ...new Set(deliveries.flatMap(({ publishedAt, lastPublishedAt }) => [publishedAt, lastPublishedAt].flatMap((at) => (at ? [Date.parse(at)] : [])))),
]

export interface NewDataInput {
    epicId: string
    /** Fim do último período analisado; `null` = nunca houve análise. */
    since: number | null
    scope: EpicScope
    config: Pick<MonitorConfig, "observation">
    signal: AbortSignal
}

/** `failure` = nada novo foi comprovado, mas parte das medições não pôde ser lida: não é o mesmo que não haver novidade. */
export interface NewData {
    found: boolean
    failure: string | null
}

/**
 * Publicação do épico ou medição nova de uma entrega dele, só nas operações confirmadas dela e nas versões em que esteve no ar. O uso
 * do resto do projeto não conta, e uma leitura que falhou não comprova novidade.
 */
export async function findNewData({ epicId, since, scope, config, signal }: NewDataInput, now: number): Promise<NewData> {
    if (since === null || publicationsOf(scope.deliveries).some((at) => at > since)) return { found: true, failure: null }
    const deliveries = scope.deliveries.filter(({ selectable }) => selectable)
    // Antes da observação nada entra na próxima análise.
    const range = { from: floorHour(Math.max(since, now - WINDOW_PERIOD_DAYS[config.observation] * DAY_MS)), to: floorHour(now) }
    if (deliveries.length === 0 || range.to <= range.from) return { found: false, failure: null }
    const lineage = await loadLineage()
    const { exclusive } = splitOwnership(await loadLinks(scope, deliveries, lineage), lineage)
    const grant = { kind: "grant" as const, id: `monitor:${epicId}`, projects: projectsOf(deliveries), environments: ["production" as const], ...range }
    let unread: string | null = null
    for (const { taskId, project, exposure } of deliveries) {
        const operations = exclusive.get(taskId) ?? []
        const stretches = exposureIn(exposure, range)
        if (!project || operations.length === 0 || stretches.length === 0) continue
        const { items, failure } = await readChunks({ signal }, project.id, operations, (chunk) => readOnAir({ scope: grant, signal }, taskId, project.id, stretches, chunk))
        if (items.some(({ envelope }) => envelope.data.items.some(({ count }) => count > 0))) return { found: true, failure: null }
        unread ??= failure
    }
    return { found: false, failure: unread }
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
        scope: { kind: "grant", id: `monitor:${epicId}`, projects: projectsOf(deliveries), environments: ["production"], from: window.previousFrom, to: window.to },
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
