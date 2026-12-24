import { runObservabilityRead } from "@/features/observability/server/contract"
import type { ObservabilityScope } from "@/features/observability/server/scope"
import type { CompareDto, ObservabilityEnvelope } from "@/features/observability/types"
import { DomainError } from "@/lib/api/route"
import { loggerFor } from "@/lib/logger"
import { factsFromCompare, factsFromOverview } from "../logic/facts"
import type { Stability } from "../logic/health"
import { checkTarget, deliveryWindow, provesStability } from "../logic/precheck"
import type { DeliveryScopeDto, EvidenceCheckDto, FactDraft } from "../types"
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
    signal: AbortSignal
    onStep: (label: string, kind?: "read" | "warning") => Promise<void>
}

export interface Collected {
    checks: EvidenceCheckDto[]
    facts: FactDraft[]
    stability: Stability
}

const iso = (at: number) => new Date(at).toISOString()

interface Comparison {
    envelopes: ObservabilityEnvelope<CompareDto>[]
    failure: string | null
}

async function compareOperations({ scope, signal }: Pick<CollectInput, "scope" | "signal">, project: string, operations: readonly OperationRef[], window: { from: number; to: number }): Promise<Comparison> {
    const envelopes: ObservabilityEnvelope<CompareDto>[] = []
    try {
        for (let index = 0; index < operations.length; index += OPERATIONS_PER_READ) {
            signal.throwIfAborted()
            const chunk = operations.slice(index, index + OPERATIONS_PER_READ).map(({ operation }) => operation)
            envelopes.push(await runObservabilityRead({ query: "compare", project, environment: "production", from: iso(window.from), to: iso(window.to), operations: chunk }, scope))
        }
        return { envelopes, failure: null }
    } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof DomainError)) log.error({ ...errorForLog(error), project }, "[prognostic] falha na coleta")
        return { envelopes, failure: error instanceof DomainError ? `As medições não puderam ser lidas: ${error.message}.` : "As medições não puderam ser lidas agora." }
    }
}

const rowsOf = ({ envelopes }: Comparison) => (envelopes.length > 0 ? envelopes.flatMap(({ data }) => data.items) : null)
const coverageOf = ({ envelopes }: Comparison) => envelopes[0]?.coverage ?? null

async function collectDelivery(input: CollectInput, delivery: DeliveryScopeDto) {
    const { ownership, window } = input
    const operations = ownership.exclusive.get(delivery.taskId) ?? []
    const project = delivery.project?.id ?? null
    const own = delivery.publishedAt ? deliveryWindow(window, delivery.publishedAt) : null
    const readable = project !== null && own !== null && own.to > own.from && operations.length > 0
    const comparison = readable ? await compareOperations(input, project, operations, own) : { envelopes: [], failure: null }
    const rows = rowsOf(comparison)
    const check = checkTarget({
        taskId: delivery.taskId,
        code: delivery.code,
        title: delivery.title,
        hasProject: project !== null,
        publishedAt: delivery.publishedAt,
        windowTo: window.to,
        operations,
        shared: ownership.shared.get(delivery.taskId) ?? [],
        rows,
        coverage: coverageOf(comparison),
        failure: comparison.failure,
    })
    const owned = new Set(operations.map(({ operation }) => operation))
    const facts = comparison.envelopes.flatMap((envelope) => factsFromCompare(envelope, { filter: "operations", ownerOf: (operation) => (owned.has(operation) ? delivery.taskId : null) }))
    const first = comparison.envelopes[0]?.data
    const stability = rows && first ? provesStability(rows, { a: first.a.coverage, b: first.b.coverage }) : { ok: false, reason: "Sem medições para comparar." }
    return { check, facts, stability }
}

/** Sinais compartilhados ou sem vínculo confirmado: valem para o épico, nunca para uma entrega. */
async function collectEpic(input: CollectInput) {
    const { ownership, window, epic, deliveries } = input
    const comparisons: Comparison[] = []
    for (const [project, operations] of ownership.epic) comparisons.push(await compareOperations(input, project, operations, window))
    const envelopes = comparisons.flatMap((comparison) => comparison.envelopes)
    const rows = envelopes.flatMap(({ data }) => data.items)
    const check = checkTarget({
        taskId: null,
        code: null,
        title: epic.title,
        hasProject: deliveries.some(({ project }) => project !== null),
        publishedAt: null,
        windowTo: window.to,
        operations: [...ownership.epic.values()].flat(),
        shared: [],
        rows: envelopes.length > 0 ? rows : null,
        coverage: envelopes.map(({ coverage }) => coverage).sort((a, b) => (a.ratio ?? -1) - (b.ratio ?? -1))[0] ?? null,
        failure: comparisons.find(({ failure }) => failure)?.failure ?? null,
    })
    return { check, facts: envelopes.flatMap((envelope) => factsFromCompare(envelope, { filter: "operations", ownerOf: () => null })) }
}

/** Contexto do projeto inteiro: totais e comportamento. Uma falha aqui não impede a análise. */
async function collectContext({ scope, window, signal, onStep }: CollectInput, project: string): Promise<FactDraft[]> {
    const range = { project, environment: "production" as const, from: iso(window.from), to: iso(window.to) }
    const context = { filter: "", ownerOf: () => null }
    try {
        signal.throwIfAborted()
        const totals = factsFromCompare(await runObservabilityRead({ query: "compare", ...range }, scope), context).filter(({ operation }) => operation === null)
        signal.throwIfAborted()
        return [...totals, ...factsFromOverview(await runObservabilityRead({ query: "overview", ...range }, scope), context)]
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
    const stability: Record<string, { ok: boolean; reason: string }> = {}
    for (const delivery of input.deliveries) {
        input.signal.throwIfAborted()
        const found = await collectDelivery(input, delivery)
        checks.push(found.check)
        facts.push(...found.facts)
        stability[delivery.taskId] = found.stability
        await input.onStep(`${delivery.code}: ${found.check.ready ? "com base para avaliar" : "sem base suficiente"}`, "read")
    }
    const epic = await collectEpic(input)
    checks.push(epic.check)
    facts.push(...epic.facts)
    await input.onStep(`Sinais do épico: ${epic.check.ready ? "com base para avaliar" : "sem base suficiente"}`, "read")
    // Sem base em nenhum alvo a análise termina aqui: não há por que ler o contexto.
    if (checks.some(({ ready }) => ready)) {
        for (const project of new Set(input.deliveries.flatMap((delivery) => delivery.project?.id ?? []))) facts.push(...(await collectContext(input, project)))
    }
    return { checks, facts, stability }
}
