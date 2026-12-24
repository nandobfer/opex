"use client"

import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { epicChildInputSchema } from "../../../schemas"

const schema = z.object({ title: epicChildInputSchema.options[0].shape.title })

interface NewTaskDialogProps {
    /** Rótulo do pré-requisito; `null` = tarefa inicial do épico. */
    after: string | null
    onSubmit: (title: string) => void
    onClose: () => void
}

/** Tarefa nova do rascunho: a tarefa e a issue só nascem ao salvar a estrutura. */
export function NewTaskDialog({ after, onSubmit, onClose }: NewTaskDialogProps) {
    const form = useForm<{ title: string }>({ resolver: zodResolver(schema), mode: "onChange", defaultValues: { title: "" } })
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent>
                <form className="space-y-4" onSubmit={form.handleSubmit(({ title }) => onSubmit(title))}>
                    <DialogHeader>
                        <DialogTitle>{after ? `Nova tarefa que depende de ${after}` : "Nova tarefa no épico"}</DialogTitle>
                        <DialogDescription>Ela entra no rascunho. A tarefa e a issue só são criadas quando você salvar a estrutura.</DialogDescription>
                    </DialogHeader>
                    <Field id="epic-graph-new-title" label="Título" error={form.formState.errors.title?.message}>
                        <Input id="epic-graph-new-title" autoFocus autoComplete="off" aria-invalid={Boolean(form.formState.errors.title)} {...form.register("title")} />
                    </Field>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose}>
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={!form.formState.isValid}>
                            Incluir no rascunho
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
