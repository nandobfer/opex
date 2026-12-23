"use client"

import type { ReactElement } from "react"
import { SearchPicker } from "@/components/ui/search-picker"
import { FieldTrigger } from "@/components/ui/field-trigger"
import type { EpicSummaryDto } from "../../types"
import { EpicBadge } from "../EpicBadge"

interface EpicPickerProps {
    id: string
    epics: readonly EpicSummaryDto[]
    value: string | null
    onChange: (epicId: string | null) => void
    disabled?: boolean
    invalid?: boolean
    trigger?: ReactElement
}

type Option = EpicSummaryDto | null
const SEARCH_KEYS = ["code", "title"]

/** Escolha do épico com busca; só os ativos recebem tarefas (o atual continua aparecendo). */
export function EpicPicker({ id, epics, value, onChange, disabled, invalid, trigger }: EpicPickerProps) {
    const current = epics.find((epic) => epic.id === value) ?? null
    const options: Option[] = [null, ...epics.filter((epic) => epic.status === "active" || epic.id === value)]
    return (
        <SearchPicker<Option>
            trigger={trigger ?? <FieldTrigger id={id} placeholder="Sem épico" invalid={invalid} disabled={disabled} value={current ? <EpicBadge epic={current} long className="border-none bg-transparent px-0 text-xs" /> : undefined} />}
            items={options}
            getKey={(epic) => epic?.id ?? "none"}
            searchKeys={SEARCH_KEYS}
            renderItem={(epic) => (epic ? <EpicBadge epic={epic} long className="border-none bg-transparent px-0 text-xs" /> : <span className="text-sm text-muted-foreground">Sem épico</span>)}
            onPick={(epic) => onChange(epic?.id ?? null)}
            disabled={disabled}
            matchTriggerWidth
            searchLabel="Buscar épico"
            listLabel="Épicos ativos"
            emptyText="Nenhum épico ativo"
            emptySearchText="Nenhum épico encontrado"
        />
    )
}
