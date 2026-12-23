"use client"

import { useEffect } from "react"
import { Controller, useForm, type Control, type FieldErrors } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Field } from "@/components/ui/field"
import { FORM_GRID } from "@/components/ui/form-grid"
import { Input } from "@/components/ui/input"
import { MarkdownField } from "@/components/ui/markdown-field"
import { ProjectPicker, TaskPriorityPicker } from "@/features/tasks/components/fields/TaskOptionPickers"
import type { ProjectRef } from "@/features/tasks/types"
import { suggestColumnName } from "../../conversion"
import { epicIdentitySchema } from "../../schemas"
import type { DraftIdentity } from "../../wizard-draft"
import { EpicAppearanceFields, type EpicAppearanceValues } from "../fields/EpicAppearanceFields"

interface IdentityStepProps {
    value: DraftIdentity
    onChange: (identity: DraftIdentity) => void
    projects: readonly ProjectRef[]
}

/** Etapa 1 da criação: a tarefa principal e a coluna do épico. */
export function IdentityStep({ value, onChange, projects }: IdentityStepProps) {
    const form = useForm<DraftIdentity>({ resolver: zodResolver(epicIdentitySchema) as never, mode: "onChange", defaultValues: value })
    const errors = form.formState.errors
    // O rascunho acompanha o formulário, inclusive com valores incompletos.
    useEffect(() => form.subscribe({ formState: { values: true }, callback: ({ values }) => onChange({ ...values }) }), [form, onChange])

    return (
        <div className="space-y-5">
            <Field id="epic-title" label="Título" error={errors.title?.message}>
                <Controller
                    control={form.control}
                    name="title"
                    render={({ field }) => (
                        <Input
                            id="epic-title"
                            autoFocus
                            placeholder="Ex.: Novo editor de documentos"
                            aria-invalid={errors.title ? true : undefined}
                            {...field}
                            onChange={(event) => {
                                // A coluna acompanha o título até o dono escolher outro nome.
                                const current = form.getValues("columnName")
                                const follows = !current || current === suggestColumnName(field.value)
                                field.onChange(event)
                                if (follows) form.setValue("columnName", suggestColumnName(event.target.value), { shouldValidate: true })
                            }}
                        />
                    )}
                />
            </Field>
            <Field id="epic-description" label="Descrição" error={errors.description?.message}>
                <Controller control={form.control} name="description" render={({ field }) => <MarkdownField id="epic-description" value={field.value} onChange={field.onChange} rows={8} placeholder="Objetivo, escopo e critérios do épico" invalid={Boolean(errors.description)} />} />
            </Field>
            <div className={FORM_GRID}>
                <Field id="epic-project" label="Repositório" error={errors.projectId?.message}>
                    <Controller control={form.control} name="projectId" render={({ field }) => <ProjectPicker id="epic-project" projects={projects} value={field.value} onChange={field.onChange} invalid={Boolean(errors.projectId)} />} />
                </Field>
                <Field id="epic-priority" label="Prioridade">
                    <Controller control={form.control} name="priority" render={({ field }) => <TaskPriorityPicker id="epic-priority" value={field.value} onChange={field.onChange} />} />
                </Field>
                <EpicAppearanceFields control={form.control as unknown as Control<EpicAppearanceValues>} errors={errors as FieldErrors<EpicAppearanceValues>} idPrefix="epic" />
            </div>
        </div>
    )
}
