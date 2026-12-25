"use client"

import { FieldTrigger } from "@/components/ui/field-trigger"
import { SearchPicker } from "@/components/ui/search-picker"
import { useEpicGallery } from "@/features/epics/hooks/useEpicGraph"

interface EpicPickerProps {
    id: string
    value: string
    onChange: (epicId: string) => void
}

const SEARCH_KEYS = ["code", "title"]

/** Escolha de um épico, com busca. */
export function EpicPicker({ id, value, onChange }: EpicPickerProps) {
    const { data, isLoading, isError } = useEpicGallery()
    const items = data?.items ?? []
    const chosen = items.find((epic) => epic.id === value)
    return (
        <SearchPicker
            items={items}
            getKey={(epic) => epic.id}
            selectedKeys={value ? [value] : []}
            onPick={(epic) => onChange(epic.id)}
            searchKeys={SEARCH_KEYS}
            loading={isLoading}
            matchTriggerWidth
            placeholder="Código ou título"
            searchLabel="Buscar épico"
            listLabel="Épicos"
            emptyText={isError ? "Não foi possível carregar os épicos" : "Nenhum épico cadastrado"}
            emptySearchText="Nenhum épico encontrado"
            renderItem={(epic) => (
                <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: epic.color }} aria-hidden />
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">{epic.code}</span>
                    <span className="truncate">{epic.title}</span>
                </span>
            )}
            trigger={<FieldTrigger id={id} placeholder="Escolha o épico" value={chosen ? `${chosen.code} · ${chosen.title}` : undefined} />}
        />
    )
}
