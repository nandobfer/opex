import { flaggedSections, formStatus, type FormStatus } from "@/components/form-page/form-status"
import { HOUR_MS, OBSERVABILITY_TIMEZONE } from "./constants"
import { groupOf } from "./logic/groups"
import { sameGroups } from "./logic/mapping"
import { suggestGroups, suggestOutcomes } from "./logic/suggest"
import type { MetricOutcome } from "./metric-types"
import type { MetricGroupOutput, ObservabilityProjectForm, ObservabilityProjectValues, UpdateObservabilityProjectInput } from "./project-schemas"
import type { MetricDto, ObservabilityProjectDetailDto } from "./types"

/** Regras puras da página Novo/Editar projeto (OPE-283): seções, valores iniciais e o que cada escolha muda no grupo. */

export const PROJECT_FORM_SECTIONS = ["projeto", "fontes", "metricas"] as const
export type ProjectFormSection = (typeof PROJECT_FORM_SECTIONS)[number]
export const PROJECT_SECTIONS = [...PROJECT_FORM_SECTIONS, "conferencia"] as const
export type ProjectSection = (typeof PROJECT_SECTIONS)[number]
export const PROJECT_SECTION_LABELS: Record<ProjectSection, string> = { projeto: "Projeto", fontes: "Fontes", metricas: "Métricas", conferencia: "Conferência" }

const FIELD_SECTION: Record<keyof ObservabilityProjectValues, ProjectFormSection> = { project: "projeto", name: "projeto", websiteId: "fontes", environmentId: "fontes", repository: "fontes", groups: "metricas", sdkNames: "metricas" }

export const projectSectionAnchor = (section: ProjectSection) => `projeto-${section}`
export const projectSections = (tree: unknown): ProjectFormSection[] => flaggedSections(tree, FIELD_SECTION, PROJECT_FORM_SECTIONS)
export const projectEditorStatus = (input: { dirty: ProjectFormSection[]; errors: ProjectFormSection[]; creating: boolean }): FormStatus<ProjectFormSection> => formStatus({ ...input, labels: PROJECT_SECTION_LABELS, creatingText: "Projeto ainda não cadastrado" })

export const EMPTY_PROJECT: ObservabilityProjectValues = { project: "", name: "", websiteId: null, environmentId: null, repository: null, groups: [], sdkNames: [] }

export const projectFormValues = ({ id, name, website, environment, repository, groups, sdkNames }: ObservabilityProjectDetailDto): ObservabilityProjectValues => ({ project: id, name, websiteId: website?.id ?? null, environmentId: environment?.id ?? null, repository, groups, sdkNames })

/**
 * Só os campos alterados: "manter o que estou editando" não desfaz o que outra pessoa mudou nos demais. Compara com o que foi
 * carregado, e não com os campos marcados na última renderização: salvar logo depois de digitar perderia a mudança.
 */
export function changedFields(values: ObservabilityProjectValues, current: ObservabilityProjectForm, loaded: ObservabilityProjectValues, version: number): UpdateObservabilityProjectInput {
    const { project: _project, ...fields } = values
    const changed = (field: keyof ObservabilityProjectValues) => JSON.stringify(current[field]) !== JSON.stringify(loaded[field])
    return { version, ...Object.fromEntries(Object.entries(fields).filter(([field]) => changed(field as keyof ObservabilityProjectValues))) }
}

type NameEntry = MetricGroupOutput["names"][number]

/** O que só um lado mudou vale; o que os dois mudaram fica como está na tela. */
function mergeFields<T extends object>(base: T | undefined, mine: T, theirs: T): T {
    return Object.fromEntries((Object.keys(theirs) as (keyof T)[]).map((key) => [key, JSON.stringify(mine[key]) === JSON.stringify(base?.[key]) ? theirs[key] : mine[key]])) as T
}

/** Junta duas edições da mesma lista, item a item. A ordem é a do cadastro atual, com os meus itens novos no fim. */
function mergeList<T extends object>(base: readonly T[], mine: readonly T[], theirs: readonly T[], keyOf: (item: T) => string | null, merge: (base: T | undefined, mine: T, theirs: T) => T): T[] {
    const find = (list: readonly T[], item: T) => (keyOf(item) === null ? undefined : list.find((other) => keyOf(other) === keyOf(item)))
    const kept = theirs.flatMap((item) => {
        const own = find(mine, item)
        const before = find(base, item)
        if (own) return [merge(before, own, item)]
        return before ? [] : [item]
    })
    // Fora do cadastro atual: o que eu criei, ou o que o outro lado removeu e eu alterei.
    return [...kept, ...mine.filter((item) => !find(theirs, item) && JSON.stringify(find(base, item)) !== JSON.stringify(item))]
}

const mergeNames = (base: readonly NameEntry[], mine: readonly NameEntry[], theirs: readonly NameEntry[]) => mergeList(base, mine, theirs, ({ value }) => value, mergeFields)

/** As escolhas de um grupo só fazem sentido juntas: valem inteiras de um lado. Os nomes exibidos se juntam um a um. */
const mergeGroup = (base: MetricGroupOutput | undefined, mine: MetricGroupOutput, theirs: MetricGroupOutput): MetricGroupOutput => ({
    ...(base && !changesMapping([base], [mine]) ? theirs : mine),
    names: mergeNames(base?.names ?? [], mine.names, theirs.names),
})

/** "Manter o que estou editando": refaz as minhas mudanças (de `base` para `mine`) sobre o cadastro como ele está agora. */
export const rebaseProject = (base: ObservabilityProjectValues, mine: ObservabilityProjectValues, theirs: ObservabilityProjectValues): ObservabilityProjectValues => ({
    ...mergeFields(base, mine, theirs),
    // Um grupo que o outro lado removeu e eu alterei volta como grupo novo: o id antigo não é reutilizado.
    groups: mergeList(base.groups, mine.groups, theirs.groups, ({ id }) => id, mergeGroup).map((group) => (group.id === null || theirs.groups.some(({ id }) => id === group.id) ? group : { ...group, id: null })),
    sdkNames: mergeNames(base.sdkNames, mine.sdkNames, theirs.sdkNames),
})

/** Métricas que os dois lados mudaram de formas diferentes: ao manter a edição, vale o que está na tela. */
export function conflictingMetrics(base: ObservabilityProjectValues, mine: ObservabilityProjectValues, theirs: ObservabilityProjectValues): string[] {
    const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)
    const disputed = (before: unknown, own: unknown, other: unknown) => differs(before, own) && differs(before, other) && differs(own, other)
    return base.groups.flatMap((group) => {
        const own = mine.groups.find(({ id }) => id === group.id)
        const other = theirs.groups.find(({ id }) => id === group.id)
        const nameOf = (side: MetricGroupOutput | undefined, value: string) => side?.names.find((name) => name.value === value)
        const values = new Set([group, own, other].flatMap((side) => side?.names.map(({ value }) => value) ?? []))
        const conflict = own && other ? disputed({ ...group, names: null }, { ...own, names: null }, { ...other, names: null }) || [...values].some((value) => disputed(nameOf(group, value), nameOf(own, value), nameOf(other, value))) : disputed(group, own, other)
        return conflict ? [(own ?? group).total.metric] : []
    })
}

const interpretation = (groups: readonly MetricGroupOutput[]) => groups.map((group, index) => groupOf(group, group.id ?? `novo${index}`, null))
/** A mudança altera os números, e não só os nomes exibidos. */
export const changesMapping = (before: readonly MetricGroupOutput[], after: readonly MetricGroupOutput[]) => !sameGroups(interpretation(before), interpretation(after))

const hourOf = new Intl.DateTimeFormat("pt-BR", { timeZone: OBSERVABILITY_TIMEZONE, hour: "2-digit", hourCycle: "h23" })
/** "hoje, 14h": o começo da hora corrente, quando uma mudança de mapeamento passa a valer. */
export const mappingStartLabel = (now: number) => `hoje, ${hourOf.format(new Date(Math.floor(now / HOUR_MS) * HOUR_MS)).replace(/\D/g, "")}h`

/** De onde sai o resultado de um grupo. `fixed` = tudo conta como um resultado só, sem contador de falhas. */
export type OutcomeSource = "label" | "failures" | "fixed" | "none"
export const outcomeSourceOf = ({ total, failures }: MetricGroupOutput): OutcomeSource => (failures ? "failures" : total.outcomeLabel !== null ? "label" : total.outcome ? "fixed" : "none")
export type TimeSource = "histogram" | "sum" | "none"
export const timeSourceOf = ({ histogram, durationSum }: MetricGroupOutput): TimeSource => (histogram !== null ? "histogram" : durationSum !== null ? "sum" : "none")

export const singleId = (metric: string) => metric.replace(/_(?:total|count)$/, "").replace(/[^\w-]/g, "_").slice(0, 40)

type Names = MetricGroupOutput["names"]
export const UNNAMED_FEATURE = "Outros"

/** Nome igual ao valor e sem funcionalidade é o que já apareceria: não é gravado. */
export function withName(names: Names, value: string, patch: { label?: string; feature?: string }): Names {
    const current = names.find((item) => item.value === value)
    const next = { value, label: current?.label ?? value, feature: current?.feature ?? UNNAMED_FEATURE, ...patch }
    const plain = (next.label === "" || next.label === value) && (next.feature === "" || next.feature === UNNAMED_FEATURE)
    // Apagado, o campo fica vazio até a pessoa digitar outro nome: o schema pede o que falta.
    if (plain && patch.label !== "" && patch.feature !== "") return current ? names.filter((item) => item !== current) : names
    return current ? names.map((item) => (item === current ? next : item)) : [...names, next]
}

type Outcomes = MetricGroupOutput["total"]["outcomes"]
export function withOutcome(outcomes: Outcomes, value: string, outcome: MetricOutcome | null): Outcomes {
    const rest = outcomes.filter((item) => item.value !== value)
    if (!outcome) return rest
    return outcomes.some((item) => item.value === value) ? outcomes.map((item) => (item.value === value ? { value, outcome } : item)) : [...rest, { value, outcome }]
}

/** Valores do rótulo que o projeto expõe agora e, depois deles, os já classificados que sumiram. */
export function labelValues(metric: MetricDto | undefined, label: string | null, saved: readonly string[]): { value: string; exposed: boolean }[] {
    const exposed = metric?.labels.find(({ name }) => name === label)?.values ?? []
    return [...exposed.map((value) => ({ value, exposed: true })), ...saved.filter((value) => !exposed.includes(value)).map((value) => ({ value, exposed: false }))]
}

const NO_OUTCOME = { outcomeLabel: null, outcomes: [], outcome: null }
const hasLabel = (metric: MetricDto | undefined, label: string | null) => !label || Boolean(metric?.labels.some(({ name }) => name === label))

/** Grupo de um contador, já com o que os nomes do projeto sugerem. */
export function groupFor(metric: string, metrics: readonly MetricDto[]): MetricGroupOutput {
    const suggestion = suggestGroups(metrics).find(({ total }) => total.metric === metric)
    return suggestion ?? { id: null, layer: "operation", operationLabel: null, single: singleId(metric), total: { metric, ...NO_OUTCOME }, failures: null, histogram: null, durationSum: null, names: [] }
}

/** Troca o contador. O que já foi escolhido fica se os rótulos existirem na métrica nova (ex.: ela só mudou de nome). */
export function withCounter(group: MetricGroupOutput, name: string, metrics: readonly MetricDto[]): MetricGroupOutput {
    const metric = metrics.find((item) => item.name === name && item.type === "counter")
    if (hasLabel(metric, group.operationLabel) && hasLabel(metric, group.total.outcomeLabel)) return { ...group, total: { ...group.total, metric: name } }
    return { ...groupFor(name, metrics), id: group.id, names: group.names }
}

export const withOperationLabel = (group: MetricGroupOutput, label: string | null): Partial<MetricGroupOutput> => ({ operationLabel: label, single: label ? null : (group.single ?? singleId(group.total.metric)) })

export const withOutcomeLabel = (counter: MetricGroupOutput["total"], label: string | null, metric: MetricDto | undefined): MetricGroupOutput["total"] => ({
    ...counter,
    ...NO_OUTCOME,
    outcomeLabel: label,
    outcomes: suggestOutcomes(metric?.labels.find(({ name }) => name === label)?.values ?? []),
})

/** Escolha vazia (`""`) é recusada pelo schema: a tela mostra o campo a preencher em vez de salvar pela metade. */
export function withOutcomeSource(group: MetricGroupOutput, source: OutcomeSource, metrics: readonly MetricDto[]): Partial<MetricGroupOutput> {
    const metric = group.total.metric
    const suggestion = groupFor(metric, metrics)
    if (source === "label") return { failures: null, total: suggestion.total.outcomeLabel && suggestion.total.outcomeLabel !== group.operationLabel ? suggestion.total : { metric, ...NO_OUTCOME, outcomeLabel: "" } }
    if (source === "failures") return { total: { metric, ...NO_OUTCOME, outcome: "ok" }, failures: suggestion.failures ?? { metric: "", ...NO_OUTCOME, outcome: "failure" } }
    return { failures: null, total: { metric, ...NO_OUTCOME, outcome: source === "fixed" ? "ok" : null } }
}

export function withTimeSource(group: MetricGroupOutput, source: TimeSource, metrics: readonly MetricDto[]): Partial<MetricGroupOutput> {
    const suggestion = groupFor(group.total.metric, metrics)
    return { histogram: source === "histogram" ? (suggestion.histogram ?? "") : null, durationSum: source === "sum" ? (suggestion.durationSum ?? "") : null }
}
