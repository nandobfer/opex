"use client"

import { useCallback } from "react"
import { Archive, Repeat } from "lucide-react"
import { FieldTrigger } from "@/components/ui/field-trigger"
import { SearchPicker } from "@/components/ui/search-picker"

export interface RoutineAgentOption {
    id: string
    title: string
    archived: boolean
}

function AgentLabel({ agent }: { agent: RoutineAgentOption }) {
    return (
        <span className="flex min-w-0 items-center gap-2">
            {agent.archived ? <Archive className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden /> : <Repeat className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />}
            <span className="truncate">{agent.title}</span>
            {agent.archived && <span className="shrink-0 text-xs text-muted-foreground">(arquivado)</span>}
        </span>
    )
}

/**
 * Escolha de agentes rotineiros com busca e seleção múltipla (OPE-256, agentes com acesso a um mural). Os escolhidos
 * ficam no topo (padrão do seletor de conversas); com `minSelected`, o último escolhido não pode ser desmarcado.
 */
export function RoutineAgentPicker({
    items,
    selected,
    onChange,
    minSelected = 0,
    minSelectedReason = "É preciso ao menos um agente",
    placeholder = "Escolher agentes",
    invalid,
    id,
}: {
    items: RoutineAgentOption[]
    selected: string[]
    onChange: (ids: string[]) => void
    minSelected?: number
    minSelectedReason?: string
    placeholder?: string
    invalid?: boolean
    id?: string
}) {
    const pinSelected = useCallback((item: RoutineAgentOption) => selected.includes(item.id), [selected])
    const only = selected.length === 1 ? items.find((item) => item.id === selected[0]) : undefined
    return (
        <SearchPicker
            items={items}
            getKey={(item) => item.id}
            searchKeys={["title"]}
            selectedKeys={selected}
            closeOnPick={false}
            pinFirst={pinSelected}
            matchTriggerWidth
            disabledReason={(item) => (selected.includes(item.id) && selected.length <= minSelected ? minSelectedReason : false)}
            trigger={<FieldTrigger id={id} invalid={invalid} placeholder={placeholder} value={selected.length > 1 ? `${selected.length} agentes` : only ? <AgentLabel agent={only} /> : undefined} />}
            renderItem={(item) => <AgentLabel agent={item} />}
            onPick={(item) => onChange(selected.includes(item.id) ? selected.filter((value) => value !== item.id) : [...selected, item.id])}
            searchLabel="Buscar agente rotineiro"
            listLabel="Agentes rotineiros"
            emptyText="Nenhum agente rotineiro."
            emptySearchText="Nenhum agente encontrado"
        />
    )
}
