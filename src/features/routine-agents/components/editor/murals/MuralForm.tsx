"use client"

import { useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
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
 *
 * Conflito de acesso (409 `MURAL_ACCESS_CHANGED`, `accessConflict`): mostra os acessos atuais (`liveAgentIds`) e trava o
 * "Salvar" até o dono recarregar a seleção a partir deles (vira a nova base esperada), mantendo nome e descrição digitados.
 */
export function MuralForm({
    idPrefix,
    initial,
    agents,
    pending,
    submitLabel,
    onSubmit,
    onCancel,
    liveAgentIds,
    accessConflict = false,
    onAccessReloaded,
}: {
    idPrefix: string
    initial: MuralOwnerFormInput
    agents: RoutineAgentOption[]
    pending: boolean
    submitLabel: string
    /** Recebe também a base da edição (valores vistos ao abrir, ou o acesso recarregado) para enviar só o que mudou. */
    onSubmit: (values: MuralOwnerFormInput, initial: MuralOwnerFormInput) => void
    onCancel: () => void
    /** Acesso atual do mural (relido pelo tempo real). */
    liveAgentIds?: string[]
    accessConflict?: boolean
    onAccessReloaded?: () => void
}) {
    // Base da edição: o retrato da abertura (o tempo real pode trocar `initial` depois); o acesso só muda ao recarregar.
    const [opened, setOpened] = useState(initial)
    const form = useForm<MuralOwnerFormInput>({ resolver: zodResolver(muralOwnerFormSchema), mode: "onChange", defaultValues: opened })
    const errors = form.formState.errors
    const nameOf = (id: string) => agents.find((agent) => agent.id === id)?.title ?? "Agente removido"
    const reloadAccess = () => {
        if (!liveAgentIds) return
        setOpened((current) => ({ ...current, agentIds: [...liveAgentIds] }))
        form.setValue("agentIds", [...liveAgentIds], { shouldDirty: true, shouldValidate: true })
        onAccessReloaded?.()
    }
    return (
        <form className="space-y-4" onSubmit={form.handleSubmit((values) => onSubmit(values, opened))} aria-label={submitLabel}>
            <AnimatePresence initial={false}>
            {accessConflict && liveAgentIds && (
                <motion.div key="conflict" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }} role="alert" className="space-y-2 rounded-md border border-warning/50 bg-warning/10 p-3 text-xs" data-testid="mural-access-conflict">
                    <p className="font-medium text-foreground">Os agentes com acesso a este mural mudaram em outra sessão.</p>
                    <p className="text-muted-foreground">Agora: {liveAgentIds.map(nameOf).join(", ")}. Recarregue a seleção a partir dos acessos atuais e revise antes de salvar; o nome e a descrição digitados ficam.</p>
                    <Button type="button" size="sm" variant="outline" className="h-7" onClick={reloadAccess}>
                        Recarregar acessos atuais
                    </Button>
                </motion.div>
            )}
            </AnimatePresence>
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
                <Button type="submit" size="sm" disabled={pending || accessConflict} title={accessConflict ? "Recarregue os acessos atuais antes de salvar" : undefined}>
                    {submitLabel}
                </Button>
            </div>
        </form>
    )
}
