"use client"

import { useState } from "react"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { FORM_GRID } from "@/components/ui/form-grid"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { muralOwnerFormSchema, type MuralOwnerFormInput } from "../../../murals/schemas"
import { RoutineAgentPicker, type RoutineAgentOption } from "../../RoutineAgentPicker"

/**
 * Formulário de um mural na seção Murais (OPE-256): nome, agentes com acesso e descrição, com o MESMO schema da API
 * (validação em tempo real). Ao menos um agente: o último escolhido não pode ser desmarcado.
 */
export function MuralForm({
    idPrefix,
    initial,
    agents,
    pending,
    submitLabel,
    onSubmit,
    onCancel,
}: {
    idPrefix: string
    initial: MuralOwnerFormInput
    agents: RoutineAgentOption[]
    pending: boolean
    submitLabel: string
    /** Recebe também os valores vistos ao abrir (para enviar só o que mudou). */
    onSubmit: (values: MuralOwnerFormInput, initial: MuralOwnerFormInput) => void
    onCancel: () => void
}) {
    // Retrato do momento em que o formulário abriu (o tempo real pode trocar `initial` depois).
    const [opened] = useState(initial)
    const form = useForm<MuralOwnerFormInput>({ resolver: zodResolver(muralOwnerFormSchema), mode: "onChange", defaultValues: opened })
    const errors = form.formState.errors
    return (
        <form className="space-y-4" onSubmit={form.handleSubmit((values) => onSubmit(values, opened))} aria-label={submitLabel}>
            <div className={FORM_GRID}>
                <Field id={`${idPrefix}-name`} label="Nome (rótulo da aba)" error={errors.nome?.message}>
                    <Input id={`${idPrefix}-name`} placeholder="Ex.: Candidaturas" autoFocus {...form.register("nome")} />
                </Field>
                <Field id={`${idPrefix}-agents`} label="Agentes com acesso" error={errors.agentIds?.message}>
                    <Controller
                        control={form.control}
                        name="agentIds"
                        render={({ field }) => <RoutineAgentPicker id={`${idPrefix}-agents`} items={agents} selected={field.value} onChange={field.onChange} minSelected={1} minSelectedReason="Um mural precisa de ao menos um agente: para tirá-lo de todos, exclua o mural" invalid={Boolean(errors.agentIds)} />}
                    />
                </Field>
                <Field id={`${idPrefix}-description`} label="Descrição" error={errors.descricao?.message}>
                    <Textarea id={`${idPrefix}-description`} rows={2} placeholder="Para que serve o mural (vai no catálogo das instruções dos agentes)" {...form.register("descricao")} />
                </Field>
            </div>
            <p className="text-xs text-muted-foreground">Todos os agentes com acesso veem a aba e escrevem no mural. Quem sai perde a aba; o mural continua nos outros.</p>
            <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={onCancel}>
                    Cancelar
                </Button>
                <Button type="submit" size="sm" disabled={pending}>
                    {submitLabel}
                </Button>
            </div>
        </form>
    )
}
