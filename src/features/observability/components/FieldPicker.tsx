"use client"

import { ChevronDown } from "lucide-react"
import { FilterGroup } from "@/components/list/FilterGroup"
import { Button } from "@/components/ui/button"
import { SearchPicker } from "@/components/ui/search-picker"
import { cn } from "@/lib/utils"

export interface FieldOption {
    value: string
    label: string
    description?: string
}

interface FieldPickerProps {
    label: string
    placeholder: string
    emptyText: string
    value: string
    options: readonly FieldOption[]
    onPick: (value: string) => void
    className?: string
}

/** Escolha única com busca, na largura do campo. */
export function FieldPicker({ label, placeholder, emptyText, value, options, onPick, className }: FieldPickerProps) {
    const chosen = options.find((option) => option.value === value)
    return (
        <FilterGroup label={label} className={cn("min-w-0 flex-1", className)}>
            <SearchPicker
                items={options}
                getKey={(option) => option.value}
                selectedKeys={value ? [value] : []}
                onPick={(option) => onPick(option.value)}
                searchKeys={["label", "description"]}
                matchTriggerWidth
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
                trigger={
                    <Button type="button" variant="outline" aria-label={label} className="h-10 w-full justify-between bg-transparent px-3 font-normal">
                        <span className={cn("truncate", !chosen && "text-muted-foreground")}>{chosen?.label ?? placeholder}</span>
                        <ChevronDown className="h-4 w-4 opacity-50" aria-hidden />
                    </Button>
                }
            />
        </FilterGroup>
    )
}
