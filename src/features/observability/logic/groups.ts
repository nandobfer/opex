import { MAX_LABEL_VALUES, type MetricGroupOutput } from "../project-schemas"
import { OPERATION_VALUE, type MetricCounter, type MetricGroup } from "../metric-types"
import type { MetricDto, ProjectIssue } from "../types"

/** Do formulário para o mapeamento gravado, conferindo cada escolha com o que o projeto expõe (funções puras). */

const TYPE_LABELS: Record<MetricDto["type"], string> = { counter: "um contador", sum: "uma soma", histogram: "um histograma" }

const counterOf = ({ metric, outcomeLabel, outcomes, outcome }: MetricGroupOutput["total"]): MetricCounter => ({ metric, outcomeLabel, outcomes: outcomeLabel ? outcomes : [], outcome: outcomeLabel ? null : outcome })

/** Sem os nomes exibidos, que não fazem parte da interpretação. */
export const groupOf = (input: MetricGroupOutput, id: string, limits: number[] | null): MetricGroup => ({
    id,
    layer: input.layer,
    operationLabel: input.operationLabel,
    single: input.operationLabel ? null : (input.single ?? "all"),
    total: counterOf(input.total),
    failures: input.failures && counterOf(input.failures),
    histogram: input.histogram,
    limits: input.histogram ? limits : null,
    durationSum: input.durationSum,
})

/** Id novo, nunca usado antes no projeto. */
export function newGroupId(layer: MetricGroup["layer"], used: Set<string>): string {
    const base = layer === "request" ? "http" : "op"
    let id = base
    for (let index = 2; used.has(id); index++) id = `${base}${index}`
    used.add(id)
    return id
}

export interface ResolvedGroups {
    groups: MetricGroup[]
    /** Escolhas novas que o projeto não expõe: impedem a gravação. */
    issues: ProjectIssue[]
    /** Escolhas já salvas que deixaram de aparecer: só avisam. */
    warnings: ProjectIssue[]
}

/** `ids` e `previous` seguem a ordem de `inputs`. As faixas do histograma vêm do Prometheus, nunca de quem edita. */
export function resolveGroups(inputs: readonly MetricGroupOutput[], ids: readonly string[], previous: readonly (MetricGroup | null)[], metrics: readonly MetricDto[]): ResolvedGroups {
    const result: ResolvedGroups = { groups: [], issues: [], warnings: [] }
    inputs.forEach((input, index) => {
        const before = previous[index]
        const check = (field: (string | number)[], name: string, type: MetricDto["type"], saved: string | null | undefined, labels: { path: (string | number)[]; name: string | null; saved: string | null | undefined }[]): MetricDto | null => {
            const report = (same: boolean, path: (string | number)[], message: string) => (same ? result.warnings : result.issues).push({ path: ["groups", index, ...path], message })
            const metric = metrics.find((item) => item.name === name && item.type === type)
            if (!metric) {
                const other = metrics.find((item) => item.name === name)
                report(saved === name, field, other ? `${name} é ${TYPE_LABELS[other.type]}, e aqui é preciso ${TYPE_LABELS[type]}` : saved === name ? `O projeto não expõe mais ${name}` : `O projeto não expõe ${name}`)
                // A métrica salva pode ter sumido por um tempo, mas um rótulo novo nela não tem como ser conferido.
                if (saved === name) for (const label of labels) if (label.name && label.name !== label.saved) report(false, label.path, `Não dá para conferir o rótulo ${label.name}: o projeto não expõe mais ${name}`)
                return null
            }
            for (const label of labels) {
                if (label.name && !metric.labels.some((item) => item.name === label.name)) report(saved === name && label.saved === label.name, label.path, `${name} não tem o rótulo ${label.name}`)
            }
            return metric
        }
        const operation = { path: ["operationLabel"], name: input.operationLabel, saved: before?.operationLabel }
        const total = check(["total", "metric"], input.total.metric, "counter", before?.total.metric, [operation, { path: ["total", "outcomeLabel"], name: input.total.outcomeLabel, saved: before?.total.outcomeLabel }])
        if (input.failures) check(["failures", "metric"], input.failures.metric, "counter", before?.failures?.metric, [operation, { path: ["failures", "outcomeLabel"], name: input.failures.outcomeLabel, saved: before?.failures?.outcomeLabel }])
        const histogram = input.histogram ? check(["histogram"], input.histogram, "histogram", before?.histogram, [operation]) : null
        if (histogram && !histogram.limits?.length) result.issues.push({ path: ["groups", index, "histogram"], message: `${histogram.name} não tem faixas` })
        if (input.durationSum) check(["durationSum"], input.durationSum, "sum", before?.durationSum, [operation])
        const separator = total?.labels.find(({ name }) => name === input.operationLabel)
        if (separator && (separator.truncated || separator.values.length > MAX_LABEL_VALUES)) {
            const known = before?.total.metric === input.total.metric && before.operationLabel === input.operationLabel
            ;(known ? result.warnings : result.issues).push({ path: ["groups", index, "operationLabel"], message: `${separator.name} tem mais de ${MAX_LABEL_VALUES} valores: escolha um rótulo com menos` })
        }
        const refused = separator?.values.filter((value) => !OPERATION_VALUE.test(value)) ?? []
        if (refused.length > 0) result.warnings.push({ path: ["groups", index, "operationLabel"], message: `${refused.length === 1 ? "Um valor fica" : `${refused.length} valores ficam`} de fora por ter espaços, acentos ou mais de 80 caracteres: ${refused.slice(0, 3).join(", ")}` })
        result.groups.push(groupOf(input, ids[index], histogram?.limits ?? (before?.histogram === input.histogram ? before.limits : null)))
    })
    return result
}

/** Valores de resultado que o projeto já expõe e ninguém classificou: hoje contam como erro não identificado. */
export function unclassifiedValues(inputs: readonly Pick<MetricGroupOutput, "total" | "failures">[], metrics: readonly MetricDto[]): { group: number; field: "total" | "failures"; values: string[] }[] {
    return inputs.flatMap((input, group) =>
        (["total", "failures"] as const).flatMap((field) => {
            const counter = input[field]
            if (!counter?.outcomeLabel) return []
            const known = new Set(counter.outcomes.map(({ value }) => value))
            const label = metrics.find(({ name, type }) => name === counter.metric && type === "counter")?.labels.find(({ name }) => name === counter.outcomeLabel)
            const values = label?.values.filter((value) => !known.has(value)) ?? []
            return values.length > 0 ? [{ group, field, values }] : []
        }),
    )
}
