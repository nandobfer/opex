"use client"

import { Controller, type Control, type FieldErrors } from "react-hook-form"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ColorPaletteField } from "@/features/color-palette/components/ColorPaletteField"
import type { ColumnIcon } from "@/features/tasks/board"
import { ColumnIconField } from "@/features/tasks/components/ColumnIconField"

export interface EpicAppearanceValues {
    color: string
    icon: ColumnIcon
    columnName: string
}

interface EpicAppearanceFieldsProps {
    /** Controle do formulário que contém os três campos. */
    control: Control<EpicAppearanceValues>
    errors: FieldErrors<EpicAppearanceValues>
    idPrefix: string
    showColumnName?: boolean
}

/** Nome da coluna, cor e ícone do épico. */
export function EpicAppearanceFields({ control, errors, idPrefix, showColumnName = true }: EpicAppearanceFieldsProps) {
    return (
        <>
            {showColumnName && (
                <Field id={`${idPrefix}-column`} label="Nome da coluna" error={errors.columnName?.message}>
                    <Controller control={control} name="columnName" render={({ field }) => <Input id={`${idPrefix}-column`} placeholder="Ex.: Novo editor" aria-invalid={errors.columnName ? true : undefined} {...field} />} />
                </Field>
            )}
            <Field id={`${idPrefix}-color`} label="Cor" error={errors.color?.message}>
                <Controller control={control} name="color" render={({ field }) => <ColorPaletteField id={`${idPrefix}-color`} value={field.value || null} onChange={(next) => next && field.onChange(next)} />} />
            </Field>
            <Field id={`${idPrefix}-icon`} label="Ícone">
                <Controller control={control} name="icon" render={({ field }) => <ColumnIconField id={`${idPrefix}-icon`} value={field.value} onChange={field.onChange} />} />
            </Field>
        </>
    )
}
