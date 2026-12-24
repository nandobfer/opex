"use client"

import type { ReactNode } from "react"
import { X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { FieldTrigger } from "@/components/ui/field-trigger"
import { Label } from "@/components/ui/label"
import { SearchPicker } from "@/components/ui/search-picker"
import type { FieldOption } from "../FieldPicker"

export const SuggestedBadge = () => (
    <Badge variant="secondary" className="px-1.5 py-0 text-[10px] font-medium">
        Sugerido
    </Badge>
)

/** Rótulo, "Sugerido", conteúdo, explicação e erro de um campo do cadastro. */
export function EditorField({ label, htmlFor, suggested, hint, error, children }: { label: string; htmlFor?: string; suggested?: boolean; hint?: ReactNode; error?: string; children: ReactNode }) {
    return (
        <div className="min-w-0 space-y-1.5">
            <div className="flex min-h-5 items-center gap-2">
                <Label htmlFor={htmlFor} className="text-xs font-semibold">
                    {label}
                </Label>
                {suggested && <SuggestedBadge />}
            </div>
            {children}
            {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
            {error && (
                <p role="alert" className="text-xs text-destructive">
                    {error}
                </p>
            )}
        </div>
    )
}

interface PickerFieldProps {
    label: string
    placeholder: string
    emptyText: string
    value: string | null
    /** Texto do valor atual quando ele não está nas opções (ex.: a fonte está fora do ar). */
    valueLabel?: string | null
    options: readonly FieldOption[]
    onPick: (value: string) => void
    /** Com ele, o campo é opcional e ganha o botão de remover. */
    onClear?: () => void
    suggested?: boolean
    hint?: ReactNode
    error?: string
    loading?: boolean
    disabled?: boolean
}

/** Escolha única com busca, na largura do campo. */
export function PickerField({ label, placeholder, emptyText, value, valueLabel, options, onPick, onClear, suggested, hint, error, loading, disabled }: PickerFieldProps) {
    const chosen = value ? (options.find((option) => option.value === value)?.label ?? valueLabel ?? value) : undefined
    return (
        <EditorField label={label} suggested={suggested} hint={hint} error={error}>
            <div className="flex gap-1">
                <SearchPicker
                    items={options}
                    getKey={(option) => option.value}
                    selectedKeys={value ? [value] : []}
                    onPick={(option) => onPick(option.value)}
                    searchKeys={["label", "description"]}
                    matchTriggerWidth
                    loading={loading}
                    disabled={disabled}
                    placeholder="Buscar..."
                    searchLabel={`Buscar em ${label.toLowerCase()}`}
                    listLabel={label}
                    emptyText={emptyText}
                    emptySearchText="Nenhum resultado"
                    renderItem={(option) => (
                        <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate">{option.label}</span>
                            {option.description && <span className="truncate text-[11px] text-muted-foreground">{option.description}</span>}
                        </span>
                    )}
                    trigger={<FieldTrigger aria-label={`${label}: ${chosen ?? placeholder}`} placeholder={placeholder} value={chosen} invalid={Boolean(error)} disabled={disabled} />}
                />
                {onClear && value && !disabled && (
                    <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-muted-foreground" aria-label={`Remover ${label.toLowerCase()}`} title="Remover" onClick={onClear}>
                        <X className="h-4 w-4" aria-hidden />
                    </Button>
                )}
            </div>
        </EditorField>
    )
}
