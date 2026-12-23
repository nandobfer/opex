"use client"

import { useEffect } from "react"
import { motion } from "framer-motion"
import { Controller, useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { FORM_GRID } from "@/components/ui/form-grid"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { DEFAULT_COLUMN_COLOR, normalizeColor } from "@/lib/colors"
import { ColorPaletteField } from "@/features/color-palette/components/ColorPaletteField"
import type { TaskColumnDto } from "../board"
import { columnInputSchema, type ColumnInput } from "../schemas"
import { ColumnIconField } from "./ColumnIconField"
import { ColumnIconView } from "./column-icons"

interface ColumnFormDialogProps {
    open: boolean
    /** Coluna em edição; `null` = nova. */
    column: TaskColumnDto | null
    submitting: boolean
    onSubmit: (values: ColumnInput) => Promise<void> | void
    onClose: () => void
}

const EMPTY: ColumnInput = { name: "", color: DEFAULT_COLUMN_COLOR, icon: "star", description: "", wipLimit: null }

/** Criar/editar coluna do quadro: nome, cor, ícone, descrição e limite (WIP). */
export function ColumnFormDialog({ open, column, submitting, onSubmit, onClose }: ColumnFormDialogProps) {
    const form = useForm<ColumnInput>({ resolver: zodResolver(columnInputSchema), mode: "onChange", defaultValues: EMPTY })

    useEffect(() => {
        if (!open) return
        form.reset(column ? { name: column.name, color: normalizeColor(column.color) ?? DEFAULT_COLUMN_COLOR, icon: column.icon, description: column.description ?? "", wipLimit: column.wipLimit } : EMPTY)
    }, [open, column, form])

    const [color, icon, name] = useWatch({ control: form.control, name: ["color", "icon", "name"] })
    const errors = form.formState.errors

    return (
        <Dialog open={open} onOpenChange={(next) => !next && !submitting && onClose()}>
            <DialogContent className="sm:max-w-xl">
                <form
                    className="space-y-5"
                    onSubmit={form.handleSubmit(async (values) => {
                        await onSubmit(values)
                    })}
                >
                    <DialogHeader>
                        <DialogTitle>{column ? "Editar coluna" : "Nova coluna"}</DialogTitle>
                        <DialogDescription>Coluna do quadro: organiza suas tarefas. Mover uma tarefa para cá é só uma mudança de coluna.</DialogDescription>
                    </DialogHeader>

                    <motion.div layout className="flex items-center gap-2 rounded-lg border border-t-4 bg-muted/40 px-3 py-2" style={{ borderTopColor: color }} aria-hidden>
                        <ColumnIconView icon={icon} className="h-4 w-4 text-muted-foreground" />
                        <span className="truncate text-xs font-semibold uppercase tracking-wide">{name.trim() || "Nome da coluna"}</span>
                        <span className="ml-auto rounded border px-1 py-px text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">Coluna</span>
                    </motion.div>

                    <div className={FORM_GRID}>
                        <Field id="column-name" label="Nome" error={errors.name?.message}>
                            <Input id="column-name" autoFocus placeholder="Ex.: Aguardando cliente" {...form.register("name")} aria-invalid={errors.name ? true : undefined} />
                        </Field>
                        <Field id="column-wip" label="Limite de tarefas (opcional)" error={errors.wipLimit?.message}>
                            <Input
                                id="column-wip"
                                type="number"
                                min={1}
                                max={999}
                                placeholder="Sem limite"
                                {...form.register("wipLimit", { setValueAs: (value: unknown) => (value === "" || value === null || value === undefined ? null : Number(value)) })}
                                aria-invalid={errors.wipLimit ? true : undefined}
                            />
                        </Field>
                    </div>

                    <Field id="column-color" label="Cor" error={errors.color?.message}>
                        <Controller
                            control={form.control}
                            name="color"
                            render={({ field }) => <ColorPaletteField id="column-color" value={field.value || null} onChange={(next) => next && field.onChange(next)} />}
                        />
                    </Field>

                    <Field id="column-icon-search" label="Ícone">
                        {/* A busca recomeça vazia a cada abertura: o diálogo desmonta o conteúdo ao fechar. */}
                        <Controller control={form.control} name="icon" render={({ field }) => <ColumnIconField id="column-icon-search" value={field.value} onChange={field.onChange} />} />
                    </Field>

                    <Field id="column-description" label="Descrição (opcional)" error={errors.description?.message}>
                        <Textarea id="column-description" rows={2} placeholder="Aparece ao passar o mouse no cabeçalho da coluna" {...form.register("description")} />
                    </Field>

                    <DialogFooter>
                        <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={submitting || !form.formState.isValid}>
                            {submitting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}
                            {column ? "Salvar" : "Criar coluna"}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
