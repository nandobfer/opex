"use client"

import { Controller, type Control, type FieldErrors } from "react-hook-form"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { OptionTabs } from "@/components/ui/option-tabs"
import { TASK_AGENTIC_FLOW_LABELS, TASK_AGENTIC_FLOWS } from "@/features/tasks/constants"
import { DELIVERY_CRITERION_HINT, DELIVERY_CRITERION_LABEL, EPIC_EXECUTION_MODE_HINTS, EPIC_EXECUTION_MODE_LABELS, EPIC_EXECUTION_MODES, EPIC_FLOW_INHERIT_LABEL, MAX_PARALLEL_MAX, MAX_PARALLEL_MIN } from "../../execution/constants"
import type { EpicExecutionConfig } from "../../execution/schemas"

export interface EpicExecutionValues {
    execution: EpicExecutionConfig
}

interface EpicExecutionFieldsProps {
    control: Control<EpicExecutionValues>
    errors: FieldErrors<EpicExecutionValues>
    idPrefix: string
}

const MODES = EPIC_EXECUTION_MODES.map((value) => ({ value, label: EPIC_EXECUTION_MODE_LABELS[value] }))
const INHERIT = "inherit" as const
const FLOWS = [{ value: INHERIT, label: EPIC_FLOW_INHERIT_LABEL }, ...TASK_AGENTIC_FLOWS.map((value) => ({ value, label: TASK_AGENTIC_FLOW_LABELS[value] }))]

/** Como o épico conduz as entregas: modo, limite em paralelo e fluxo das mesas. */
export function EpicExecutionFields({ control, errors, idPrefix }: EpicExecutionFieldsProps) {
    const invalid = errors.execution?.maxParallel
    return (
        <>
            <Controller
                control={control}
                name="execution.mode"
                render={({ field }) => (
                    <Field id={`${idPrefix}-mode`} label="Modo de execução">
                        <OptionTabs id={`${idPrefix}-mode`} aria-label="Modo de execução" size="md" options={MODES} value={field.value} onChange={field.onChange} />
                        <p className="text-xs text-muted-foreground">{EPIC_EXECUTION_MODE_HINTS[field.value]}</p>
                    </Field>
                )}
            />
            <Field id={`${idPrefix}-parallel`} label="Limite de tarefas em paralelo" error={invalid?.message}>
                <Controller
                    control={control}
                    name="execution.maxParallel"
                    render={({ field }) => (
                        <Input
                            id={`${idPrefix}-parallel`}
                            type="number"
                            inputMode="numeric"
                            min={MAX_PARALLEL_MIN}
                            max={MAX_PARALLEL_MAX}
                            placeholder="Só o limite da central"
                            aria-invalid={invalid ? true : undefined}
                            aria-describedby={`${idPrefix}-parallel-hint`}
                            ref={field.ref}
                            name={field.name}
                            onBlur={field.onBlur}
                            value={field.value ?? ""}
                            onChange={(event) => field.onChange(event.target.value === "" ? null : Number(event.target.value))}
                        />
                    )}
                />
                <p id={`${idPrefix}-parallel-hint`} className="text-xs text-muted-foreground">
                    Vale só para a execução automática. As mesas que você abre continuam seguindo apenas o limite da central.
                </p>
            </Field>
            <Controller
                control={control}
                name="execution.flow"
                render={({ field }) => (
                    <Field id={`${idPrefix}-flow`} label="Fluxo das entregas">
                        <OptionTabs id={`${idPrefix}-flow`} aria-label="Fluxo das entregas" size="md" options={FLOWS} value={field.value ?? INHERIT} onChange={(value) => field.onChange(value === INHERIT ? null : value)} />
                        <p className="text-xs text-muted-foreground">O fluxo escolhido na própria tarefa vale antes do fluxo do épico.</p>
                    </Field>
                )}
            />
            <div className="rounded-md border bg-muted/30 p-3 text-sm">
                <p>
                    Uma entrega libera as próximas com: <strong>{DELIVERY_CRITERION_LABEL}</strong>
                </p>
                <p className="mt-1 text-xs text-muted-foreground">{DELIVERY_CRITERION_HINT}</p>
            </div>
        </>
    )
}
