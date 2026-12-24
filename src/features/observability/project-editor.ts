import { flaggedSections, formStatus, type FormStatus } from "@/components/form-page/form-status"
import { HOUR_MS, OBSERVABILITY_TIMEZONE } from "./constants"
import { groupOf } from "./logic/groups"
import { sameGroups } from "./logic/mapping"
import type { MetricOutcome } from "./metric-types"
import type { MetricGroupOutput, ObservabilityProjectValues, UpdateObservabilityProjectInput } from "./project-schemas"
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

/** Só os campos alterados: "manter o que estou editando" não desfaz o que outra pessoa mudou nos demais. */
export function changedFields(values: ObservabilityProjectValues, dirty: Partial<Record<keyof ObservabilityProjectValues, unknown>>, version: number): UpdateObservabilityProjectInput {
    const { project: _project, ...fields } = values
    return { version, ...Object.fromEntries(Object.entries(fields).filter(([field]) => dirty[field as keyof ObservabilityProjectValues])) }
}

const interpretation = (groups: readonly MetricGroupOutput[]) => groups.map((group, index) => groupOf(group, group.id ?? `novo${index}`, null))
/** A mudança altera os números, e não só os nomes exibidos. */
export const changesMapping = (before: readonly MetricGroupOutput[], after: readonly MetricGroupOutput[]) => !sameGroups(interpretation(before), interpretation(after))

const hourOf = new Intl.DateTimeFormat("pt-BR", { timeZone: OBSERVABILITY_TIMEZONE, hour: "2-digit", hourCycle: "h23" })
/** "hoje, 14h": o começo da hora corrente, quando uma mudança de mapeamento passa a valer. */
export const mappingStartLabel = (now: number) => `hoje, ${hourOf.format(new Date(Math.floor(now / HOUR_MS) * HOUR_MS)).replace(/\D/g, "")}h`

/** De onde sai o resultado de um grupo. `fixed` = tudo conta como um resultado só, sem contador de falhas. */
export type OutcomeSource = "label" | "failures" | "fixed" | "none"
export const outcomeSourceOf = ({ total, failures }: MetricGroupOutput): OutcomeSource => (failures ? "failures" : total.outcomeLabel ? "label" : total.outcome ? "fixed" : "none")
export type TimeSource = "histogram" | "sum" | "none"
export const timeSourceOf = ({ histogram, durationSum }: MetricGroupOutput): TimeSource => (histogram ? "histogram" : durationSum ? "sum" : "none")

export const singleId = (metric: string) => metric.replace(/_(?:total|count)$/, "").replace(/[^\w-]/g, "_").slice(0, 40)

type Names = MetricGroupOutput["names"]
export const UNNAMED_FEATURE = "Outros"

/** Nome igual ao valor e sem funcionalidade é o que já apareceria: não é gravado. */
export function withName(names: Names, value: string, patch: { label?: string; feature?: string }): Names {
    const current = names.find((item) => item.value === value)
    const next = { value, label: current?.label ?? value, feature: current?.feature ?? UNNAMED_FEATURE, ...patch }
    const plain = (next.label === "" || next.label === value) && (next.feature === "" || next.feature === UNNAMED_FEATURE)
    if (plain && !current) return names
    if (plain && patch.label !== "" && patch.feature !== "") return names.filter((item) => item !== current)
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
