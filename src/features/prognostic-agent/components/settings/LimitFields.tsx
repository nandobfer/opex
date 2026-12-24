"use client"

import { Controller, type UseFormReturn } from "react-hook-form"
import { Field } from "@/components/ui/field"
import { FORM_GRID } from "@/components/ui/form-grid"
import { Input } from "@/components/ui/input"
import type { PrognosticLimits, PrognosticSettings } from "../../schemas"

const FIELDS: { name: keyof PrognosticLimits; label: string; placeholder?: string; step?: string }[] = [
    { name: "maxMinutes", label: "Duração máxima (minutos)" },
    { name: "maxSteps", label: "Passos do agente" },
    { name: "maxTokens", label: "Tokens" },
    { name: "maxCostUsd", label: "Teto em dólares", placeholder: "Sem teto", step: "0.01" },
]

/** Limites de uma análise. O teto vazio significa sem teto; os demais são obrigatórios. */
export function LimitFields({ form, idPrefix }: { form: UseFormReturn<PrognosticSettings>; idPrefix: string }) {
    const errors = form.formState.errors.limits
    return (
        <div className="space-y-2">
            <div className={FORM_GRID}>
                {FIELDS.map(({ name, label, placeholder, step }) => (
                    <Field key={name} id={`${idPrefix}-${name}`} label={label} error={errors?.[name]?.message}>
                        <Controller
                            control={form.control}
                            name={`limits.${name}`}
                            render={({ field }) => (
                                <Input
                                    ref={field.ref}
                                    id={`${idPrefix}-${name}`}
                                    type="number"
                                    inputMode="decimal"
                                    min={0}
                                    step={step ?? "1"}
                                    placeholder={placeholder}
                                    aria-invalid={Boolean(errors?.[name])}
                                    value={typeof field.value === "number" && !Number.isNaN(field.value) ? field.value : ""}
                                    onBlur={field.onBlur}
                                    onChange={(event) => field.onChange(event.target.value === "" ? (name === "maxCostUsd" ? null : Number.NaN) : event.target.valueAsNumber)}
                                />
                            )}
                        />
                    </Field>
                ))}
            </div>
            <p className="text-xs text-muted-foreground">Ao atingir um limite, a análise para. O teto em dólares só funciona no motor Opex com um modelo de preço conhecido.</p>
        </div>
    )
}
