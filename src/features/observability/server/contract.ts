import { createHash } from "node:crypto"
import { TELEMETRY_PROJECTS } from "@/features/telemetry/constants"
import { savedUntil } from "@/features/telemetry/server/flushes"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { ObservabilityEvidence, type IObservabilityEvidence } from "@/lib/db/models/Observability"
import { telemetry } from "@/lib/telemetry/server"
import { DAY_MS, EVIDENCE_RETENTION_DAYS, MAX_OPERATIONS, MAX_POINTS, OBSERVABILITY_TIMEZONE, PAGE_SIZE, READ_TIMEOUT_MS, type ObservabilityEnvironment, type ObservabilityQuery } from "../constants"
import { bucketIndex, timeBuckets } from "../logic/buckets"
import { compareOperations, compareStats } from "../logic/compare"
import { COVERAGE_HINTS, coverageOf, hasUnsaved, stateOf, type CoverageSegment } from "../logic/coverage"
import { groupByOperation, operationDto, statsOf } from "../logic/merge"
import { errorTypeLabel, PROJECT_METRICS, type MetricLayer } from "../project-metrics"
import type { ObservabilityReadInput } from "../schemas"
import type { CompareDto, CompareSideDto, CoverageDto, EvidenceDto, GapDto, ObservabilityData, ObservabilityEnvelope, OperationRow, OverviewDto, SeriesDto } from "../types"
import { listAssociations } from "./associations"
import { readBehavior } from "./behavior"
import { describeOperation, readMeasurements, unsavedStretches, type Measurements, type TimedRow } from "./history"
import { discoveryEnvironment, listProjects } from "./projects"
import { ReleaseHistory } from "./releases"
import { assertProject, hourlyWindow, previousWindow, resolveWindow, scopeRange, windowAllowed, type ObservabilityScope, type ReadWindow } from "./scope"
import { knownOperations, resolveSelection } from "./selection"

/**
 * Contrato de leitura (D26): o único caminho da tela, das ferramentas dos agentes e do MCP até as medições. A entrada já
 * vem validada; o escopo vem sempre do servidor. Não há consulta livre nem nome de métrica na entrada.
 */

const LAYERS: readonly MetricLayer[] = ["operation", "request"]
const WORSENED_LIMIT = 5

type Sources = ObservabilityEnvelope<unknown>["sources"]

interface ReadContext {
    input: ObservabilityReadInput
    scope: ObservabilityScope
    project: string
    environment: ObservabilityEnvironment
    window: ReadWindow
    now: number
    history: ReleaseHistory
}

/** O que cada consulta devolve para a moldura. */
interface ReadResult<T> {
    data: T
    rows: readonly OperationRow[]
    coverage: CoverageDto
    approximate: boolean
    resolution?: "hour" | "day"
    sources: Sources
    gaps: GapDto[]
}

const rowsOf = (items: readonly TimedRow[]) => items.map(({ row }) => row)
const inWindow = (items: readonly TimedRow[], { from, to }: ReadWindow) => items.filter(({ at }) => at >= from && at < to)
const ofLayer = (rows: readonly OperationRow[], layer: MetricLayer) => rows.filter((row) => row.layer === layer)
const total = (rows: readonly OperationRow[]) => rows.reduce((sum, { count }) => sum + count, 0)

const mongodb: Sources[number] = { id: "mongodb", state: "ok", message: null }

function sourcesOf({ prometheus }: Measurements): Sources {
    return prometheus ? [mongodb, { id: "prometheus", ...prometheus }] : [mongodb]
}

/** Lacuna da cobertura. O total zerado de um filtro não é falta de uso: só o projeto inteiro diz isso. */
function coverageGap(coverage: CoverageDto): GapDto[] {
    return coverage.state === "ok" ? [] : [{ kind: "coverage", message: COVERAGE_HINTS[coverage.state] }]
}

function layersIn(rows: readonly OperationRow[], project: string): MetricLayer[] {
    const mapped = new Set<MetricLayer>([...rows.map(({ layer }) => layer), ...(PROJECT_METRICS[project] ?? []).map(({ layer }) => layer), ...(project === "opex" ? (["operation"] as const) : [])])
    return LAYERS.filter((layer) => mapped.has(layer))
}

async function measured(context: ReadContext, window: ReadWindow, options?: { ignoreReleases?: boolean }) {
    const { project, environment, input, history, now } = context
    const [measurements, selection] = await Promise.all([readMeasurements(project, environment, window, now), resolveSelection(project, input, history, options)])
    return { measurements, selection, rows: measurements.rows.filter((item) => selection.matches(item)) }
}

const projectCoverage = ({ segments, rows }: Measurements, window: ReadWindow) => coverageOf(segments, window.from, window.to, total(rowsOf(inWindow(rows, window))))

const deliverySource = (changes: OverviewDto["changes"]): Sources => {
    const unchecked = changes.filter(({ state }) => state === "unchecked")
    if (changes.length === 0) return []
    return [{ id: "github", state: unchecked.length === 0 ? "ok" : unchecked.length === changes.length ? "unavailable" : "partial", message: unchecked[0]?.message ?? null }]
}

const deliveryGaps = (changes: OverviewDto["changes"]): GapDto[] => (changes.some(({ state }) => state === "unchecked") ? [{ kind: "delivery", message: "Há versões com entregas não conferidas no GitHub. A rotina tenta de novo sozinha." }] : [])

async function overview(context: ReadContext): Promise<ReadResult<OverviewDto>> {
    const { project, environment, window, history, scope, now } = context
    const previous = previousWindow(window)
    const allowed = windowAllowed(scope, previous)
    const { measurements, selection, rows } = await measured(context, allowed ? { from: previous.from, to: window.to } : window)
    const current = rowsOf(inWindow(rows, window))
    const before = allowed ? rowsOf(inWindow(rows, previous)) : []
    const coverage = projectCoverage(measurements, window)
    const coverageBefore = projectCoverage(measurements, previous)
    const changes = history.changes(window.from, window.to)
    const gaps = [...coverageGap(coverage), ...measurements.gaps, ...selection.gaps, ...deliveryGaps(changes)]
    if (!allowed) gaps.push({ kind: "limit", message: "O período anterior está fora do acesso: sem comparação." })
    if (history.spans.length === 0) gaps.push({ kind: "version", message: "Nenhuma versão registrada para este ambiente: as medições aparecem sem versão." })
    // O Umami não separa por versão nem por operação: com filtro, os números dele não responderiam à pergunta.
    const behavior = environment === "production" && !selection.active ? await readBehavior(project, window, allowed ? previous : null, now) : null
    if (behavior) gaps.push(...behavior.gaps)
    return {
        data: {
            totals: layersIn(current, project).map((layer) => ({ layer, current: statsOf(ofLayer(current, layer)), previous: statsOf(ofLayer(before, layer)) })),
            worsened: allowed ? compareOperations(before, current, coverageBefore, coverage).filter(({ verdict }) => verdict === "worse").slice(0, WORSENED_LIMIT) : [],
            changes,
            behavior: behavior?.data ?? null,
            release: history.current,
        },
        rows: current,
        coverage,
        approximate: measurements.approximate,
        sources: [...sourcesOf(measurements), ...(behavior ? [{ id: "umami" as const, state: behavior.state, message: behavior.message }] : []), ...deliverySource(changes)],
        gaps,
    }
}

async function series(context: ReadContext): Promise<ReadResult<SeriesDto>> {
    const { project, window, input } = context
    const resolution = input.resolution ?? (window.to - window.from <= 7 * DAY_MS + DAY_MS / 24 ? "hour" : "day")
    const buckets = timeBuckets(window.from, window.to, resolution)
    if (resolution === "hour" && buckets.length > MAX_POINTS) throw new DomainError(400, `Por hora, peça no máximo ${Math.floor(MAX_POINTS / 24)} dias`, "RANGE_TOO_WIDE")
    const { measurements, selection, rows } = await measured(context, window)
    const current = rowsOf(rows)
    const grouped = buckets.map((): OperationRow[] => [])
    const beyondCut = new Set<string>()
    for (const item of rows) {
        const index = bucketIndex(buckets, item.at)
        grouped[index]?.push(item.row)
        if (item.beyondCut) beyondCut.add(`${index}|${item.row.layer}`)
    }
    const segments = buckets.map((): CoverageSegment[] => [])
    for (const segment of measurements.segments) {
        const first = Math.max(0, bucketIndex(buckets, Math.max(segment.startAt, window.from)))
        for (let index = first; index < buckets.length && buckets[index].startAt < segment.endAt; index++) segments[index].push(segment)
    }
    const coverage = projectCoverage(measurements, window)
    return {
        data: {
            layers: layersIn(current, project).map((layer) => ({
                layer,
                points: buckets.map(({ startAt, endAt }, index) => {
                    const stats = statsOf(ofLayer(grouped[index], layer))
                    return { at: new Date(startAt).toISOString(), until: new Date(Math.max(startAt, Math.min(endAt, measurements.until[layer]))).toISOString(), beyondCut: measurements.until[layer] < endAt && beyondCut.has(`${index}|${layer}`), count: stats.count, errors: stats.attempts === 0 && stats.unclassified > 0 ? null : stats.errors, errorRate: stats.errorRate, averageMs: stats.averageMs, p95Ms: stats.p95?.ms ?? null, coverage: coverageOf(segments[index].filter(({ unsaved }) => unsaved === undefined || unsaved === layer), startAt, endAt, stats.count).state }
                }),
            })),
        },
        rows: current,
        coverage,
        approximate: measurements.approximate,
        resolution,
        sources: sourcesOf(measurements),
        gaps: [...coverageGap(coverage), ...measurements.gaps, ...selection.gaps],
    }
}

async function operations(context: ReadContext): Promise<ReadResult<ObservabilityData["operations"]>> {
    const { measurements, selection, rows } = await measured(context, context.window)
    const current = rowsOf(rows)
    const items = groupByOperation(current).sort((a, b) => b.count - a.count)
    const coverage = projectCoverage(measurements, context.window)
    const gaps = [...coverageGap(coverage), ...measurements.gaps, ...selection.gaps]
    if (items.length > MAX_OPERATIONS) gaps.push({ kind: "limit", message: `Mostrando as ${MAX_OPERATIONS} operações mais usadas de ${items.length}. Filtre por funcionalidade para ver as demais.` })
    return { data: { items: items.slice(0, MAX_OPERATIONS).map(operationDto), total: items.length }, rows: current, coverage, approximate: measurements.approximate, sources: sourcesOf(measurements), gaps }
}

interface Side {
    dto: CompareSideDto
    rows: OperationRow[]
}

/** O período anterior também precisa caber no acesso, mesmo quando a resposta não tem totais. */
function assertPrevious(scope: ObservabilityScope, previous: ReadWindow): void {
    if (!windowAllowed(scope, previous)) throw new DomainError(403, "O período anterior está fora deste acesso", "OUT_OF_SCOPE")
}

/** Tempo em que a versão esteve no ar dentro do período. */
function releaseWindows({ history, window }: ReadContext, releaseId: string): ReadWindow[] {
    const spans = history.spans.filter(({ id, startAt, endAt }) => id === releaseId && endAt > window.from && startAt < window.to).map(({ startAt, endAt }) => ({ from: Math.max(startAt, window.from), to: Math.min(endAt, window.to) }))
    if (spans.length === 0) throw new DomainError(400, "Uma das versões não esteve no ar no período escolhido", "RELEASE_OUT_OF_RANGE")
    return spans
}

/** Lado "versão": só o tempo em que ela esteve no ar dentro do período. */
function releaseSide(context: ReadContext, releaseId: string, rows: readonly TimedRow[], measurements: Measurements): Side {
    const spans = releaseWindows(context, releaseId)
    const own = rowsOf(rows.filter((item) => item.releaseId === releaseId))
    const length = spans.reduce((sum, { from, to }) => sum + to - from, 0)
    const parts = spans.map(({ from, to }) => ({ share: (to - from) / length, ...coverageOf(measurements.segments, from, to, 0) }))
    const ratio = parts.some((part) => part.ratio === null) ? null : parts.reduce((sum, part) => sum + part.share * (part.ratio ?? 0), 0)
    return {
        dto: { label: context.history.label(releaseId) ?? releaseId, from: new Date(spans[0].from).toISOString(), to: new Date(spans[spans.length - 1].to).toISOString(), releaseId, coverage: { state: stateOf(ratio, total(own), { proven: parts.every(({ state }) => state === "unused"), unsaved: spans.some(({ from, to }) => hasUnsaved(measurements.segments, from, to)) }), ratio } },
        rows: own,
    }
}

async function compare(context: ReadContext): Promise<ReadResult<CompareDto>> {
    const { project, window, input, scope } = context
    const byRelease = input.compareBy === "release"
    const previous = previousWindow(window)
    if (!byRelease) assertPrevious(scope, previous)
    // Entre versões, os lados já são as versões: os filtros escolhem só as operações, senão a versão anterior à entrega sumiria.
    // Entre períodos, todos os filtros valem nos dois lados, como no resto da tela.
    const { measurements, selection, rows } = await measured(context, byRelease ? window : { from: previous.from, to: window.to }, { ignoreReleases: byRelease })
    const periodSide = (label: string, side: ReadWindow): Side => ({ dto: { label, from: new Date(side.from).toISOString(), to: new Date(side.to).toISOString(), releaseId: null, coverage: projectCoverage(measurements, side) }, rows: rowsOf(inWindow(rows, side)) })
    const [a, b] = byRelease ? [releaseSide(context, input.a ?? "", rows, measurements), releaseSide(context, input.b ?? "", rows, measurements)] : [periodSide("Período anterior", previous), periodSide("Período escolhido", window)]
    const items = compareOperations(a.rows, b.rows, a.dto.coverage, b.dto.coverage)
    const gaps = [...measurements.gaps, ...selection.gaps]
    if (items.length > MAX_OPERATIONS) gaps.push({ kind: "limit", message: `Mostrando ${MAX_OPERATIONS} de ${items.length} operações.` })
    return {
        data: {
            a: a.dto,
            b: b.dto,
            totals: layersIn([...a.rows, ...b.rows], project).map((layer) => ({ layer, ...compareStats(statsOf(ofLayer(a.rows, layer)), statsOf(ofLayer(b.rows, layer)), a.dto.coverage, b.dto.coverage) })),
            items: items.slice(0, MAX_OPERATIONS),
        },
        rows: [...a.rows, ...b.rows],
        coverage: b.dto.coverage,
        approximate: measurements.approximate,
        sources: sourcesOf(measurements),
        gaps,
    }
}

async function evidence(context: ReadContext): Promise<ReadResult<EvidenceDto>> {
    const { project, environment, window, input, history, now } = context
    const page = input.page ?? 1
    const empty = { items: [], total: 0, page, pageSize: PAGE_SIZE }
    const unknown: CoverageDto = { state: "unknown", ratio: null }
    if (project !== "opex") return { data: empty, rows: [], coverage: unknown, approximate: false, sources: [], gaps: [{ kind: "unsupported", message: "Este projeto ainda não grava ocorrências. Só o Opex tem esta lista." }] }
    // As ocorrências são gravadas à parte: num trecho sem gravação confirmada, elas aparecem aqui e podem faltar nos totais.
    const [known, selection, unsaved] = await Promise.all([knownOperations(project, environment), resolveSelection(project, input, history), savedUntil(environment).then((confirmed) => unsavedStretches(environment, window, confirmed))])
    const filter = { project, environment, at: { $gte: new Date(window.from), $lt: new Date(window.to) }, ...(input.kind ? { kind: input.kind } : {}), ...selection.mongo(known) }
    const [items, count] = await Promise.all([
        ObservabilityEvidence.find(filter)
            .sort({ at: -1, _id: -1 })
            .skip((page - 1) * PAGE_SIZE)
            .limit(PAGE_SIZE)
            .maxTimeMS(READ_TIMEOUT_MS)
            .lean<(IObservabilityEvidence & { _id: unknown })[]>(),
        ObservabilityEvidence.countDocuments(filter).maxTimeMS(READ_TIMEOUT_MS),
    ])
    const gaps = [...selection.gaps, ...unsaved.gaps]
    if (window.from < now - EVIDENCE_RETENTION_DAYS * DAY_MS) gaps.push({ kind: "expired", message: `As ocorrências ficam guardadas por ${EVIDENCE_RETENTION_DAYS} dias.` })
    return {
        data: {
            ...empty,
            total: count,
            items: items.map((item) => ({
                id: String(item._id),
                ref: item.ref,
                at: item.at.toISOString(),
                operation: item.operation,
                ...describeOperation(project, item.operation),
                kind: item.kind,
                errorType: item.errorType,
                errorLabel: item.errorType ? errorTypeLabel(item.errorType) : null,
                status: item.status,
                durationMs: item.durationMs,
                releaseId: item.releaseId,
                releaseLabel: history.label(item.releaseId),
            })),
        },
        rows: [],
        coverage: unknown,
        approximate: false,
        sources: [mongodb],
        gaps,
    }
}

async function associations(context: ReadContext): Promise<ReadResult<ObservabilityData["associations"]>> {
    const { project, environment, window, history, input } = context
    const page = input.page ?? 1
    const { items, total: count, operations: found, linked } = await listAssociations(project, environment, history, input, { skip: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE })
    const changes = history.changes(window.from, window.to)
    const gaps = deliveryGaps(changes)
    if (changes.length > PAGE_SIZE) gaps.push({ kind: "limit", message: `Mostrando as ${PAGE_SIZE} trocas de versão mais recentes de ${changes.length}. Escolha um período menor para ver as demais.` })
    return {
        data: { items, total: count, page, pageSize: PAGE_SIZE, changes: changes.slice(0, PAGE_SIZE), operations: found, linked },
        rows: [],
        coverage: { state: "unknown", ratio: null },
        approximate: false,
        sources: [mongodb, ...deliverySource(changes)],
        gaps,
    }
}

const HOURLY = ["overview", "series", "operations", "compare"] as const
type HourlyQuery = (typeof HOURLY)[number]
/** Consultas somadas por hora. As demais leem registros com horário exato. */
const isHourly = (query: ObservabilityQuery): query is HourlyQuery => (HOURLY as readonly ObservabilityQuery[]).includes(query)

/** Resposta de um período sem nenhuma hora cheia: as mesmas recusas, o que não depende dos totais e nenhum número no lugar deles. */
function withoutHours(query: HourlyQuery, context: ReadContext): ReadResult<unknown> {
    const { input, scope, window, history } = context
    const coverage: CoverageDto = { state: "unknown", ratio: null }
    const side = (label: string, { from, to }: ReadWindow, releaseId: string | null = null): CompareSideDto => ({ label, from: new Date(from).toISOString(), to: new Date(to).toISOString(), releaseId, coverage })
    const release = (id = "") => {
        const spans = releaseWindows(context, id)
        return side(history.label(id) ?? id, { from: spans[0].from, to: spans[spans.length - 1].to }, id)
    }
    const compared = (): Pick<CompareDto, "a" | "b"> => {
        if (input.compareBy === "release") return { a: release(input.a), b: release(input.b) }
        // Sem totais por hora, o lado anterior não precisa começar numa hora cheia.
        const previous = { from: window.from - (window.to - window.from), to: window.from }
        assertPrevious(scope, previous)
        return { a: side("Período anterior", previous), b: side("Período escolhido", window) }
    }
    const data = {
        overview: () => ({ totals: [], worsened: [], changes: history.changes(window.from, window.to), behavior: null, release: history.current }),
        series: () => ({ layers: [] }),
        operations: () => ({ items: [], total: 0 }),
        compare: () => ({ ...compared(), totals: [], items: [] }),
    } satisfies { [Q in HourlyQuery]: () => ObservabilityData[Q] }
    return { data: data[query](), rows: [], coverage, approximate: false, sources: [mongodb], gaps: [] }
}

const READERS = { overview, series, operations, compare, evidence, associations } satisfies { [Q in Exclude<ObservabilityQuery, "projects">]: (context: ReadContext) => Promise<ReadResult<ObservabilityData[Q]>> }

/** A mesma pergunta sobre a mesma janela tem o mesmo id, em qualquer porta de entrada. */
function evidenceId(input: ObservabilityReadInput, window: ReadWindow | null): string {
    const { period: _period, from: _from, to: _to, ...question } = input
    const normalized = Object.entries(question)
        .filter(([, value]) => value !== undefined && !(Array.isArray(value) && value.length === 0))
        .map(([key, value]) => [key, Array.isArray(value) ? [...value].sort() : value])
        .sort(([a], [b]) => String(a).localeCompare(String(b)))
    const minute = window ? [window.from, Math.floor(window.to / 60_000)] : null
    return `obs_${createHash("sha256").update(JSON.stringify([normalized, minute])).digest("hex").slice(0, 16)}`
}

const UNIT = { count: "medições", duration: "ms", rate: "fração de 0 a 1" } as const

async function read(input: ObservabilityReadInput, scope: ObservabilityScope, now: number): Promise<ObservabilityEnvelope<unknown>> {
    await dbConnect()
    const generatedAt = new Date(now).toISOString()
    if (input.query === "projects") {
        const environment = discoveryEnvironment(scope, input.environment)
        // Aqui o projeto é só um filtro de acesso: quem lista vê apenas o que a concessão inclui.
        if (scope.kind === "grant") assertProject(scope, input.project ?? scope.projects[0], environment)
        if (scope.kind === "grant" || input.period || input.from) resolveWindow(input, scope, now)
        const at = { from: now, to: now }
        return {
            evidenceId: evidenceId({ ...input, environment }, at),
            query: input.query,
            project: null,
            environment,
            unit: UNIT,
            window: { from: generatedAt, to: generatedAt, timeZone: OBSERVABILITY_TIMEZONE, resolution: null },
            sample: [],
            coverage: { state: "unknown", ratio: null },
            approximate: false,
            sources: [mongodb],
            gaps: [],
            generatedAt,
            data: await listProjects(scope, environment, now),
        }
    }
    const project = input.project ?? ""
    const environment = input.environment ?? "production"
    // Primeiro o acesso: quem não pode ler não descobre se o projeto existe.
    assertProject(scope, project, environment)
    if (!TELEMETRY_PROJECTS.some(({ id }) => id === project)) throw new DomainError(404, "Projeto sem métricas mapeadas no Opex", "UNKNOWN_PROJECT")
    const exact = resolveWindow(input, scope, now)
    const { window: hours, gaps: left } = isHourly(input.query) ? hourlyWindow(exact, now) : { window: exact, gaps: [] }
    const window = hours ?? exact
    const history = await ReleaseHistory.load(project, environment, now, scopeRange(scope, now))
    const context: ReadContext = { input, scope, project, environment, window, now, history }
    const result: ReadResult<unknown> = hours === null && isHourly(input.query) ? withoutHours(input.query, context) : await READERS[input.query](context)
    const gaps = [...left, ...result.gaps]
    if (environment !== "production" && project !== "opex") gaps.push({ kind: "unsupported", message: "Só a produção deste projeto é medida." })
    return {
        evidenceId: evidenceId({ ...input, environment }, window),
        query: input.query,
        project,
        environment,
        unit: UNIT,
        window: { from: new Date(window.from).toISOString(), to: new Date(window.to).toISOString(), timeZone: OBSERVABILITY_TIMEZONE, resolution: result.resolution ?? null },
        sample: LAYERS.flatMap((layer) => {
            const rows = ofLayer(result.rows, layer)
            if (rows.length === 0) return []
            const { count, estimated, sampling } = statsOf(rows)
            return [{ layer, count, estimated, sampling }]
        }),
        coverage: result.coverage,
        approximate: result.approximate,
        sources: result.sources,
        gaps: gaps.filter((gap, index) => gaps.findIndex(({ message }) => message === gap.message) === index),
        generatedAt,
        data: result.data,
    }
}

export async function runObservabilityRead<Q extends ObservabilityQuery>(input: ObservabilityReadInput & { query: Q }, scope: ObservabilityScope, now = Date.now()): Promise<ObservabilityEnvelope<ObservabilityData[Q]>> {
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new DomainError(504, "A consulta demorou demais. Escolha um período menor", "TIMEOUT")), READ_TIMEOUT_MS)
    })
    try {
        return (await telemetry.measure(`observability.${input.query}.read` as const, () => Promise.race([read(input, scope, now), timeout]))) as ObservabilityEnvelope<ObservabilityData[Q]>
    } finally {
        clearTimeout(timer)
    }
}
