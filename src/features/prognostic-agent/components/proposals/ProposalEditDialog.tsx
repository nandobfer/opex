"use client"

import { useState } from "react"
import { Controller, useForm, type Control, type FieldPath } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2 } from "lucide-react"
import type { z } from "zod"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { OptionTabs } from "@/components/ui/option-tabs"
import { Textarea } from "@/components/ui/textarea"
import { EFFORT_LABELS, EFFORTS, PROPOSAL_TYPE_LABELS, PROPOSAL_TYPES } from "../../constants"
import { useProposalActions } from "../../hooks/useProposals"
import { proposalContentSchema, type ProposalContent } from "../../schemas"
import type { ProposalDto } from "../../types"

const TEXTS = [
    { name: "impact", label: "Impacto" },
    { name: "risk", label: "Risco" },
    { name: "expectedResult", label: "Resultado esperado" },
    { name: "reassessment", label: "Como reavaliar" },
] as const
const LISTS = [
    { name: "experience", label: "Experiência: o que a pessoa vê e faz, um passo por linha" },
    { name: "rules", label: "Regras, uma por linha (opcional)" },
    { name: "acceptance", label: "Critérios de aceite, um por linha" },
    { name: "tests", label: "Testes, um por linha" },
] as const
const TYPE_OPTIONS = PROPOSAL_TYPES.map((value) => ({ value, label: PROPOSAL_TYPE_LABELS[value] }))
const EFFORT_OPTIONS = EFFORTS.map((value) => ({ value, label: EFFORT_LABELS[value] }))

type FormValues = z.input<typeof proposalContentSchema>

const linesOf = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean)

/** Lista escrita uma linha por item; o texto digitado fica como está enquanto a pessoa escreve. */
function LinesInput({ id, control, name, invalid }: { id: string; control: Control<FormValues, unknown, ProposalContent>; name: FieldPath<FormValues>; invalid: boolean }) {
    return (
        <Controller
            control={control}
            name={name}
            render={({ field }) => <LinesText id={id} initial={(field.value as string[]).join("\n")} invalid={invalid} onBlur={field.onBlur} onChange={(text) => field.onChange(linesOf(text))} />}
        />
    )
}

function LinesText({ id, initial, invalid, onBlur, onChange }: { id: string; initial: string; invalid: boolean; onBlur: () => void; onChange: (text: string) => void }) {
    const [text, setText] = useState(initial)
    return (
        <Textarea
            id={id}
            rows={4}
            aria-invalid={invalid}
            value={text}
            onBlur={onBlur}
            onChange={(event) => {
                setText(event.target.value)
                onChange(event.target.value)
            }}
        />
    )
}

/** O erro pode ser da lista ou de uma das linhas. */
function listError(error: unknown): string | undefined {
    if (!error) return undefined
    const { message } = error as { message?: string }
    if (message) return message
    const items = Array.isArray(error) ? (error as ({ message?: string } | undefined)[]) : []
    const index = items.findIndex(Boolean)
    return index < 0 ? undefined : `Linha ${index + 1}: ${items[index]!.message}`
}

/** Edição do texto da proposta. Evidência, alvo e achados continuam os da análise. */
export function ProposalEditDialog({ proposal, onClose }: { proposal: ProposalDto; onClose: () => void }) {
    // A versão é a de quando o diálogo abriu: se a proposta mudar nesse meio-tempo, o servidor recusa em vez de sobrescrever.
    const [version] = useState(proposal.version)
    const { edit } = useProposalActions(proposal.id)
    const form = useForm<FormValues, unknown, ProposalContent>({
        resolver: zodResolver(proposalContentSchema),
        mode: "onChange",
        defaultValues: {
            title: proposal.title,
            type: proposal.type,
            impact: proposal.impact,
            risk: proposal.risk,
            effort: proposal.effort,
            expectedResult: proposal.expectedResult,
            reassessment: proposal.reassessment,
            brief: proposal.brief ?? { experience: [], rules: [], acceptance: [], tests: [], dependencies: [] },
        },
    })
    const { errors } = form.formState
    return (
        <Dialog open onOpenChange={(open) => !open && !edit.isPending && onClose()}>
            <DialogContent className="flex max-h-[90dvh] max-w-2xl flex-col overflow-hidden">
                <form className="flex min-h-0 flex-1 flex-col gap-4" onSubmit={form.handleSubmit((content) => edit.mutate({ version, content }, { onSuccess: onClose }))}>
                    <DialogHeader>
                        <DialogTitle>Editar proposta</DialogTitle>
                        <DialogDescription>Este texto vira a descrição da tarefa. A evidência e a entrega investigada continuam as da análise.</DialogDescription>
                    </DialogHeader>
                    <div className="-mx-6 min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-1">
                        <Field id="proposal-title" label="Título" error={errors.title?.message}>
                            <Input id="proposal-title" autoComplete="off" aria-invalid={Boolean(errors.title)} {...form.register("title")} />
                        </Field>
                        <div className="space-y-1.5">
                            <Label className="text-xs font-semibold">Tipo</Label>
                            <Controller control={form.control} name="type" render={({ field }) => <OptionTabs aria-label="Tipo" options={TYPE_OPTIONS} value={field.value} onChange={field.onChange} />} />
                        </div>
                        <div className="space-y-1.5">
                            <Label className="text-xs font-semibold">Esforço</Label>
                            <Controller control={form.control} name="effort" render={({ field }) => <OptionTabs aria-label="Esforço" options={EFFORT_OPTIONS} value={field.value} onChange={field.onChange} />} />
                        </div>
                        {TEXTS.map(({ name, label }) => (
                            <Field key={name} id={`proposal-${name}`} label={label} error={errors[name]?.message}>
                                <Textarea id={`proposal-${name}`} rows={3} aria-invalid={Boolean(errors[name])} {...form.register(name)} />
                            </Field>
                        ))}
                        {LISTS.map(({ name, label }) => (
                            <Field key={name} id={`proposal-${name}`} label={label} error={listError(errors.brief?.[name])}>
                                <LinesInput id={`proposal-${name}`} control={form.control} name={`brief.${name}`} invalid={Boolean(errors.brief?.[name])} />
                            </Field>
                        ))}
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" disabled={edit.isPending} onClick={onClose}>
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={edit.isPending}>
                            {edit.isPending && <Loader2 className="animate-spin" aria-hidden />} Salvar
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
