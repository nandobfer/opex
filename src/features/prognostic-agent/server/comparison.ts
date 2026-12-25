import { PrognosticProposal, PrognosticRun, type IPrognosticProposal, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { baselineFromFact, compareMeasure, joinOutcomes, levelOf, measuredBy, measureLabel } from "../logic/comparison"
import { ownerIn, type Lineage } from "../logic/lineage"
import { exposureIn, spanOf } from "../logic/precheck"
import { sourceOf } from "../logic/proposals"
import { findingSignal } from "../logic/signals"
import type { DeliveryScopeDto, FactDto, FindingComparisonDto, FindingDto, LevelDto, MeasureComparisonDto } from "../types"
import { readChunks, readOnAir, type GrantScope } from "./collect"
import { listFacts } from "./fact-store"
import type { AnalysisWindow, EpicScope } from "./scope"

/** Reavaliação das correções publicadas (OPE-279): lê o período depois de cada uma e compara com a linha de base do achado. */

/** Achados com correção reavaliados por análise, dos mais novos para os mais antigos. */
const MAX_COMPARED = 30
const HOUR_MS = 3_600_000

type SourceRun = Pick<IPrognosticRun, "_id" | "report" | "baseline">
type Previous = Pick<IPrognosticRun, "comparisons">

export interface CompareInput {
    run: Pick<IPrognosticRun, "_id" | "epicId" | "scope">
    scope: GrantScope
    window: AnalysisWindow
    /** Todas as entregas do épico, com as correções. */
    epicScope: Pick<EpicScope, "deliveries" | "projects">
    lineage: Lineage
    minSample?: number
    signal: AbortSignal
}

interface Target {
    runId: string
    finding: FindingDto
    corrections: DeliveryScopeDto[]
}

async function loadTargets({ run, epicScope, lineage }: CompareInput): Promise<{ targets: Target[]; sources: Map<string, SourceRun> }> {
    const accepted = await PrognosticProposal.find({ epicId: run.epicId, status: "accepted", createdTaskId: { $type: "string" } }).sort({ createdAt: -1 }).lean<IPrognosticProposal[]>()
    const published = new Map(epicScope.deliveries.filter(({ publishedAt }) => publishedAt !== null).map((delivery) => [delivery.taskId, delivery]))
    const analyzed = new Set(run.scope.deliveries.map(({ taskId }) => taskId))
    const byFinding = new Map<string, { runId: string; findingId: string; corrections: DeliveryScopeDto[] }>()
    for (const proposal of accepted) {
        const correction = published.get(proposal.createdTaskId as string)
        if (!correction) continue
        // Uma análise parcial só reavalia o que está no recorte dela.
        if (!analyzed.has(correction.taskId) && !analyzed.has(ownerIn(lineage, correction.taskId, analyzed))) continue
        const { runId, findings } = proposal.origin ?? sourceOf(proposal)
        for (const findingId of findings) {
            const key = `${runId}:${findingId}`
            const known = byFinding.get(key) ?? { runId, findingId, corrections: [] }
            byFinding.set(key, { ...known, corrections: [...known.corrections, correction] })
        }
    }
    const ids = [...new Set([...byFinding.values()].map(({ runId }) => runId))].filter((id) => id !== String(run._id))
    const runs = ids.length ? await PrognosticRun.find({ _id: { $in: ids } }).select({ report: 1, baseline: 1 }).lean<SourceRun[]>() : []
    const sources = new Map(runs.map((source) => [String(source._id), source]))
    const targets = [...byFinding.values()].flatMap(({ runId, findingId, corrections }): Target[] => {
        const finding = sources.get(runId)?.report?.findings.find(({ id, kind }) => id === findingId && kind === "problem")
        return finding ? [{ runId, finding, corrections }] : []
    })
    return { targets: targets.slice(0, MAX_COMPARED), sources }
}

const latestOf = (corrections: readonly DeliveryScopeDto[]) => corrections.reduce((last, item) => (Date.parse(item.lastPublishedAt ?? "") > Date.parse(last.lastPublishedAt ?? "") ? item : last))
const measureKey = ({ projectId, operation, metric }: Pick<MeasureComparisonDto, "projectId" | "operation" | "metric">) => `${projectId}|${operation}|${metric}`

/** Nível em que cada medição estava quando o achado foi dado como resolvido, na reavaliação mais recente. */
function resolvedLevels(previous: readonly Previous[], key: string): Map<string, LevelDto> {
    const last = previous.flatMap(({ comparisons }) => (comparisons ?? []).filter((item) => item.key === key)).find(({ result }) => result !== "inconclusive")
    return new Map(last?.result === "resolved" ? last.measures.flatMap((measure) => (measure.after ? [[measureKey(measure), measure.after] as const] : [])) : [])
}

interface After {
    levels: Map<string, LevelDto>
    window: FindingComparisonDto["window"]
    releases: string[]
    failure: string | null
}

/** O período depois da última correção em que ela esteve no ar: uma versão revertida fica de fora. */
async function readAfter({ scope, window, epicScope, signal }: CompareInput, { corrections }: Target, operations: ReadonlyMap<string, Set<string>>): Promise<After> {
    const correction = latestOf(corrections)
    const published = Math.ceil(Date.parse(correction.lastPublishedAt ?? "") / HOUR_MS) * HOUR_MS
    const range = { from: Math.max(published, window.from), to: Math.floor(window.to / HOUR_MS) * HOUR_MS }
    const stretches = range.to > range.from ? exposureIn(correction.exposure, range) : []
    const span = spanOf(stretches)
    const levels = new Map<string, LevelDto>()
    if (!span) return { levels, window: null, releases: [], failure: "A correção ainda não ficou uma hora inteira no ar no período analisado." }
    const failures: string[] = []
    const releases = new Set<string>()
    for (const [projectId, names] of operations) {
        const refs = [...names].map((operation) => ({ operation, label: operation }))
        const { items, failure } = await readChunks({ signal }, projectId, refs, (chunk) => readOnAir({ scope, signal }, correction.taskId, projectId, stretches, chunk))
        if (failure) failures.push(failure)
        for (const { envelope, coverage } of items) for (const item of envelope.data.items) levels.set(`${projectId}|${item.operation}`, levelOf(item, coverage, envelope.window))
        const history = epicScope.projects.get(projectId)?.history
        for (const { id, startAt, endAt } of history?.spans ?? []) if (startAt < span.to && endAt > span.from) releases.add(history?.label(id) ?? id)
    }
    return { levels, window: { from: new Date(span.from).toISOString(), to: new Date(span.to).toISOString() }, releases: [...releases], failure: failures[0] ?? null }
}

async function compareFinding(input: CompareInput, target: Target, source: SourceRun, facts: ReadonlyMap<string, FactDto>, previous: readonly Previous[]): Promise<FindingComparisonDto> {
    const { finding, runId, corrections } = target
    const key = `${runId}:${finding.id}`
    const cited = measuredBy(finding, facts)
    const operations = new Map<string, Set<string>>()
    for (const { projectId, operation } of cited) operations.set(projectId, (operations.get(projectId) ?? new Set()).add(operation))
    const after: After = cited.length ? await readAfter(input, target, operations) : { levels: new Map(), window: null, releases: [], failure: null }
    const resolved = resolvedLevels(previous, key)
    const measures = cited.flatMap(({ projectId, operation, metric, fact }): MeasureComparisonDto[] => {
        const saved = (source.baseline ?? []).filter((item) => item.projectId === projectId && item.operation === operation)
        const base = saved.find(({ taskId }) => taskId === finding.taskId) ?? saved[0]
        const levels = base ?? baselineFromFact(fact, metric)
        if (!levels) return []
        const level = after.levels.get(`${projectId}|${operation}`) ?? null
        const outcome = compareMeasure({ metric, before: levels.before, problem: levels.after, after: level, resolved: resolved.get(measureKey({ projectId, operation, metric })) ?? null, minSample: input.minSample })
        // O fato guarda a métrica no rótulo ("Taxa de erro: Abrir a lista").
        const label = base?.label ?? fact.label.slice(fact.label.indexOf(": ") + 1).trim()
        return [{ projectId, operation, label, metric, before: levels.before, problem: levels.after, after: level, result: outcome.result, reason: level === null && after.failure ? after.failure : outcome.reason }]
    })
    const joined = joinOutcomes(measures.map((measure) => ({ result: measure.result, reason: measure.reason, label: measureLabel(measure) })))
    return {
        key,
        signal: findingSignal(finding, facts),
        runId,
        findingId: finding.id,
        title: finding.title,
        severity: finding.severity,
        taskId: finding.taskId,
        code: finding.code,
        corrections: corrections.map(({ taskId, code, lastPublishedAt, publishedAt }) => ({ taskId, code, publishedAt: (lastPublishedAt ?? publishedAt) as string })),
        window: after.window,
        releases: after.releases,
        ...joined,
        measures,
    }
}

export async function compareCorrections(input: CompareInput): Promise<FindingComparisonDto[]> {
    const { targets, sources } = await loadTargets(input)
    if (targets.length === 0) return []
    const previous = await PrognosticRun.find({ epicId: input.run.epicId, status: "completed" }).select({ comparisons: 1 }).sort({ createdAt: -1 }).limit(50).lean<Previous[]>()
    const facts = new Map<string, ReadonlyMap<string, FactDto>>()
    const compared: FindingComparisonDto[] = []
    for (const target of targets) {
        input.signal.throwIfAborted()
        const own = facts.get(target.runId) ?? new Map((await listFacts(target.runId)).map((fact) => [fact.id, fact]))
        facts.set(target.runId, own)
        compared.push(await compareFinding(input, target, sources.get(target.runId) as SourceRun, own, previous))
    }
    return compared
}
