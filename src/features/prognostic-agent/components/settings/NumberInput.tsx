"use client"

import type { ComponentProps } from "react"
import { Input } from "@/components/ui/input"

interface NumberInputProps extends Omit<ComponentProps<typeof Input>, "value" | "onChange" | "type"> {
    value: number | null | undefined
    /** Vazio vira `null` no campo opcional; nos demais, `NaN`, para a validação pedir o valor. */
    onChange: (value: number | null) => void
    optional?: boolean
}

/** Campo numérico dos formulários do agente. */
export const NumberInput = ({ value, onChange, optional = false, ...props }: NumberInputProps) => (
    <Input
        type="number"
        inputMode="decimal"
        min={0}
        step="1"
        {...props}
        value={typeof value === "number" && !Number.isNaN(value) ? value : ""}
        onChange={(event) => onChange(event.target.value === "" ? (optional ? null : Number.NaN) : event.target.valueAsNumber)}
    />
)
