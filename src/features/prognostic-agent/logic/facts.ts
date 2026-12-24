import type { CompareDto, ComparisonDto, ComparisonRowDto, CoverageDto, EvidenceDto, ObservabilityEnvelope, OperationsDto, OverviewDto, StatsDto } from "@/features/observability/types"
import { LAYER_LABELS, type ObservabilityEnvironment } from "@/features/observability/constants"
import type { MetricLayer } from "@/features/observability/metric-types"
import type { ObservabilityReadInput } from "@/features/observability/schemas"
import type { FactReading } from "../constants"
import type { FactDraft, FactDto, FactMetric, FactReference, FactUnit, FactView } from "../types"
import { provesZero } from "./precheck"

/**
 * Transforma as respostas da E05 em fatos com id. O agente cita só os ids: valor, unidade, período, denominador e referência
 * mostrados no relatório vêm sempre daqui, nunca do texto dele.
 */

export interface FactContext {
    /** Diferencia recortes que mudam o valor (versões e tarefas do filtro). */
    filter: string
    /** Entrega dona da operação neste recorte; `null` = fica no épico. */
    ownerOf: (operation: string) => string | null
    /** Consulta feita: fica guardada com o fato para abrir o mesmo recorte depois. */
    input: ViewInput
}

export type ViewInput = Pick<ObservabilityReadInput, "query"> & Partial<Pick<ObservabilityReadInput, "releases" | "features" | "operations" | "tasks" | "epics" | "compareBy" | "a" | "b" | "kind">>

const TABS: Partial<Record<ObservabilityReadInput["query"], FactView["tab"]>> = { operations: "operacoes", compare: "comparar", evidence: "evidencias" }

/** `operation` troca a lista pedida pela operação do fato: o valor é o mesmo e a tela já abre nela. */
export function viewOf({ query, releases = [], features = [], operations = [], tasks = [], epics = [], compareBy, a, b, kind }: ViewInput, { from, to }: { from: string; to: string }, operation: string | null = null): FactView {
    return { tab: TABS[query] ?? "geral", from, to, releases, features, operations: operation ? [operation] : operations, tasks, epics, versions: query === "compare" && compareBy === "release" && a && b ? { a, b } : null, kind: query === "evidence" ? (kind ?? null) : null }
}

interface Subject {
    operation: string | null
    label: string
    layer: MetricLayer | null
}

type Envelope = Pick<ObservabilityEnvelope<unknown>, "evidenceId" | "query" | "project" | "environment" | "window" | "coverage" | "approximate" | "gaps">

interface Side {
    stats: StatsDto
    label: string
    from: string
    to: string
    view?: FactView
}

interface ReferenceSide extends Side {
    coverage: CoverageDto
    gaps: Envelope["gaps"]
    /** Por que a contagem dos dois lados não pode ser comparada; `null` = pode. */
    uneven: string | null
}

/** Zero sem coleta comprovada não é uma medição. */
const measuredCount = (count: number, coverage: CoverageDto, gaps: Envelope["gaps"]) => (count === 0 && !provesZero(coverage, gaps) ? null : count)
const UNPROVEN_ZERO = "Zero não comprovado: faltou coleta em parte do recorte."

/** A mudança na contagem continua no mesmo sentido mesmo se o que faltou coletar tivesse o mesmo ritmo do resto? */
function outweighsMissing(count: number, ratio: number | null, before: number, beforeRatio: number | null): boolean {
    if (!ratio || !beforeRatio) return false
    return count < before ? count / ratio < before : count === before || count > before / beforeRatio
}

const METRIC_NAMES: Record<FactMetric, string> = { usage: "Uso", error_rate: "Taxa de erro", average: "Tempo médio", p50: "Tempo mediano (p50)", p95: "Tempo no p95", occurrences: "Ocorrências", pageviews: "Visitas", event: "Evento" }

const keyOf = (parts: readonly (string | null)[]) => parts.map((part) => part ?? "").join("|")

function base(envelope: Envelope, subject: Subject, context: FactContext, side: Pick<Side, "from" | "to">, coverage: CoverageDto) {
    return {
        projectId: envelope.project ?? "",
        environment: (envelope.environment ?? "production") as ObservabilityEnvironment,
        layer: subject.layer,
        operation: subject.operation,
        taskId: subject.operation ? context.ownerOf(subject.operation) : null,
        window: { from: side.from, to: side.to },
        coverage,
        approximate: envelope.approximate,
        evidenceId: envelope.evidenceId,
        query: envelope.query,
        view: viewOf(context.input, envelope.window, subject.operation),
    }
}

/** Fatos de um conjunto de medições: uso, taxa de erro e tempos. Sem denominador ou sem medição, o fato não existe. */
function statsFacts(envelope: Envelope, subject: Subject, context: FactContext, current: Side, reference: ReferenceSide | null, coverage: CoverageDto, extra: { verdict: FactDraft["verdict"]; gaps: string[] }): FactDraft[] {
    const common = base(envelope, subject, context, current, coverage)
    const { stats } = current
    const make = (metric: FactMetric, value: number | null, unit: FactUnit, denominator: number | null, before: { value: number | null; denominator: number | null; comparable?: boolean } | null, gaps: string[] = []): FactDraft => {
        const compared: FactReference | null = reference && before ? { label: reference.label, comparable: true, ...before, from: reference.from, to: reference.to, view: reference.view ?? null } : null
        return {
            ...common,
            key: keyOf([common.projectId, common.environment, metric, subject.layer, subject.operation, current.from, current.to, context.filter, compared?.from ?? null, compared?.to ?? null]),
            metric,
            label: `${METRIC_NAMES[metric]}: ${subject.label}`,
            value,
            unit,
            denominator,
            reference: compared,
            verdict: metric === "error_rate" && compared ? extra.verdict : null,
            sampling: stats.sampling,
            source: envelope.approximate ? "prometheus" : "mongodb",
            gaps: [...extra.gaps, ...gaps],
        }
    }
    const before = reference?.stats ?? null
    const count = measuredCount(stats.count, coverage, envelope.gaps)
    const countBefore = reference && measuredCount(reference.stats.count, reference.coverage, reference.gaps)
    const uneven = count === null || countBefore === null || !reference ? null : (reference.uneven ?? (outweighsMissing(count, coverage.ratio, countBefore, reference.coverage.ratio) ? null : "A falta de coleta pode explicar a diferença na contagem."))
    const facts = [make("usage", count, "medições", null, before && { value: countBefore, denominator: null, comparable: uneven === null }, [...(count === null ? [UNPROVEN_ZERO] : []), ...(uneven ? [uneven] : [])])]
    if (stats.errorRate !== null) facts.push(make("error_rate", stats.errorRate, "fração", stats.attempts, before && { value: before.errorRate, denominator: before.attempts }))
    if (stats.averageMs !== null) facts.push(make("average", stats.averageMs, "ms", stats.count, before && { value: before.averageMs, denominator: before.count }))
    for (const metric of ["p50", "p95"] as const) {
        const percentile = stats[metric]
        if (percentile) facts.push(make(metric, percentile.ms, "ms", stats.count, before && { value: before[metric]?.ms ?? null, denominator: before.count }, percentile.above ? ["O valor passou da última faixa medida: é o mínimo."] : []))
    }
    return facts
}

const totalsLabel = (layer: MetricLayer) => `${LAYER_LABELS[layer]} (projeto inteiro)`

export function factsFromCompare(envelope: ObservabilityEnvelope<CompareDto>, context: FactContext): FactDraft[] {
    const { a, b, totals, items } = envelope.data
    const { compareBy, releases = [], tasks = [], epics = [] } = context.input
    // Versões, tarefas e épicos ficam tempos diferentes no ar em cada lado: as taxas se comparam, as contagens não.
    const sameTime = compareBy !== "release" && [releases, tasks, epics].every(({ length }) => length === 0) && Date.parse(a.to) - Date.parse(a.from) === Date.parse(b.to) - Date.parse(b.from)
    const uneven = sameTime ? null : "Os lados podem ter ficado tempos diferentes no ar: a contagem não mostra se o uso subiu ou desceu."
    const build = (subject: Subject, row: ComparisonDto) =>
        statsFacts(envelope, subject, context, { stats: row.b, label: b.label, from: b.from, to: b.to }, { stats: row.a, label: a.label, from: a.from, to: a.to, coverage: a.coverage, gaps: envelope.gaps, uneven }, b.coverage, { verdict: row.verdict, gaps: row.alerts })
    // Com filtro de operação, os totais repetem as operações escolhidas e não falam do projeto.
    const whole = envelope.data.totals.length > 0 && context.filter === "" ? totals.flatMap((row) => build({ operation: null, label: totalsLabel(row.layer), layer: row.layer }, row)) : []
    return [...whole, ...items.flatMap((row) => build({ operation: row.operation, label: row.label, layer: row.layer }, row))]
}

/** Medições de uma entrega nas versões em que ela esteve no ar, contra uma referência lida à parte. */
export function factsFromExposure(envelope: Envelope, rows: readonly ComparisonRowDto[], context: FactContext, coverage: CoverageDto, reference: (Omit<ReferenceSide, "stats" | "view"> & { input: ViewInput }) | null): FactDraft[] {
    return rows.flatMap((row) => {
        const before = reference && { ...reference, stats: row.a, view: viewOf(reference.input, reference, row.operation) }
        return statsFacts(envelope, { operation: row.operation, label: row.label, layer: row.layer }, context, { stats: row.b, label: "Período escolhido", from: envelope.window.from, to: envelope.window.to }, before, coverage, { verdict: row.verdict, gaps: [...(before ? row.alerts : []), ...envelope.gaps.map(({ message }) => message)] })
    })
}

export function factsFromOperations(envelope: ObservabilityEnvelope<OperationsDto>, context: FactContext): FactDraft[] {
    return envelope.data.items.flatMap((row) => statsFacts(envelope, { operation: row.operation, label: row.label, layer: row.layer }, context, { stats: row, label: "Período", ...envelope.window }, null, envelope.coverage, { verdict: null, gaps: [] }))
}

/** Comportamento do Umami: contagens do site inteiro, nunca de uma entrega. */
export function factsFromOverview(envelope: ObservabilityEnvelope<OverviewDto>, context: FactContext): FactDraft[] {
    const { behavior } = envelope.data
    if (!behavior) return []
    const length = Date.parse(envelope.window.to) - Date.parse(envelope.window.from)
    const previous = { from: new Date(Date.parse(envelope.window.from) - length).toISOString(), to: envelope.window.from }
    const make = (metric: "pageviews" | "event", name: string, value: number, before: number | null): FactDraft => ({
        ...base(envelope, { operation: null, label: name, layer: null }, context, envelope.window, { state: "unknown", ratio: null }),
        key: keyOf([envelope.project, envelope.environment, metric, name, envelope.window.from, envelope.window.to]),
        metric,
        label: `${METRIC_NAMES[metric]}: ${name}`,
        // O Umami responde zero também quando o site não enviou nada.
        value: value === 0 ? null : value,
        unit: metric === "event" ? "eventos" : "visitas",
        denominator: null,
        reference: before === null ? null : { label: "Período anterior", value: before === 0 ? null : before, denominator: null, comparable: true, ...previous, view: null },
        verdict: null,
        sampling: null,
        source: "umami",
        gaps: [],
    })
    return [make("pageviews", "site inteiro", behavior.pageviews, behavior.previousPageviews), ...behavior.events.slice(0, 20).map(({ name, count }) => make("event", name, count, null))]
}

/** Ocorrências individuais agrupadas: a lista crua não vira fato. */
export function factsFromEvidence(envelope: ObservabilityEnvelope<EvidenceDto>, context: FactContext, subject: { label: string; operation: string | null; kind: "error" | "slow" | null }): FactDraft[] {
    if (envelope.gaps.some(({ kind }) => kind === "unsupported")) return []
    const total = measuredCount(envelope.data.total, envelope.coverage, envelope.gaps)
    const name = subject.kind === "slow" ? "Ocorrências lentas" : subject.kind === "error" ? "Ocorrências de erro" : "Ocorrências"
    return [
        {
            ...base(envelope, { operation: subject.operation, label: subject.label, layer: null }, context, envelope.window, envelope.coverage),
            key: keyOf([envelope.project, envelope.environment, "occurrences", subject.kind, subject.operation ?? subject.label, envelope.window.from, envelope.window.to, context.filter]),
            metric: "occurrences",
            label: `${name}: ${subject.label}`,
            value: total,
            unit: "ocorrências",
            denominator: null,
            reference: null,
            verdict: null,
            sampling: null,
            source: "mongodb",
            gaps: [...(total === null ? [UNPROVEN_ZERO] : []), ...envelope.gaps.map(({ message }) => message)],
        },
    ]
}

const number = (value: number, digits = 0) => value.toLocaleString("pt-BR", { maximumFractionDigits: digits })

export function formatValue(value: number, unit: FactUnit): string {
    if (unit === "fração") return `${number(value * 100, value < 0.1 ? 2 : 1)}%`
    if (unit === "ms") return value >= 1_000 ? `${number(value / 1_000, 2)} s` : `${number(value)} ms`
    return `${number(value)} ${unit}`
}

/** "2,5% de 400 medições". */
export const formatMeasure = ({ value, unit, denominator }: Pick<FactDto, "value" | "unit" | "denominator">) => value === null ? "sem medição" : `${formatValue(value, unit)}${denominator === null ? "" : ` de ${number(denominator)} medições`}`

const day = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
export const formatRange = ({ from, to }: { from: string; to: string }) => `${day.format(new Date(from))} a ${day.format(new Date(to))}`

export function formatReference(fact: Pick<FactDto, "reference" | "unit">): string | null {
    if (!fact.reference) return null
    const { label, value, denominator } = fact.reference
    return `${label}: ${formatMeasure({ value, unit: fact.unit, denominator })}`
}

const VERDICTS = { worse: "piorou além do que o acaso explica", better: "melhorou além do que o acaso explica", inconclusive: "comparação inconclusiva" } as const
export const verdictText = (verdict: FactDto["verdict"]) => (verdict ? VERDICTS[verdict] : null)

/** Sentido da mudança em relação à referência; `null` = sem medição, sem referência equivalente ou sem mudança. */
export function directionOf({ value, reference }: Pick<FactDto, "value" | "reference">): "up" | "down" | null {
    if (value === null || !reference?.comparable || reference.value === null || reference.value === value) return null
    return value > reference.value ? "up" : "down"
}

/** A frase factual do achado: só valores, unidade e comparação do fato gravado. */
export function claimText(fact: FactDto, reading: FactReading): string {
    const measure = formatMeasure(fact)
    if (reading === "value") return [`${fact.label}: ${measure}.`, ...(fact.value ? [] : fact.gaps)].join(" ")
    const verdict = verdictText(fact.verdict)
    return `${fact.label}: ${reading === "up" ? "subiu" : "desceu"} para ${measure} (${formatReference(fact)})${verdict ? `; ${verdict}` : ""}.`
}

/** Uma linha por fato, no texto entregue ao agente. */
export function factLine(fact: FactDto, codeOf: (taskId: string) => string | null): string {
    const parts = [
        `${fact.id}`,
        fact.label,
        formatMeasure(fact),
        formatRange(fact.window),
        formatReference(fact),
        verdictText(fact.verdict),
        `atribuição: ${(fact.taskId && codeOf(fact.taskId)) || "épico"}`,
        fact.coverage.ratio === null ? null : `cobertura ${formatValue(fact.coverage.ratio, "fração")}`,
        fact.sampling !== null && fact.sampling < 1 ? `amostragem ${formatValue(fact.sampling, "fração")}` : null,
        fact.gaps.length ? `limites: ${fact.gaps.join(" ")}` : null,
    ]
    return parts.filter(Boolean).join(" | ")
}
