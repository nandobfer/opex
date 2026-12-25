import { PrognosticProposal, PrognosticRun, type IPrognosticProposal, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { baselineFromFact, compareMeasure, joinOutcomes, levelOf, measuredBy, measureLabel } from "../logic/comparison"
import { ownerIn, type Lineage } from "../logic/lineage"
import { exposureIn, hoursOf, lastHours, spanOf, type Stretch } from "../logic/precheck"
import { sourceOf } from "../logic/proposals"
import { findingSignal } from "../logic/signals"
import type { DeliveryScopeDto, FactDto, FindingComparisonDto, FindingDto, LevelDto, MeasureComparisonDto, OperationBaseline } from "../types"
import { hoursBetween, readChunks, readOnAir, type GrantScope } from "./collect"
import { listFacts } from "./fact-store"
import type { AnalysisWindow, EpicScope } from "./scope"

/** Reavaliação das correções publicadas (OPE-279): lê o período depois de cada uma e compara com a linha de base do achado. */

/** Achados com correção reavaliados por análise, dos mais novos para os mais antigos. */
const MAX_COMPARED = 30
const HOUR_MS = 3_600_000

type SourceRun = Pick<IPrognosticRun, "_id" | "report" | "baseline" | "scope">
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
    const runs = ids.length ? await PrognosticRun.find({ _id: { $in: ids } }).select({ report: 1, baseline: 1, "scope.deliveries.taskId": 1, "scope.deliveries.exposure": 1 }).lean<SourceRun[]>() : []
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

/** Medição citada pelo achado, com o nível de antes e o do problema. */
interface Cited extends Pick<MeasureComparisonDto, "projectId" | "operation" | "metric" | "label"> {
    levels: Pick<OperationBaseline, "before" | "after">
}

/** Horas no ar no período de um fato antigo: as da entrega dele, ou o período inteiro quando o fato é do épico. */
function factHours({ scope }: SourceRun, { taskId, window }: FactDto): number {
    const exposure = scope?.deliveries.find((delivery) => delivery.taskId === taskId)?.exposure
    return exposure ? hoursOf(exposureIn(exposure, { from: Date.parse(window.from), to: Date.parse(window.to) })) : hoursBetween(window)
}

function citedBy(finding: FindingDto, source: SourceRun, facts: ReadonlyMap<string, FactDto>): Cited[] {
    return measuredBy(finding, facts).flatMap(({ projectId, operation, metric, fact }): Cited[] => {
        const saved = (source.baseline ?? []).filter((item) => item.projectId === projectId && item.operation === operation)
        const base = saved.find(({ taskId }) => taskId === finding.taskId) ?? saved[0]
        const levels = base ?? baselineFromFact(fact, metric, factHours(source, fact as FactDto))
        // O fato guarda a métrica no rótulo ("Taxa de erro: Abrir a lista").
        const label = base?.label ?? fact.label.slice(fact.label.indexOf(": ") + 1).trim()
        return levels ? [{ projectId, operation, metric, label, levels }] : []
    })
}

interface After {
    levels: Map<string, LevelDto>
    /** Correções que cada leitura cobre. */
    covered: Map<string, string[]>
    window: FindingComparisonDto["window"]
    releases: string[]
    failure: string | null
}

const levelKey = ({ projectId, operation, levels }: Pick<Cited, "projectId" | "operation" | "levels">) => `${projectId}|${operation}|${levels.after.hours}`
const readKey = ({ projectId, levels }: Pick<Cited, "projectId" | "levels">) => `${projectId}|${levels.after.hours}`

/** Correções presentes nas versões do projeto em todos os trechos medidos. Uma que já tinha saído não foi medida. */
const coveredBy = (corrections: readonly DeliveryScopeDto[], projectId: string, stretches: readonly Stretch[]) =>
    corrections.filter(({ project, exposure }) => project?.id === projectId && stretches.every((stretch) => exposure.some(({ from, to }) => Date.parse(from) <= stretch.from && Date.parse(to) >= stretch.to))).map(({ taskId }) => taskId)

/**
 * O período depois da última correção em que ela esteve no ar: uma versão revertida fica de fora. Cada medição é lida pelo mesmo
 * tempo no ar do período do achado; se ainda não houve tanto, vale o que há, e a comparação diz que ele não basta.
 */
async function readAfter({ scope, window, epicScope, signal }: CompareInput, { corrections }: Target, cited: readonly Cited[]): Promise<After> {
    const correction = latestOf(corrections)
    const published = Math.ceil(Date.parse(correction.lastPublishedAt ?? "") / HOUR_MS) * HOUR_MS
    const range = { from: Math.max(published, window.previousFrom), to: Math.floor(window.to / HOUR_MS) * HOUR_MS }
    const onAir = range.to > range.from ? exposureIn(correction.exposure, range) : []
    const levels = new Map<string, LevelDto>()
    const covered = new Map<string, string[]>()
    if (onAir.length === 0) return { levels, covered, window: null, releases: [], failure: "A correção ainda não ficou uma hora inteira no ar no período analisado." }
    const failures: string[] = []
    const releases = new Set<string>()
    const measured: Stretch[][] = []
    for (const group of Map.groupBy(cited, readKey).values()) {
        const { projectId, levels: base } = group[0]!
        const stretches = base.after.hours ? lastHours(onAir, base.after.hours) : onAir
        const span = spanOf(stretches) as Stretch
        measured.push(stretches)
        covered.set(readKey(group[0]!), coveredBy(corrections, projectId, stretches))
        const refs = [...new Set(group.map(({ operation }) => operation))].map((operation) => ({ operation, label: operation }))
        const { items, failure } = await readChunks({ signal }, projectId, refs, (chunk) => readOnAir({ scope, signal }, correction.taskId, projectId, stretches, chunk))
        if (failure) failures.push(failure)
        for (const { envelope, coverage } of items) for (const item of envelope.data.items) levels.set(levelKey({ projectId, operation: item.operation, levels: base }), levelOf(item, coverage, envelope.window, hoursOf(stretches)))
        const history = epicScope.projects.get(projectId)?.history
        for (const { id, startAt, endAt } of history?.spans ?? []) if (startAt < span.to && endAt > span.from) releases.add(history?.label(id) ?? id)
    }
    // Todos terminam juntos: o mais longo contém os demais.
    const longest = measured.sort((a, b) => hoursOf(b) - hoursOf(a))[0]!
    const { from, to } = spanOf(longest) as Stretch
    return { levels, covered, window: { from: new Date(from).toISOString(), to: new Date(to).toISOString(), hours: hoursOf(longest) }, releases: [...releases], failure: failures[0] ?? null }
}

async function compareFinding(input: CompareInput, target: Target, source: SourceRun, facts: ReadonlyMap<string, FactDto>, previous: readonly Previous[]): Promise<FindingComparisonDto> {
    const { finding, runId, corrections } = target
    const key = `${runId}:${finding.id}`
    const cited = citedBy(finding, source, facts)
    const after: After = cited.length ? await readAfter(input, target, cited) : { levels: new Map(), covered: new Map(), window: null, releases: [], failure: null }
    const resolved = resolvedLevels(previous, key)
    const measures = cited.map((item): MeasureComparisonDto => {
        const { levels, ...measure } = item
        const level = after.levels.get(levelKey(item)) ?? null
        const outcome = compareMeasure({ metric: item.metric, before: levels.before, problem: levels.after, after: level, resolved: resolved.get(measureKey(item)) ?? null, minSample: input.minSample })
        return { ...measure, before: levels.before, problem: levels.after, after: level, corrections: after.covered.get(readKey(item)) ?? [], result: outcome.result, reason: level === null && after.failure ? after.failure : outcome.reason }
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
