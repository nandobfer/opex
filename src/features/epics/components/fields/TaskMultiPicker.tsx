"use client"

import type { ReactElement, ReactNode } from "react"
import { SearchPicker } from "@/components/ui/search-picker"
import type { TaskDto } from "@/features/tasks/types"
import { useEpics } from "../EpicsProvider"
import { EpicBadge } from "../EpicBadge"

interface TaskMultiPickerProps {
    trigger: ReactElement
    tasks: readonly TaskDto[]
    /** Ids marcados. */
    selected: readonly string[]
    onToggle: (task: TaskDto) => void
    /** Motivo de a tarefa não poder ser escolhida. */
    disabledReason?: (task: TaskDto) => string | false
    /** Aceita também uma issue digitada (`dono/nome#12` ou a URL). */
    createOption?: { label: (term: string) => ReactNode; onCreate: (term: string) => void; visible: (term: string) => boolean }
    searchLabel?: string
    placeholder?: string
}

const SEARCH_KEYS = ["code", "title", "project.repo"]

/** Busca de tarefas com seleção múltipla, mostrando o épico de cada uma. */
export function TaskMultiPicker({ trigger, tasks, selected, onToggle, disabledReason, createOption, searchLabel = "Buscar tarefa", placeholder = "Código ou título..." }: TaskMultiPickerProps) {
    const { byId } = useEpics()
    return (
        <SearchPicker<TaskDto>
            trigger={trigger}
            items={tasks}
            getKey={(task) => task.id}
            searchKeys={SEARCH_KEYS}
            selectedKeys={selected}
            closeOnPick={false}
            disabledReason={disabledReason}
            onPick={onToggle}
            createOption={createOption}
            matchTriggerWidth
            placeholder={placeholder}
            searchLabel={searchLabel}
            listLabel="Tarefas"
            emptyText="Nenhuma tarefa disponível"
            emptySearchText="Nenhuma tarefa encontrada"
            renderItem={(task) => {
                const epic = task.epicId ? byId.get(task.epicId) : undefined
                return (
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                        <span className="shrink-0 font-mono text-xs font-semibold text-primary">{task.code}</span>
                        <span className="min-w-0 flex-1 truncate">{task.title}</span>
                        {epic && <EpicBadge epic={epic} />}
                    </span>
                )
            }}
        />
    )
}
