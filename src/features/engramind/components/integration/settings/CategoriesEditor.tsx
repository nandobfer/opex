"use client"

import type { ReactNode } from "react"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { InfoTooltip } from "@/components/ui/info-tooltip"
import { SortableList } from "@/components/ui/sortable-list"
import type { Category } from "../../../types"

interface CategoriesEditorProps {
    id: string
    value: Category[]
    onChange: (next: Category[]) => void
}

/** `categories.list`: lista reordenável (a primeira é a padrão) de `{ chave, rótulo, prioridade }`. */
export function CategoriesEditor({ id, value, onChange }: CategoriesEditorProps) {
    const update = (index: number, patch: Partial<Category>) => onChange(value.map((item, position) => (position === index ? { ...item, ...patch } : item)))
    return (
        <div className="space-y-2">
            <div className="hidden grid-cols-[1.5rem_1fr_1fr_6rem_2rem] gap-2 px-1 text-[11px] text-muted-foreground sm:grid">
                <span />
                <span className="flex items-center gap-1">
                    Chave <InfoTooltip text="Maiúsculas, dígitos e _, começando por letra (até 40). Retirar uma chave em uso é recusado." label="Chave" />
                </span>
                <span>Rótulo</span>
                <span className="flex items-center gap-1">
                    Prioridade <InfoTooltip text="De -1000 a 1000: maior entra antes no contexto." label="Prioridade" />
                </span>
                <span />
            </div>
            <SortableList
                items={value}
                getId={(_, index) => `${id}-cat-${index}`}
                onReorder={onChange}
                handleLabel={(_, index) => `Arrastar a categoria ${index + 1}`}
                className="space-y-2"
                renderItem={(item, { index, handle }) => (
                    <CategoryRow handle={handle} index={index} item={item} first={index === 0} onChange={(patch) => update(index, patch)} onRemove={value.length > 1 ? () => onChange(value.filter((_, position) => position !== index)) : undefined} />
                )}
            />
            {value.length < 50 && (
                <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => onChange([...value, { key: "", label: "", priority: 0 }])}>
                    <Plus className="h-3.5 w-3.5" aria-hidden /> Adicionar categoria
                </Button>
            )}
        </div>
    )
}

interface CategoryRowProps {
    handle: ReactNode
    index: number
    item: Category
    first: boolean
    onChange: (patch: Partial<Category>) => void
    onRemove?: () => void
}

function CategoryRow({ handle, index, item, first, onChange, onRemove }: CategoryRowProps) {
    return (
        <div className="grid grid-cols-[1.5rem_1fr] items-center gap-2 sm:grid-cols-[1.5rem_1fr_1fr_6rem_2rem]">
            {handle}
            <Input aria-label={`Chave da categoria ${index + 1}`} value={item.key} placeholder="CONSTRAINTS" onChange={(event) => onChange({ key: event.target.value.toUpperCase() })} className="font-mono" />
            <Input aria-label={`Rótulo da categoria ${index + 1}`} value={item.label} placeholder="Restrições" onChange={(event) => onChange({ label: event.target.value })} className="col-start-2 sm:col-start-auto" />
            <Input aria-label={`Prioridade da categoria ${index + 1}`} type="number" value={Number.isFinite(item.priority) ? item.priority : ""} onChange={(event) => onChange({ priority: event.target.value === "" ? Number.NaN : Number(event.target.value) })} className="col-start-2 sm:col-start-auto" />
            <span className="col-start-2 flex items-center gap-1 sm:col-start-auto">
                {first && <span className="text-[10px] text-primary sm:hidden">padrão</span>}
                {onRemove && (
                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={onRemove} aria-label={`Remover a categoria ${index + 1}`}>
                        <Trash2 className="h-4 w-4" aria-hidden />
                    </Button>
                )}
            </span>
        </div>
    )
}
