"use client"

import { useEffect } from "react"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { FORM_GRID } from "@/components/ui/form-grid"
import { Input } from "@/components/ui/input"
import { useAdoptProject } from "../hooks/useEnvironments"
import { adoptInputSchema, type AdoptInput } from "../schemas"
import type { UnmanagedProjectDto } from "../types"
import { slugify } from "../view"
import { ProjectLinkField } from "./ProjectLinkField"

/**
 * Adotar um projeto descoberto: nome, slug e o repositório do cliente (OPE-264, sugerido pelo git remote da pasta); pasta,
 * arquivos e máquina vêm dos labels.
 */
export function AdoptDialog({ project, serverName = null, onClose }: { project: UnmanagedProjectDto | null; serverName?: string | null; onClose: () => void }) {
    const adopt = useAdoptProject()
    const form = useForm<AdoptInput>({ resolver: zodResolver(adoptInputSchema), mode: "onChange" })
    useEffect(() => {
        // O ambiente adotado fica no servidor onde o projeto foi descoberto (OPE-242).
        if (project) form.reset({ machine: project.machine, serverId: project.serverId ?? null, projectName: project.projectName, name: project.projectName, slug: slugify(project.projectName), projectId: project.suggestedProjectId ?? null })
    }, [project, form])
    const errors = form.formState.errors
    const submit = form.handleSubmit((values) => adopt.mutate(values, { onSuccess: onClose }))
    return (
        <Dialog open={project !== null} onOpenChange={(open) => !open && onClose()}>
            <DialogContent>
                <form onSubmit={(event) => void submit(event)} className="space-y-4">
                    <DialogHeader>
                        <DialogTitle>Adotar {project?.projectName}</DialogTitle>
                        <DialogDescription>
                            {project?.machine === "pc" ? "No PC" : serverName ? `Em ${serverName}` : "No servidor"}, em {project?.workingDir}. {project?.git ? "Com git: o redeploy pode fazer git pull (editar depois)." : "Sem git: o redeploy só refaz o build."}
                        </DialogDescription>
                    </DialogHeader>
                    <div className={FORM_GRID}>
                        <Field id="adopt-name" label="Nome" error={errors.name?.message}>
                            <Input id="adopt-name" {...form.register("name")} />
                        </Field>
                        <Field id="adopt-slug" label="Slug" error={errors.slug?.message}>
                            <Input id="adopt-slug" className="font-mono" {...form.register("slug")} />
                        </Field>
                    </div>
                    <Controller
                        control={form.control}
                        name="projectId"
                        render={({ field, fieldState }) => (
                            <ProjectLinkField
                                id="adopt-project-link"
                                value={field.value}
                                onChange={(value) => field.onChange(value)}
                                hint={project?.suggestedProjectId && field.value === project.suggestedProjectId ? "Sugerido pelo git remote da pasta" : null}
                                error={fieldState.error?.message}
                            />
                        )}
                    />
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose}>
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={adopt.isPending || !form.formState.isValid}>
                            Adotar
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
