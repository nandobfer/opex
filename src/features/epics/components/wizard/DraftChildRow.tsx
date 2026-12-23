"use client"

import { useState, type ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { ChevronDown, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { FORM_GRID } from "@/components/ui/form-grid"
import { Input } from "@/components/ui/input"
import { MarkdownField } from "@/components/ui/markdown-field"
import { ProjectPicker, TaskPriorityPicker, TaskTypePicker } from "@/features/tasks/components/fields/TaskOptionPickers"
import type { TaskType } from "@/features/tasks/constants"
import type { ProjectRef } from "@/features/tasks/types"
import { cn } from "@/lib/utils"
import { EPIC_NAME_MAX } from "../../constants"
import { draftChildLabel, type DraftChild, type NewDraftChild } from "../../wizard-draft"

interface DraftChildRowProps {
    child: DraftChild
    handle: ReactNode
    projects: readonly ProjectRef[]
    epicProjectId: string
    onUpdate: (patch: Partial<Omit<NewDraftChild, "kind" | "key">>) => void
    onRemove: () => void
}

const KIND_LABELS = { new: "Nova", task: "Existente", issue: "Importar" } as const
const NOT_PLUGIN: readonly TaskType[] = ["plugin"]

/** Uma entrega do épico: a nova pode ser detalhada na própria linha. */
export function DraftChildRow({ child, handle, projects, epicProjectId, onUpdate, onRemove }: DraftChildRowProps) {
    const [open, setOpen] = useState(false)
    const label = draftChildLabel(child)
    const id = `child-${child.key}`
    return (
        <div className="rounded-md border bg-muted/30">
            <div className="flex items-center gap-2 px-2 py-1.5">
                {handle}
                <span className="w-16 shrink-0 text-center text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{KIND_LABELS[child.kind]}</span>
                {child.kind === "new" ? (
                    <Input value={child.title} maxLength={EPIC_NAME_MAX} aria-label="Título da entrega" aria-invalid={child.title.trim() ? undefined : true} placeholder="Título da entrega" onChange={(event) => onUpdate({ title: event.target.value })} className="h-8 min-w-0 flex-1" />
                ) : (
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 text-sm">
                        <span className="font-mono text-xs font-semibold text-primary">{label}</span>
                        <span className="min-w-0 truncate">{child.title}</span>
                    </span>
                )}
                {child.kind === "new" && (
                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-expanded={open} aria-label={`Detalhes de ${label}`} onClick={() => setOpen((current) => !current)}>
                        <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden />
                    </Button>
                )}
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={`Remover ${label}`} onClick={onRemove}>
                    <X className="h-4 w-4" aria-hidden />
                </Button>
            </div>
            <AnimatePresence initial={false}>
                {open && child.kind === "new" && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }} className="overflow-hidden">
                        <div className="space-y-4 border-t px-3 py-3">
                            <Field id={`${id}-description`} label="Descrição">
                                <MarkdownField id={`${id}-description`} value={child.description} onChange={(description) => onUpdate({ description })} rows={5} placeholder="Markdown aceito" />
                            </Field>
                            <div className={FORM_GRID}>
                                <Field id={`${id}-project`} label="Repositório">
                                    <ProjectPicker id={`${id}-project`} projects={projects} value={child.projectId ?? epicProjectId} onChange={(next) => onUpdate({ projectId: next === epicProjectId ? null : next })} />
                                </Field>
                                <Field id={`${id}-type`} label="Tipo">
                                    <TaskTypePicker id={`${id}-type`} value={child.taskType} exclude={NOT_PLUGIN} onChange={(taskType) => onUpdate({ taskType: taskType === "plugin" ? null : taskType })} />
                                </Field>
                                <Field id={`${id}-priority`} label="Prioridade">
                                    <TaskPriorityPicker id={`${id}-priority`} value={child.priority} onChange={(priority) => onUpdate({ priority })} />
                                </Field>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    )
}
