"use client"

import { useCallback } from "react"
import { FieldTrigger } from "@/components/ui/field-trigger"
import { SearchPicker } from "@/components/ui/search-picker"
import { GithubRepoLabel } from "@/features/github/components/shared"
import { repoLabelOption, useRepoIndex } from "@/features/github/components/RepoIndexProvider"
import { useOwnerRepoRecents } from "@/features/repository-recency/hooks"
import { orderByRecency } from "@/features/repository-recency/ordering"
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS, TASK_TYPES, TASK_TYPE_LABELS, type TaskPriority, type TaskType } from "../../constants"
import type { ProjectRef } from "../../types"
import { TaskPriorityBadge, TaskTypeBadge } from "../TaskBadges"

/** Seletores com busca do repositório, do tipo e da prioridade da tarefa (formulário da tarefa e assistente de épicos). */

interface ProjectPickerProps {
    id: string
    projects: readonly ProjectRef[]
    value: string
    onChange: (projectId: string) => void
    invalid?: boolean
    placeholder?: string
}

export function ProjectPicker({ id, projects, value, onChange, invalid, placeholder = "Escolha o repositório" }: ProjectPickerProps) {
    const repoIndex = useRepoIndex()
    const { recents, record } = useOwnerRepoRecents()
    const project = projects.find((item) => item.id === value)
    const orderProjects = useCallback((items: readonly ProjectRef[]) => orderByRecency(items, recents, (item) => item.id), [recents])
    return (
        <SearchPicker
            trigger={<FieldTrigger id={id} placeholder={placeholder} invalid={invalid} value={project ? <GithubRepoLabel repo={repoLabelOption(project.repo, repoIndex)} /> : undefined} />}
            items={projects}
            orderItems={orderProjects}
            getKey={(item) => item.id}
            searchKeys={["repo", "name", "sigla"]}
            renderItem={(item) => <GithubRepoLabel repo={repoLabelOption(item.repo, repoIndex)} />}
            onPick={(item) => {
                onChange(item.id)
                record(item.id)
            }}
            matchTriggerWidth
            searchLabel="Buscar repositório"
            listLabel="Repositórios vinculados"
            emptyText="Nenhum repositório vinculado: vincule um em Integrações › GitHub"
            emptySearchText="Nenhum repositório encontrado"
        />
    )
}

type TypeOption = { value: TaskType | null; label: string }
const TYPE_OPTIONS: TypeOption[] = [{ value: null, label: "Sem tipo" }, ...TASK_TYPES.map((type) => ({ value: type, label: TASK_TYPE_LABELS[type] }))]

export function TaskTypePicker({ id, value, onChange, exclude }: { id: string; value: TaskType | null; onChange: (type: TaskType | null) => void; exclude?: readonly TaskType[] }) {
    return (
        <SearchPicker
            trigger={<FieldTrigger id={id} placeholder="Sem tipo" value={value ? <TaskTypeBadge type={value} long /> : undefined} />}
            items={exclude ? TYPE_OPTIONS.filter((item) => !item.value || !exclude.includes(item.value)) : TYPE_OPTIONS}
            getKey={(item) => item.value ?? "none"}
            searchKeys={["label"]}
            renderItem={(item) => (item.value ? <TaskTypeBadge type={item.value} long /> : <span className="text-sm text-muted-foreground">Sem tipo</span>)}
            onPick={(item) => onChange(item.value)}
            matchTriggerWidth
            searchLabel="Buscar tipo"
            listLabel="Tipos"
            emptyText="Nenhum tipo"
            emptySearchText="Nenhum tipo encontrado"
        />
    )
}

const PRIORITY_OPTIONS = TASK_PRIORITIES.map((value) => ({ value, label: TASK_PRIORITY_LABELS[value] }))

export function TaskPriorityPicker({ id, value, onChange }: { id: string; value: TaskPriority; onChange: (priority: TaskPriority) => void }) {
    return (
        <SearchPicker
            trigger={<FieldTrigger id={id} placeholder="Prioridade" value={<TaskPriorityBadge priority={value} />} />}
            items={PRIORITY_OPTIONS}
            getKey={(item) => item.value}
            searchKeys={["label"]}
            renderItem={(item) => <TaskPriorityBadge priority={item.value} />}
            onPick={(item) => onChange(item.value)}
            matchTriggerWidth
            searchLabel="Buscar prioridade"
            listLabel="Prioridades"
            emptyText="Nenhuma prioridade"
            emptySearchText="Nenhuma prioridade encontrada"
        />
    )
}
