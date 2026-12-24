import type { MetricGroupOutput } from "../../project-schemas"
import type { MetricDto } from "../../types"
import type { FieldOption } from "../FieldPicker"

export interface GroupFieldsProps {
    group: MetricGroupOutput
    metrics: readonly MetricDto[]
    /** O mapeamento não pode mudar aqui (ex.: na prévia). Os nomes exibidos continuam editáveis. */
    locked: boolean
    /** Problema num campo do grupo, do formulário ou da conferência. */
    problem: (...path: (string | number)[]) => string | undefined
    onChange: (patch: Partial<MetricGroupOutput>) => void
}

export const metricOptions = (metrics: readonly MetricDto[], type: MetricDto["type"]): FieldOption[] => metrics.filter((metric) => metric.type === type).map(({ name, help }) => ({ value: name, label: name, description: help ?? undefined }))

const VALUES_SHOWN = 4
export const labelOptions = (metric: MetricDto | undefined): FieldOption[] =>
    (metric?.labels ?? []).map(({ name, values, truncated }) => ({ value: name, label: name, description: truncated ? "Valores demais para separar" : `${values.slice(0, VALUES_SHOWN).join(", ")}${values.length > VALUES_SHOWN ? ` e mais ${values.length - VALUES_SHOWN}` : ""}` }))
