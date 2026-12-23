"use client"

import { useMemo } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { AlertTriangle, GitBranch } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { FieldTrigger } from "@/components/ui/field-trigger"
import { ChipList } from "@/components/ui/removable-chip"
import { SearchPicker } from "@/components/ui/search-picker"
import type { TaskDto } from "@/features/tasks/types"
import { TASK_MAX_BLOCKERS } from "../../constants"
import { issueRefKey, parseIssueRef, taskKey } from "../../keys"
import type { ConversionPreviewDto } from "../../types"
import { blockerLabel, blockersOfChild, draftChildLabel, setChildBlockers, type EpicDraft } from "../../wizard-draft"

interface Option {
    key: string
    label: string
    title: string
    inside: boolean
}

interface DependenciesStepProps {
    draft: EpicDraft
    onChange: (update: (draft: EpicDraft) => EpicDraft) => void
    tasks: readonly TaskDto[]
    known: (key: string) => string | undefined
    problems: readonly string[]
    preview?: ConversionPreviewDto
    rootTaskId?: string
}

const SEARCH_KEYS = ["label", "title"]

/** Etapa 3: de quais tarefas cada entrega depende, com as inconsistências apontadas na hora. */
export function DependenciesStep({ draft, onChange, tasks, known, problems, preview, rootTaskId }: DependenciesStepProps) {
    const { children } = draft
    const options = useMemo<Option[]>(() => {
        const inside = new Set(children.flatMap((child) => (child.kind === "task" ? [child.taskId] : [])))
        return [
            ...children.map((child) => ({ key: `item:${child.key}`, label: child.kind === "new" ? "Nova" : draftChildLabel(child), title: child.title || draftChildLabel(child), inside: true })),
            ...tasks.filter((task) => !inside.has(task.id) && task.id !== rootTaskId).map((task) => ({ key: taskKey(task.id), label: task.code, title: task.title, inside: false })),
        ]
    }, [children, tasks, rootTaskId])
    const unresolved = useMemo(() => new Map(preview?.candidates.map((candidate) => [candidate.key, candidate.unresolved]) ?? []), [preview])

    if (!children.length) return <EmptyState icon={GitBranch} title="Sem entregas para relacionar" description="Volte uma etapa para acrescentar entregas ou siga com o épico vazio." />
    return (
        <div className="space-y-4">
            <p className="text-sm text-muted-foreground">Uma entrega só começa quando os pré-requisitos tiverem o PR mergeado na branch de destino. Dependências já gravadas nas tarefas existentes continuam valendo.</p>
            <AnimatePresence initial={false}>
                {problems.map((problem) => (
                    <motion.p key={problem} role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> <span className="min-w-0 break-words">{problem}</span>
                    </motion.p>
                ))}
            </AnimatePresence>
            <ul className="space-y-3">
                {children.map((child) => {
                    const selected = blockersOfChild(draft, child.key)
                    const label = draftChildLabel(child)
                    const id = `dependencies-${child.key}`
                    const set = (blockers: readonly string[]) => onChange((current) => setChildBlockers(current, child.key, blockers))
                    const toggle = (key: string) => set(selected.includes(key) ? selected.filter((item) => item !== key) : [...selected, key])
                    const pending = unresolved.get(child.key) ?? []
                    return (
                        <li key={child.key} className="space-y-2 rounded-md border bg-muted/20 p-3">
                            <label htmlFor={id} className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
                                {child.kind !== "new" && <span className="font-mono text-xs font-semibold text-primary">{label}</span>}
                                <span className="min-w-0 break-words">{child.kind === "new" ? label : child.title}</span>
                            </label>
                            <SearchPicker<Option>
                                trigger={<FieldTrigger id={id} aria-label={`Dependências de ${label}`} placeholder="Não depende de nada" value={selected.length ? `Depende de ${selected.length}` : undefined} />}
                                items={options.filter((option) => option.key !== `item:${child.key}`)}
                                getKey={(option) => option.key}
                                searchKeys={SEARCH_KEYS}
                                selectedKeys={selected}
                                closeOnPick={false}
                                disabledReason={(option) => (!selected.includes(option.key) && selected.length >= TASK_MAX_BLOCKERS ? `No máximo ${TASK_MAX_BLOCKERS} dependências por tarefa` : false)}
                                onPick={(option) => toggle(option.key)}
                                createOption={{
                                    label: (term) => `Depender da issue ${term}`,
                                    visible: (term) => parseIssueRef(term) !== null,
                                    onCreate: (term) => {
                                        const ref = parseIssueRef(term)
                                        if (ref) set([...selected, issueRefKey(ref)])
                                    },
                                }}
                                matchTriggerWidth
                                placeholder="Título, código ou dono/repo#123"
                                searchLabel="Buscar dependência"
                                listLabel="Entregas e tarefas"
                                emptyText="Nenhuma outra tarefa"
                                emptySearchText="Nenhuma tarefa encontrada"
                                renderItem={(option) => (
                                    <span className="flex min-w-0 flex-1 items-center gap-2">
                                        <span className="shrink-0 font-mono text-xs font-semibold text-primary">{option.label}</span>
                                        <span className="min-w-0 flex-1 truncate">{option.title}</span>
                                        {option.inside && <span className="shrink-0 text-[10px] text-muted-foreground">neste épico</span>}
                                    </span>
                                )}
                            />
                            <ChipList aria-label={`Dependências escolhidas de ${label}`} items={selected.map((blocker) => ({ value: blocker, label: blockerLabel(draft, blocker, known) }))} onRemove={toggle} />
                            {pending.length > 0 && <p className="text-xs text-warning">O texto também cita, sem correspondência: {pending.join("; ")}. Escolha acima, se ainda valer.</p>}
                        </li>
                    )
                })}
            </ul>
        </div>
    )
}
