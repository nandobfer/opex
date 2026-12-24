"use client"

import { motion } from "framer-motion"
import { Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { FORM_GRID } from "@/components/ui/form-grid"
import { OptionTabs } from "@/components/ui/option-tabs"
import type { MetricLayer } from "../../metric-types"
import { labelValues, timeSourceOf, withCounter, withOperationLabel, withTimeSource, type TimeSource } from "../../project-editor"
import { labelOptions, metricOptions, type GroupFieldsProps } from "./group-fields"
import { OperationNames } from "./OperationNames"
import { OutcomeFields } from "./OutcomeFields"
import { EditorField, PickerField, SuggestedBadge } from "./PickerField"

const LAYERS: readonly { value: MetricLayer; label: string }[] = [
    { value: "operation", label: "Ação do produto" },
    { value: "request", label: "Chamada HTTP" },
]
const TIMES: readonly { value: TimeSource; label: string }[] = [
    { value: "histogram", label: "Histograma" },
    { value: "sum", label: "Soma das durações" },
    { value: "none", label: "Nenhum" },
]
const TIME_HINT: Record<TimeSource, string> = { histogram: "Dá a média e os percentis.", sum: "Dá só a média: os percentis precisam de um histograma.", none: "O painel fica sem tempo de resposta." }

interface MetricGroupCardProps extends GroupFieldsProps {
    suggested: boolean
    /** Contadores que outros grupos já usam. */
    taken: ReadonlySet<string>
    onRemove: () => void
}

/** Um grupo do mapeamento: o que conta o uso, como separar as operações, o resultado e o tempo. */
export function MetricGroupCard({ suggested, taken, onRemove, ...fields }: MetricGroupCardProps) {
    const { group, metrics, locked, problem, onChange } = fields
    const { total, operationLabel, single, histogram, durationSum, names } = group
    const metric = metrics.find((item) => item.name === total.metric && item.type === "counter")
    const time = timeSourceOf(group)
    const saved = names.map(({ value }) => value)
    const values = operationLabel ? labelValues(metric, operationLabel, saved) : single ? [{ value: single, exposed: true }] : []
    return (
        <motion.li initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18 }} className="space-y-4 rounded-lg border p-3 sm:p-4" aria-label={`Métrica ${total.metric}`}>
            <div className="flex items-center gap-2">
                <h3 className="min-w-0 flex-1 break-all font-mono text-sm font-medium">{total.metric}</h3>
                {suggested && <SuggestedBadge />}
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive" aria-label={`Remover ${total.metric}`} title="Remover" disabled={locked} onClick={onRemove}>
                    <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
            </div>
            <div className={FORM_GRID}>
                <PickerField
                    label="Contador de uso"
                    placeholder="Escolha a métrica"
                    emptyText="Nenhum contador neste projeto"
                    value={total.metric}
                    options={metricOptions(metrics, "counter").filter(({ value }) => value === total.metric || !taken.has(value))}
                    onPick={(name) => name !== total.metric && onChange(withCounter(group, name, metrics))}
                    disabled={locked}
                    error={problem("total", "metric")}
                />
                <PickerField
                    label="Rótulo que separa as operações"
                    placeholder="Uma operação só"
                    emptyText="Esta métrica não tem rótulos"
                    value={operationLabel}
                    options={labelOptions(metric).filter(({ value }) => value !== total.outcomeLabel)}
                    onPick={(label) => onChange(withOperationLabel(group, label))}
                    onClear={() => onChange(withOperationLabel(group, null))}
                    disabled={locked}
                    error={problem("operationLabel")}
                />
            </div>
            <EditorField label="O que esta métrica conta" hint="Ações e chamadas HTTP são medidas diferentes do mesmo uso e nunca se somam.">
                <OptionTabs aria-label="O que esta métrica conta" disabled={locked} options={LAYERS} value={group.layer} onChange={(layer) => onChange({ layer })} />
            </EditorField>
            <OutcomeFields {...fields} />
            <EditorField label="Tempo de resposta" hint={TIME_HINT[time]}>
                <OptionTabs aria-label="De onde vem o tempo de resposta" disabled={locked} options={TIMES} value={time} onChange={(next) => next !== time && onChange(withTimeSource(group, next, metrics))} />
            </EditorField>
            {time === "histogram" && <PickerField label="Histograma das durações" placeholder="Escolha o histograma" emptyText="Nenhum histograma neste projeto" value={histogram || null} options={metricOptions(metrics, "histogram")} onPick={(name) => onChange({ histogram: name })} disabled={locked} error={problem("histogram")} />}
            {time === "sum" && <PickerField label="Soma das durações" placeholder="Escolha a métrica" emptyText="Nenhuma soma neste projeto" value={durationSum || null} options={metricOptions(metrics, "sum")} onPick={(name) => onChange({ durationSum: name })} disabled={locked} error={problem("durationSum")} />}
            <OperationNames values={values} names={names} problem={(index, field) => problem("names", index, field)} onChange={(next) => onChange({ names: next })} />
        </motion.li>
    )
}
