"use client"

import { useEffect } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { dependencyExceptionSchema } from "../../schemas"
import type { DependencyStateDto } from "../../types"

interface DependencyExceptionDialogProps {
    dependency: DependencyStateDto | null
    submitting: boolean
    onSubmit: (reason: string) => Promise<void> | void
    onClose: () => void
}

/** Libera uma dependência específica sem a entrega comprovada; o motivo fica registrado na auditoria. */
export function DependencyExceptionDialog({ dependency, submitting, onSubmit, onClose }: DependencyExceptionDialogProps) {
    const form = useForm<{ reason: string }>({ resolver: zodResolver(dependencyExceptionSchema), mode: "onChange", defaultValues: { reason: "" } })
    useEffect(() => {
        if (dependency) form.reset({ reason: "" })
    }, [dependency, form])
    const error = form.formState.errors.reason?.message

    return (
        <Dialog open={dependency !== null} onOpenChange={(open) => !open && !submitting && onClose()}>
            <DialogContent>
                <form className="space-y-4" onSubmit={form.handleSubmit(({ reason }) => onSubmit(reason))}>
                    <DialogHeader>
                        <DialogTitle>Liberar {dependency?.label} com exceção?</DialogTitle>
                        <DialogDescription>A tarefa deixa de esperar só por este pré-requisito, mesmo sem merge comprovado. Os outros continuam valendo.</DialogDescription>
                    </DialogHeader>
                    <Field id="exception-reason" label="Motivo" error={error}>
                        <Textarea id="exception-reason" rows={3} autoFocus placeholder="Ex.: entrega feita fora do repositório" aria-invalid={error ? true : undefined} {...form.register("reason")} />
                    </Field>
                    <DialogFooter>
                        <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={submitting || !form.formState.isValid}>
                            {submitting && <Loader2 className="animate-spin" aria-hidden />} Liberar
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
