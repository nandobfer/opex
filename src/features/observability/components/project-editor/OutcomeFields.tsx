"use client"

import { Badge } from "@/components/ui/badge"
import { OptionTabs } from "@/components/ui/option-tabs"
import { METRIC_OUTCOME_LABELS, METRIC_OUTCOMES } from "../../metric-types"
import { labelValues, outcomeSourceOf, withOutcome, withOutcomeLabel, withOutcomeSource, type OutcomeSource } from "../../project-editor"
import type { MetricGroupOutput } from "../../project-schemas"
import type { MetricDto } from "../../types"
import { labelOptions, metricOptions, type GroupFieldsProps } from "./group-fields"
import { EditorField, PickerField } from "./PickerField"

type Counter = MetricGroupOutput["total"]

const SOURCES: readonly { value: OutcomeSource; label: string }[] = [
    { value: "label", label: "Rótulo da métrica" },
    { value: "failures", label: "Métrica de falhas" },
    { value: "fixed", label: "Sempre o mesmo" },
    { value: "none", label: "Não informado" },
]
const OUTCOME_OPTIONS = METRIC_OUTCOMES.map((value) => ({ value, label: METRIC_OUTCOME_LABELS[value] }))

/** O que cada valor do rótulo de resultado significa. Um valor sem significado conta como erro não identificado. */
function OutcomeMeanings({ counter, metric, locked, error, onChange }: { counter: Counter; metric: MetricDto | undefined; locked: boolean; error?: string; onChange: (counter: Counter) => void }) {
    const values = labelValues(metric, counter.outcomeLabel, counter.outcomes.map(({ value }) => value))
    if (values.length === 0) return <p className="text-xs text-muted-foreground">Este rótulo ainda não tem valores. Eles aparecem aqui depois do primeiro uso.</p>
    return (
        <EditorField label="Significado de cada valor" error={error}>
            <ul className="divide-y rounded-md border">
                {values.map(({ value, exposed }) => {
                    const outcome = counter.outcomes.find((item) => item.value === value)?.outcome ?? null
                    return (
                        <li key={value} className="flex flex-col gap-2 p-2 lg:flex-row lg:items-center">
                            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                <span className="break-all font-mono text-xs">{value}</span>
                                {!outcome && <Badge variant="warning">Sem significado</Badge>}
                                {!exposed && <Badge variant="outline">Não aparece mais</Badge>}
                            </span>
                            <OptionTabs size="xs" aria-label={`Significado de ${value}`} className="flex-wrap" disabled={locked} options={OUTCOME_OPTIONS} value={outcome} onChange={(next) => onChange({ ...counter, outcomes: withOutcome(counter.outcomes, value, next) })} />
                        </li>
                    )
                })}
            </ul>
        </EditorField>
    )
}

/** De onde sai o resultado (concluída, erro, cancelada) das operações do grupo. */
export function OutcomeFields({ group, metrics, locked, problem, onChange }: GroupFieldsProps) {
    const { total, failures } = group
    const source = outcomeSourceOf(group)
    const find = (name: string) => metrics.find((item) => item.name === name && item.type === "counter")
    const labelPicker = (field: "total" | "failures", counter: Counter, label: string, optional: boolean) => {
        const metric = find(counter.metric)
        const change = (next: Counter) => onChange({ [field]: next })
        return (
            <>
                <PickerField
                    label={label}
                    placeholder={optional ? "Nenhum rótulo" : "Escolha o rótulo"}
                    emptyText="Esta métrica não tem rótulos"
                    value={counter.outcomeLabel || null}
                    options={labelOptions(metric).filter(({ value }) => value !== group.operationLabel)}
                    onPick={(name) => change(withOutcomeLabel(counter, name, metric))}
                    onClear={optional ? () => change({ ...withOutcomeLabel(counter, null, metric), outcome: "failure" }) : undefined}
                    disabled={locked}
                    error={problem(field, "outcomeLabel")}
                />
                {counter.outcomeLabel && <OutcomeMeanings counter={counter} metric={metric} locked={locked} error={problem(field, "outcomes")} onChange={change} />}
            </>
        )
    }
    return (
        <div className="space-y-4">
            <EditorField label="Resultado" hint={source === "none" ? "O uso é contado, mas o painel fica sem taxa de erros." : undefined}>
                <OptionTabs aria-label="De onde vem o resultado" className="flex-wrap" disabled={locked} options={SOURCES} value={source} onChange={(next) => next !== source && onChange(withOutcomeSource(group, next, metrics))} />
            </EditorField>
            {source === "label" && labelPicker("total", total, "Rótulo do resultado", false)}
            {source === "fixed" && (
                <EditorField label="Tudo nesta métrica conta como" error={problem("total", "outcome")}>
                    <OptionTabs size="xs" aria-label="Resultado de tudo nesta métrica" className="flex-wrap" disabled={locked} options={OUTCOME_OPTIONS} value={total.outcome} onChange={(outcome) => onChange({ total: { ...total, outcome } })} />
                </EditorField>
            )}
            {failures && (
                <>
                    <PickerField
                        label="Métrica de falhas"
                        placeholder="Escolha a métrica"
                        emptyText="Nenhum outro contador neste projeto"
                        value={failures.metric || null}
                        options={metricOptions(metrics, "counter").filter(({ value }) => value !== total.metric)}
                        onPick={(metric) => onChange({ failures: { metric, outcomeLabel: null, outcomes: [], outcome: "failure" } })}
                        disabled={locked}
                        hint="As falhas já precisam estar incluídas no total."
                        error={problem("failures", "metric")}
                    />
                    {failures.metric && labelPicker("failures", failures, "Rótulo com o tipo da falha", true)}
                    {failures.metric && !failures.outcomeLabel && (
                        <EditorField label="Cada falha conta como" error={problem("failures", "outcome")}>
                            <OptionTabs size="xs" aria-label="O que cada falha significa" className="flex-wrap" disabled={locked} options={OUTCOME_OPTIONS.filter(({ value }) => value !== "ok")} value={failures.outcome} onChange={(outcome) => onChange({ failures: { ...failures, outcome } })} />
                        </EditorField>
                    )}
                </>
            )}
        </div>
    )
}
