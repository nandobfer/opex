"use client"

import { useMemo, useState } from "react"
import { Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { COLUMN_ICON_KEYS, type ColumnIcon } from "../board"
import { COLUMN_ICONS, ColumnIconView } from "./column-icons"

const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

/** Escolha do ícone de uma coluna (ou de um épico), com busca. `id` é o do campo de busca. */
export function ColumnIconField({ id, value, onChange }: { id: string; value: ColumnIcon; onChange: (icon: ColumnIcon) => void }) {
    const [search, setSearch] = useState("")
    const icons = useMemo(() => {
        const term = normalize(search.trim())
        return COLUMN_ICON_KEYS.filter((key) => !term || normalize(COLUMN_ICONS[key].label).includes(term) || key.includes(term))
    }, [search])

    return (
        <div className="space-y-2">
            <div className="relative">
                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground opacity-60" aria-hidden />
                <Input
                    id={id}
                    placeholder="Buscar ícone..."
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
                    className="h-9 pl-8"
                />
            </div>
            <div role="radiogroup" aria-label="Ícone" className="grid max-h-[132px] grid-cols-8 gap-1 overflow-y-auto">
                {icons.length === 0 && <p className="col-span-8 py-3 text-center text-xs text-muted-foreground">Nenhum ícone encontrado</p>}
                {icons.map((key) => (
                    <button
                        key={key}
                        type="button"
                        role="radio"
                        aria-checked={value === key}
                        aria-label={COLUMN_ICONS[key].label}
                        title={COLUMN_ICONS[key].label}
                        onClick={() => onChange(key)}
                        className={cn(
                            "flex h-9 items-center justify-center rounded-md border transition-colors hover:border-primary hover:text-primary",
                            value === key ? "border-primary bg-primary/15 text-primary" : "text-muted-foreground",
                        )}
                    >
                        <ColumnIconView icon={key} className="h-4 w-4" />
                    </button>
                ))}
            </div>
        </div>
    )
}
