import { runObservabilityRead } from "@/features/observability/server/contract"
import type { ObservabilityScope } from "@/features/observability/server/scope"
import { compareStats } from "@/features/observability/logic/compare"
import { statsOf } from "@/features/observability/logic/merge"
import type { CompareDto, ComparisonRowDto, CoverageDto, ObservabilityEnvelope, OperationDto, OperationsDto } from "@/features/observability/types"
import { DomainError } from "@/lib/api/route"
import { loggerFor } from "@/lib/logger"
import { HOUR_MS } from "../constants"
import { factsFromCompare, factsFromExposure, factsFromOverview, type ViewInput } from "../logic/facts"
import type { Stability } from "../logic/health"
import { checkTarget, exposureIn, floorHour, hoursOf, joinCoverage, provesStability, provesZero, referenceOf, spanOf, type Stretch } from "../logic/precheck"
import { levelOf } from "../logic/comparison"
import type { DeliveryScopeDto, EvidenceCheckDto, FactDraft, OperationBaseline } from "../types"
import type { AnalysisWindow, OperationOwnership, OperationRef } from "./scope"
import { errorForLog } from "./log"

/** Coleta sem IA: lê as medições pelo contrato da E05, monta os fatos e decide se há base para cada entrega. */

const log = loggerFor({ feature: "prognostic-agent" })
/** Limite de itens por filtro no contrato da E05. */
const OPERATIONS_PER_READ = 50

export type GrantScope = Extract<ObservabilityScope, { kind: "grant" }>

export interface CollectInput {
    scope: GrantScope
    window: AnalysisWindow
    epic: { code: string; title: string }
    deliveries: readonly DeliveryScopeDto[]
    ownership: OperationOwnership
    /** Medições exigidas por operação; ausente = o mínimo do Opex. */
    minSample?: number
    /** Só confere se há base, sem ler o contexto do projeto. */
    checkOnly?: boolean
    signal: AbortSignal
    /** Chamado a cada conferência, com todas até ali e antes do passo dela: é o que resta se a coleta for interrompida. */
    onCheck: (checks: readonly EvidenceCheckDto[]) => Promise<void>
    onStep: (label: string, kind?: "read" | "warning") => Promise<void>
}

export interface Collected {
    checks: EvidenceCheckDto[]
    facts: FactDraft[]
    stability: Stability
    baseline: OperationBaseline[]
}

const iso = (at: number) => new Date(at).toISOString()
export const hoursBetween = ({ from, to }: { from: string; to: string }) => Math.floor((Date.parse(to) - Date.parse(from)) / HOUR_MS)

export interface Reading<T> {
    items: T[]
    failure: string | null
}

const chunksOf = (operations: readonly OperationRef[]) => Array.from({ length: Math.ceil(operations.length / OPERATIONS_PER_READ) }, (_, index) => operations.slice(index * OPERATIONS_PER_READ, (index + 1) * OPERATIONS_PER_READ).map(({ operation }) => operation))

/** Lê em blocos de operações. Uma falha da fonte vira motivo; só o cancelamento interrompe a coleta. */
export async function readChunks<T>({ signal }: Pick<CollectInput, "signal">, project: string, operations: readonly OperationRef[], read: (operations: string[]) => Promise<T>): Promise<Reading<T>> {
    const items: T[] = []
    try {
        for (const chunk of chunksOf(operations)) {
            signal.throwIfAborted()
            items.push(await read(chunk))
        }
        return { items, failure: null }
    } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof DomainError)) log.error({ ...errorForLog(error), project }, "[prognostic] falha na coleta")
        return { items, failure: error instanceof DomainError ? `As medições não puderam ser lidas: ${error.message}.` : "As medições não puderam ser lidas agora." }
    }
}

const rangeOf = (project: string, { from, to }: Stretch) => ({ project, environment: "production" as const, from: iso(from), to: iso(to) })
const statsIn = (items: readonly OperationDto[], operation: string) => items.find((item) => item.operation === operation)

/** Medições de cada operação nos dois lados, com a comparação da E05. */
function rowsBetween(current: readonly OperationDto[], before: readonly OperationDto[], coverage: { a: CoverageDto; b: CoverageDto }): ComparisonRowDto[] {
    return [...new Set([...current, ...before].map(({ operation }) => operation))].map((operation) => {
        const { label, feature, featureLabel, layer } = (statsIn(current, operation) ?? statsIn(before, operation)) as OperationDto
        return { operation, label, feature, featureLabel, layer, ...compareStats(statsIn(before, operation) ?? statsOf([]), statsIn(current, operation) ?? statsOf([]), coverage.a, coverage.b) }
    })
}

/** Lê a entrega só nas versões em que ela esteve no ar. A cobertura é a desses trechos. */
export async function readOnAir({ scope, signal }: Pick<CollectInput, "scope" | "signal">, taskId: string, project: string, stretches: readonly Stretch[], operations: string[]) {
    const read = async (range: Stretch) => {
        signal.throwIfAborted()
        return runObservabilityRead({ query: "operations", operations, tasks: [taskId], ...rangeOf(project, range) }, scope)
    }
    const envelope = await read(spanOf(stretches) as Stretch)
    const parts: { stretch: Stretch; coverage: CoverageDto }[] = []
    for (const stretch of stretches) parts.push({ stretch, coverage: stretches.length === 1 ? envelope.coverage : (await read(stretch)).coverage })
    return { envelope, coverage: joinCoverage(parts) ?? envelope.coverage }
}

interface ExposureRead {
    envelope: ObservabilityEnvelope<OperationsDto>
    coverage: CoverageDto
    /** Horas no ar no período. */
    hours: number
    before: { envelope: ObservabilityEnvelope<OperationsDto>; input: ViewInput; uneven: string | null; hours: number | null } | null
    rows: ComparisonRowDto[]
}

/**
 * Lê a entrega com o filtro de tarefa da E05: só contam as versões em que ela esteve no ar, então o uso depois de um rollback não
 * entra. A cobertura é a dos trechos em que ela esteve no ar.
 */
async function readExposure({ scope, window, signal }: CollectInput, delivery: DeliveryScopeDto, project: string, stretches: readonly Stretch[], operations: string[]): Promise<ExposureRead> {
    const own = { query: "operations" as const, operations, tasks: [delivery.taskId] }
    const { envelope, coverage } = await readOnAir({ scope, signal }, delivery.taskId, project, stretches, operations)
    // A referência tem o tempo que a entrega ficou no ar, não o do primeiro ao último trecho.
    const hours = hoursOf(stretches)
    const reference = referenceOf(hours * HOUR_MS, window, delivery.publishedAt as string)
    const referenceHours = reference && hoursOf(reference.exposed ? exposureIn(delivery.exposure, reference) : [reference])
    const uneven = referenceHours === hours ? null : `A entrega ficou ${hours} h no ar e a referência tem ${referenceHours} h: a contagem não mostra se o uso subiu ou desceu.`
    const input = reference?.exposed ? own : { query: "operations" as const, operations }
    signal.throwIfAborted()
    const before = reference ? { envelope: await runObservabilityRead({ ...input, ...rangeOf(project, reference) }, scope), input, uneven, hours: referenceHours } : null
    return { envelope, coverage, hours, before, rows: rowsBetween(envelope.data.items, before?.envelope.data.items ?? [], { a: before?.envelope.coverage ?? { state: "unknown", ratio: null }, b: coverage }) }
}

/** Nível de cada operação medida, dos dois lados, para as análises seguintes compararem. */
const baselineOf = (project: string, taskId: string, reads: readonly ExposureRead[]): OperationBaseline[] =>
    reads.flatMap(({ envelope, coverage, hours, before, rows }) =>
        rows.map(({ operation, label, layer, a, b }) => ({ taskId, projectId: project, operation, label, layer, before: before && levelOf(a, before.envelope.coverage, before.envelope.window, before.hours), after: levelOf(b, coverage, envelope.window, hours) })),
    )

async function collectDelivery(input: CollectInput, delivery: DeliveryScopeDto) {
    const { ownership, window } = input
    const operations = ownership.exclusive.get(delivery.taskId) ?? []
    const project = delivery.project?.id ?? null
    const stretches = delivery.publishedAt ? exposureIn(delivery.exposure, window) : []
    const readable = project !== null && stretches.length > 0 && operations.length > 0
    const { items: reads, failure }: Reading<ExposureRead> = readable ? await readChunks(input, project, operations, (chunk) => readExposure(input, delivery, project, stretches, chunk)) : { items: [], failure: null }
    const rows = reads.length > 0 ? reads.flatMap((read) => read.rows) : null
    const check = checkTarget({
        taskId: delivery.taskId,
        code: delivery.code,
        title: delivery.title,
        hasProject: project !== null,
        publishedAt: delivery.publishedAt,
        hoursOnAir: delivery.publishedAt ? hoursOf(stretches) : null,
        operations,
        shared: ownership.shared.get(delivery.taskId) ?? [],
        rows,
        coverage: reads[0]?.coverage ?? null,
        minSample: input.minSample,
        inherited: ownership.inherited.get(delivery.taskId),
        zeroProven: reads.length > 0 && failure === null && reads.every(({ coverage, envelope }) => provesZero(coverage, envelope.gaps)),
        failure,
    })
    const owned = new Set(operations.map(({ operation }) => operation))
    const facts = reads.flatMap(({ envelope, coverage, before, rows: compared }) =>
        factsFromExposure(
            envelope,
            compared,
            { filter: `tasks:${delivery.taskId}`, ownerOf: (operation) => (owned.has(operation) ? delivery.taskId : null), input: { query: "operations", tasks: [delivery.taskId] } },
            coverage,
            before && { label: before.input.tasks ? "Período anterior" : "Antes da publicação", from: before.envelope.window.from, to: before.envelope.window.to, coverage: before.envelope.coverage, gaps: before.envelope.gaps, uneven: before.uneven, input: before.input },
        ),
    )
    const first = reads[0]
    const stability = rows && first?.before ? provesStability(rows, { a: first.before.envelope.coverage, b: first.coverage }) : { ok: false, reason: "Sem medições para comparar." }
    return { check, facts, stability, baseline: project ? baselineOf(project, delivery.taskId, reads) : [] }
}

/** Sinais compartilhados ou sem vínculo confirmado: valem para o épico, nunca para uma entrega. */
async function collectEpic(input: CollectInput) {
    const { ownership, window, epic, deliveries } = input
    // Horas cheias: a hora incompleta do fim ficaria de fora dos totais do mesmo jeito.
    const range = { from: window.from, to: floorHour(window.to) }
    const readings: Reading<{ envelope: ObservabilityEnvelope<CompareDto>; input: ViewInput }>[] = []
    for (const [project, operations] of ownership.epic) {
        readings.push(
            await readChunks(input, project, operations, async (chunk) => {
                const question = { query: "compare" as const, operations: chunk }
                return { envelope: await runObservabilityRead({ ...question, ...rangeOf(project, range) }, input.scope), input: question }
            }),
        )
    }
    const reads = readings.flatMap(({ items }) => items)
    const envelopes = reads.map(({ envelope }) => envelope)
    const rows = envelopes.flatMap(({ data }) => data.items)
    const check = checkTarget({
        taskId: null,
        code: null,
        title: epic.title,
        hasProject: deliveries.some(({ project }) => project !== null),
        publishedAt: null,
        hoursOnAir: null,
        operations: [...ownership.epic.values()].flat(),
        shared: [],
        rows: envelopes.length > 0 ? rows : null,
        coverage: envelopes.map(({ coverage }) => coverage).sort((a, b) => (a.ratio ?? -1) - (b.ratio ?? -1))[0] ?? null,
        zeroProven: envelopes.length > 0 && readings.every(({ failure }) => failure === null) && envelopes.every(({ coverage, gaps }) => provesZero(coverage, gaps)),
        failure: readings.find(({ failure }) => failure)?.failure ?? null,
        minSample: input.minSample,
    })
    const baseline = reads.flatMap(({ envelope }) =>
        envelope.data.items.map(
            ({ operation, label, layer, a, b }): OperationBaseline => ({
                taskId: null,
                projectId: envelope.project ?? "",
                operation,
                label,
                layer,
                before: levelOf(a, envelope.data.a.coverage, envelope.data.a, hoursBetween(envelope.data.a)),
                after: levelOf(b, envelope.data.b.coverage, envelope.data.b, hoursBetween(envelope.data.b)),
            }),
        ),
    )
    return { check, baseline, facts: reads.flatMap(({ envelope, input: question }) => factsFromCompare(envelope, { filter: "operations", ownerOf: () => null, input: question })) }
}

/** Contexto do projeto inteiro: totais e comportamento. Uma falha aqui não impede a análise. */
async function collectContext({ scope, window, signal, onStep }: CollectInput, project: string): Promise<FactDraft[]> {
    const range = { project, environment: "production" as const, from: iso(window.from), to: iso(floorHour(window.to)) }
    const context = { filter: "", ownerOf: () => null }
    const compared = { ...context, input: { query: "compare" as const } }
    const seen = { ...context, input: { query: "overview" as const } }
    try {
        signal.throwIfAborted()
        const totals = factsFromCompare(await runObservabilityRead({ query: "compare", ...range }, scope), compared).filter(({ operation }) => operation === null)
        signal.throwIfAborted()
        return [...totals, ...factsFromOverview(await runObservabilityRead({ query: "overview", ...range }, scope), seen)]
    } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof DomainError)) log.error({ ...errorForLog(error), project }, "[prognostic] falha ao ler o contexto do projeto")
        await onStep("Totais do projeto indisponíveis nesta análise", "warning")
        return []
    }
}

export async function collectEvidence(input: CollectInput): Promise<Collected> {
    const checks: EvidenceCheckDto[] = []
    const facts: FactDraft[] = []
    const baseline: OperationBaseline[] = []
    const stability: Record<string, { ok: boolean; reason: string }> = {}
    const conclude = async (check: EvidenceCheckDto, label: string) => {
        checks.push(check)
        await input.onCheck([...checks])
        await input.onStep(`${label}: ${check.ready ? "com base para avaliar" : "sem base suficiente"}`, "read")
    }
    for (const delivery of input.deliveries) {
        input.signal.throwIfAborted()
        const found = await collectDelivery(input, delivery)
        facts.push(...found.facts)
        baseline.push(...found.baseline)
        stability[delivery.taskId] = found.stability
        await conclude(found.check, delivery.code)
    }
    const epic = await collectEpic(input)
    facts.push(...epic.facts)
    baseline.push(...epic.baseline)
    await conclude(epic.check, "Sinais do épico")
    // Sem base em nenhum alvo a análise termina aqui: não há por que ler o contexto.
    if (!input.checkOnly && checks.some(({ ready }) => ready)) {
        for (const project of new Set(input.deliveries.flatMap((delivery) => delivery.project?.id ?? []))) facts.push(...(await collectContext(input, project)))
    }
    return { checks, facts, stability, baseline }
}
