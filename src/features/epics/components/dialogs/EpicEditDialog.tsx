"use client"

import { useEffect } from "react"
import { useForm, type Control } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2 } from "lucide-react"
import type { z } from "zod"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { epicIdentitySchema } from "../../schemas"
import type { EpicSummaryDto } from "../../types"
import { EpicAppearanceFields, type EpicAppearanceValues } from "../fields/EpicAppearanceFields"

const schema = epicIdentitySchema.pick({ title: true, color: true, icon: true, columnName: true })
type Values = z.infer<typeof schema>

const valuesOf = ({ title, color, icon, columnName }: EpicSummaryDto): Values => ({ title, color, icon, columnName })

/** Nome e aparência do épico; a coluna dele acompanha. */
export function EpicEditDialog({ epic, open, submitting, onSubmit, onClose }: { epic: EpicSummaryDto; open: boolean; submitting: boolean; onSubmit: (values: Values) => Promise<void> | void; onClose: () => void }) {
    const form = useForm<Values>({ resolver: zodResolver(schema), mode: "onChange", defaultValues: valuesOf(epic) })
    useEffect(() => {
        // Só ao abrir: uma atualização em tempo real não apaga o que está sendo digitado.
        if (open) form.reset(valuesOf(epic))
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, form])
    const errors = form.formState.errors

    return (
        <Dialog open={open} onOpenChange={(next) => !next && !submitting && onClose()}>
            <DialogContent className="sm:max-w-xl">
                <form className="space-y-4" onSubmit={form.handleSubmit((values) => onSubmit(values))}>
                    <DialogHeader>
                        <DialogTitle>Editar o épico {epic.code}</DialogTitle>
                        <DialogDescription>O nome, a cor e o ícone também valem para a coluna do épico no quadro.</DialogDescription>
                    </DialogHeader>
                    <Field id="epic-edit-title" label="Título" error={errors.title?.message}>
                        <Input id="epic-edit-title" aria-invalid={errors.title ? true : undefined} {...form.register("title")} />
                    </Field>
                    <EpicAppearanceFields control={form.control as unknown as Control<EpicAppearanceValues>} errors={errors} idPrefix="epic-edit" />
                    <DialogFooter>
                        <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={submitting || !form.formState.isValid}>
                            {submitting && <Loader2 className="animate-spin" aria-hidden />} Salvar
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
