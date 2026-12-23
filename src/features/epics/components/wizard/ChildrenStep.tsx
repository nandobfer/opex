"use client"

import { useState } from "react"
import { ListPlus, Plus } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { FieldTrigger } from "@/components/ui/field-trigger"
import { Input } from "@/components/ui/input"
import { SortableList } from "@/components/ui/sortable-list"
import type { ProjectRef, TaskDto } from "@/features/tasks/types"
import { randomId } from "@/lib/random-id"
import { EPIC_MAX_CHILDREN, EPIC_NAME_MAX } from "../../constants"
import { parseIssueRef } from "../../keys"
import { addChildren, draftChildLabel, issueChild, newChild, removeChild, updateNewChild, type EpicDraft } from "../../wizard-draft"
import { useEpics } from "../EpicsProvider"
import { TaskMultiPicker } from "../fields/TaskMultiPicker"
import { DraftChildRow } from "./DraftChildRow"
import { SubIssuesPanel } from "./SubIssuesPanel"

interface ChildrenStepProps {
    draft: EpicDraft
    onChange: (update: (draft: EpicDraft) => EpicDraft) => void
    projects: readonly ProjectRef[]
    tasks: readonly TaskDto[]
    /** Conversão: só vincula o que já existe, e a principal fica fora da busca. */
    rootTaskId?: string
}

const itemKey = () => randomId().slice(0, 13)

/** Etapa 2: entregas novas, tarefas existentes e issues, na ordem do épico. */
export function ChildrenStep({ draft, onChange, projects, tasks, rootTaskId }: ChildrenStepProps) {
    const { byId } = useEpics()
    const [title, setTitle] = useState("")
    const { children } = draft
    const full = children.length >= EPIC_MAX_CHILDREN
    const taskChildren = children.flatMap((child) => (child.kind === "task" ? [child] : []))
    const add = () => {
        const value = title.trim()
        if (!value || full) return
        onChange((current) => addChildren(current, [newChild(itemKey(), value)]))
        setTitle("")
    }
    const toggleTask = (task: TaskDto) => {
        const present = taskChildren.find((child) => child.taskId === task.id)
        if (present) return onChange((current) => removeChild(current, present.key))
        if (full) return
        onChange((current) => addChildren(current, [{ kind: "task", key: task.id, taskId: task.id, code: task.code, title: task.title, epicCode: (task.epicId && byId.get(task.epicId)?.code) || null }]))
    }

    return (
        <div className="space-y-5">
            {!rootTaskId && (
                <Field id="epic-new-child" label="Nova entrega">
                    <div className="flex gap-2">
                        <Input
                            id="epic-new-child"
                            value={title}
                            maxLength={EPIC_NAME_MAX}
                            placeholder="Escreva o título e tecle Enter"
                            disabled={full}
                            onChange={(event) => setTitle(event.target.value)}
                            onKeyDown={(event) => {
                                if (event.key !== "Enter" || event.nativeEvent.isComposing) return
                                event.preventDefault()
                                add()
                            }}
                        />
                        <Button type="button" variant="outline" className="shrink-0" onClick={add} disabled={!title.trim() || full}>
                            <Plus className="h-4 w-4" aria-hidden /> Adicionar
                        </Button>
                    </div>
                </Field>
            )}
            <Field id="epic-existing" label={rootTaskId ? "Acrescentar outra tarefa ou issue" : "Tarefas existentes e issues"}>
                <TaskMultiPicker
                    trigger={<FieldTrigger id="epic-existing" placeholder="Vincular tarefas ou uma issue" value={taskChildren.length ? `${taskChildren.length} ${taskChildren.length === 1 ? "tarefa escolhida" : "tarefas escolhidas"}` : undefined} />}
                    tasks={tasks.filter((task) => task.id !== rootTaskId)}
                    selected={taskChildren.map((child) => child.taskId)}
                    onToggle={toggleTask}
                    disabledReason={(task) => (task.kind === "epic" ? "Um épico não pode ficar dentro de outro" : false)}
                    createOption={{
                        label: (term) => `Trazer a issue ${term}`,
                        visible: (term) => !full && parseIssueRef(term) !== null,
                        onCreate: (term) => {
                            const ref = parseIssueRef(term)
                            if (ref) onChange((current) => addChildren(current, [issueChild(itemKey(), ref)]))
                        },
                    }}
                    placeholder="Código, título ou dono/repo#123"
                />
            </Field>
            {!rootTaskId && <SubIssuesPanel draft={draft} onChange={onChange} />}
            {children.length === 0 ? (
                <EmptyState icon={ListPlus} title="Nenhuma entrega ainda" description="O épico pode começar vazio: as entregas também entram depois, pela página dele ou pela coluna." />
            ) : (
                <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                        {children.length} de {EPIC_MAX_CHILDREN} · arraste para definir a ordem
                    </p>
                    <SortableList
                        items={children}
                        getId={(child) => child.key}
                        onReorder={(next) => onChange((current) => ({ ...current, children: next }))}
                        handleLabel={(child) => `Arrastar ${draftChildLabel(child)}`}
                        className="space-y-2"
                        renderItem={(child, { handle }) => (
                            <DraftChildRow
                                child={child}
                                handle={handle}
                                projects={projects}
                                epicProjectId={draft.identity.projectId}
                                onUpdate={(patch) => onChange((current) => updateNewChild(current, child.key, patch))}
                                onRemove={() => onChange((current) => removeChild(current, child.key))}
                            />
                        )}
                    />
                </div>
            )}
        </div>
    )
}
