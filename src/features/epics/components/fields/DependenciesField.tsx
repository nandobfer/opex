"use client"

import { useMemo } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { X } from "lucide-react"
import { FieldTrigger } from "@/components/ui/field-trigger"
import type { TaskDto } from "@/features/tasks/types"
import { issueRefKey, parseBlockerKey, parseIssueRef, taskKey } from "../../keys"
import { TaskMultiPicker } from "./TaskMultiPicker"

export interface KnownBlocker {
    key: string
    label: string
    title: string | null
}

interface DependenciesFieldProps {
    id: string
    /** Chaves das bloqueadoras (`task:`, `issue:`, `deleted:`). */
    value: readonly string[]
    onChange: (keys: string[]) => void
    tasks: readonly TaskDto[]
    /** Rótulos das bloqueadoras que não estão na lista de tarefas (issues externas, arquivadas, excluídas). */
    known?: readonly KnownBlocker[]
    /** A própria tarefa e o épico dela não podem ser escolhidos. */
    taskId?: string
    epicId?: string | null
}

/** Dependências bloqueantes: busca com seleção múltipla e a lista do que foi escolhido. */
export function DependenciesField({ id, value, onChange, tasks, known = [], taskId, epicId }: DependenciesFieldProps) {
    const byId = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks])
    const labels = useMemo(() => new Map(known.map((item) => [item.key, item])), [known])
    const selectedIds = value.flatMap((key) => {
        const ref = parseBlockerKey(key)
        return ref?.kind === "task" ? [ref.id] : []
    })
    // As do mesmo épico primeiro: são as mais prováveis.
    const options = useMemo(() => {
        const candidates = tasks.filter((task) => task.id !== taskId)
        return epicId ? [...candidates.filter((task) => task.epicId === epicId), ...candidates.filter((task) => task.epicId !== epicId)] : candidates
    }, [tasks, taskId, epicId])
    const toggle = (key: string) => onChange(value.includes(key) ? value.filter((item) => item !== key) : [...value, key])
    const describe = (key: string): { label: string; title: string | null } => {
        const ref = parseBlockerKey(key)
        const task = ref?.kind === "task" ? byId.get(ref.id) : undefined
        if (task) return { label: task.code, title: task.title }
        return labels.get(key) ?? { label: ref?.kind === "issue" ? `${ref.repo}#${ref.number}` : "Tarefa", title: null }
    }

    return (
        <div className="space-y-2">
            <TaskMultiPicker
                trigger={<FieldTrigger id={id} placeholder="Nenhuma dependência" value={value.length ? `${value.length} ${value.length === 1 ? "dependência" : "dependências"}` : undefined} />}
                tasks={options}
                selected={selectedIds}
                onToggle={(task) => toggle(taskKey(task.id))}
                disabledReason={(task) => (task.id === epicId ? "É a tarefa principal deste épico" : false)}
                createOption={{
                    label: (term) => `Depender da issue ${term}`,
                    visible: (term) => parseIssueRef(term) !== null,
                    onCreate: (term) => {
                        const ref = parseIssueRef(term)
                        if (ref && !value.includes(issueRefKey(ref))) toggle(issueRefKey(ref))
                    },
                }}
                placeholder="Código, título ou dono/repo#123"
                searchLabel="Buscar dependência"
            />
            <ul className="space-y-1" aria-label="Dependências escolhidas">
                <AnimatePresence initial={false}>
                    {value.map((key) => {
                        const { label, title } = describe(key)
                        return (
                            <motion.li
                                key={key}
                                initial={{ opacity: 0, y: -4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, x: 8 }}
                                transition={{ duration: 0.15 }}
                                className="flex items-center gap-2 rounded-md border bg-muted/40 px-2 py-1.5 text-xs"
                            >
                                <span className="shrink-0 font-mono font-semibold text-primary">{label}</span>
                                <span className="min-w-0 flex-1 truncate text-muted-foreground">{title}</span>
                                <button type="button" onClick={() => toggle(key)} aria-label={`Remover dependência ${label}`} className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                    <X className="h-3.5 w-3.5" aria-hidden />
                                </button>
                            </motion.li>
                        )
                    })}
                </AnimatePresence>
            </ul>
        </div>
    )
}
