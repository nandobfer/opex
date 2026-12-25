"use client"

import { useEffect, useState } from "react"
import { useForm, type Control, type FieldErrors } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { epicExecutionConfigSchema } from "../../execution/schemas"
import type { EpicEditValues } from "../../hooks/useSaveEpic"
import { epicIdentitySchema } from "../../schemas"
import type { EpicSummaryDto } from "../../types"
import { EpicAppearanceFields, type EpicAppearanceValues } from "../fields/EpicAppearanceFields"
import { EpicExecutionFields, type EpicExecutionValues } from "../fields/EpicExecutionFields"

const schema = epicIdentitySchema.pick({ title: true, color: true, icon: true, columnName: true }).extend({ execution: epicExecutionConfigSchema })

const valuesOf = ({ title, color, icon, columnName, execution: { mode, maxParallel, flow } }: EpicSummaryDto): EpicEditValues => ({ title, color, icon, columnName, execution: { mode, maxParallel, flow } })

/** Nome, aparência e execução do épico; a coluna dele acompanha o nome, a cor e o ícone. */
export function EpicEditDialog({ epic, open, submitting, onSubmit, onClose }: { epic: EpicSummaryDto; open: boolean; submitting: boolean; onSubmit: (values: EpicEditValues) => Promise<void> | void; onClose: () => void }) {
    const form = useForm<EpicEditValues>({ resolver: zodResolver(schema), mode: "onChange", defaultValues: valuesOf(epic) })
    const [stopping, setStopping] = useState<EpicEditValues | null>(null)
    useEffect(() => {
        // Só ao abrir: uma atualização em tempo real não apaga o que está sendo digitado.
        if (open) form.reset(valuesOf(epic))
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, form])
    const errors = form.formState.errors
    const submit = (values: EpicEditValues) => (epic.execution.state === "running" && values.execution.mode !== "automatic" ? setStopping(values) : onSubmit(values))

    return (
        <Dialog open={open} onOpenChange={(next) => !next && !submitting && onClose()}>
            <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
                <form className="flex min-h-0 flex-1 flex-col" onSubmit={form.handleSubmit(submit)}>
                    <DialogHeader className="shrink-0 border-b p-6 pr-12">
                        <DialogTitle>Editar o épico {epic.code}</DialogTitle>
                        <DialogDescription>O nome, a cor e o ícone também valem para a coluna do épico no quadro. Mudar a execução não abre nenhuma mesa.</DialogDescription>
                    </DialogHeader>
                    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
                        <Field id="epic-edit-title" label="Título" error={errors.title?.message}>
                            <Input id="epic-edit-title" aria-invalid={errors.title ? true : undefined} {...form.register("title")} />
                        </Field>
                        <EpicAppearanceFields control={form.control as unknown as Control<EpicAppearanceValues>} errors={errors} idPrefix="epic-edit" />
                        <EpicExecutionFields control={form.control as unknown as Control<EpicExecutionValues>} errors={errors as FieldErrors<EpicExecutionValues>} idPrefix="epic-edit-execution" />
                    </div>
                    <DialogFooter className="shrink-0 border-t px-6 py-4">
                        <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={submitting || !form.formState.isValid}>
                            {submitting && <Loader2 className="animate-spin" aria-hidden />} Salvar
                        </Button>
                    </DialogFooter>
                </form>
                <ConfirmDialog
                    open={stopping !== null}
                    onOpenChange={(next) => !next && setStopping(null)}
                    title="Sair do modo Automático?"
                    description="O épico está em execução e será pausado. As mesas em andamento continuam; nenhuma nova abre sozinha."
                    confirmLabel="Pausar e salvar"
                    pending={submitting}
                    onConfirm={() => {
                        if (stopping) void onSubmit(stopping)
                        setStopping(null)
                    }}
                />
            </DialogContent>
        </Dialog>
    )
}
