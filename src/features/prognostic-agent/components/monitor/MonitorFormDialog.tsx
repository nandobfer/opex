"use client"

import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { FORM_GRID } from "@/components/ui/form-grid"
import { OptionTabs } from "@/components/ui/option-tabs"
import { ReasonButton } from "@/components/ui/reason-button"
import { FormToggleCard } from "@/components/ui/toggle-card"
import { SEVERITIES, SEVERITY_LABELS, WINDOW_PERIOD_LABELS, WINDOW_PERIODS } from "../../constants"
import { useBillingConsent } from "../../hooks/useBillingConsent"
import { useMonitorActions } from "../../hooks/useMonitor"
import { FREQUENCY_OPTIONS } from "../../monitor/constants"
import { DEFAULT_MONITOR_CONFIG, monitorConfigSchema, type MonitorConfig } from "../../monitor/schemas"
import type { MonitorDto } from "../../monitor/types"
import { NumberInput } from "../settings/NumberInput"
import { BillingField } from "./BillingField"

const FREQUENCIES = FREQUENCY_OPTIONS.map((days) => ({ value: String(days), label: days === 1 ? "Todo dia" : `${days} dias` }))
const PERIODS = WINDOW_PERIODS.map((value) => ({ value, label: WINDOW_PERIOD_LABELS[value] }))
const SEVERITY_OPTIONS = SEVERITIES.map((value) => ({ value, label: SEVERITY_LABELS[value] }))
const TABS = "w-full overflow-x-auto"

/** Ativar ou editar o acompanhamento. O motor, o modelo e os limites vêm da configuração do agente ou do épico. */
export function MonitorFormDialog({ monitor, onClose }: { monitor: MonitorDto; onClose: () => void }) {
    const { save } = useMonitorActions(monitor.epicId)
    const form = useForm<MonitorConfig>({ resolver: zodResolver(monitorConfigSchema), mode: "onChange", defaultValues: monitor.config ?? { ...DEFAULT_MONITOR_CONFIG, monthlyTokens: Number.NaN } })
    const { errors } = form.formState
    const activating = monitor.state === "disabled"
    const { billing, authorized, engine, usdRequired } = monitor
    const { accepted, accept } = useBillingConsent(billing)
    const blocked = !billing ? "Configure o motor e a cobrança do agente antes" : authorized || accepted ? null : "Autorize a origem da cobrança"
    const submit = form.handleSubmit((config) => save.mutate({ config, ...(!authorized && accepted ? { billing: accepted } : {}) }, { onSuccess: onClose }))
    const number = (name: "minIntervalHours" | "minSample" | "monthlyTokens" | "monthlyUsd", label: string, extra: { hint?: string; step?: string; placeholder?: string } = {}) => (
        <Field id={`monitor-${name}`} label={label} error={errors[name]?.message}>
            <Controller
                control={form.control}
                name={name}
                render={({ field }) => (
                    <NumberInput
                        ref={field.ref}
                        id={`monitor-${name}`}
                        step={extra.step}
                        placeholder={extra.placeholder}
                        aria-invalid={Boolean(errors[name])}
                        optional={name === "monthlyUsd"}
                        value={field.value}
                        onBlur={field.onBlur}
                        onChange={field.onChange}
                    />
                )}
            />
            {extra.hint && <p className="text-xs text-muted-foreground">{extra.hint}</p>}
        </Field>
    )
    return (
        <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
            <DialogContent className="flex max-h-[90dvh] max-w-2xl flex-col overflow-hidden">
                <DialogHeader>
                    <DialogTitle>{activating ? "Acompanhar o épico" : "Configurar o acompanhamento"}</DialogTitle>
                    <DialogDescription>O Opex confere os dados e só usa IA quando há base nova. Nenhuma tarefa é criada ou liberada sem você.</DialogDescription>
                </DialogHeader>
                <form className="-mx-6 min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-1" onSubmit={submit} id="monitor-form">
                    {monitor.preview && (
                        <p role="note" className="rounded-lg border p-3 text-sm text-(--chart-negative-3)">
                            Esta é uma prévia e usa o mesmo banco do Opex original: o que você salvar aqui vale nele.
                        </p>
                    )}
                    <Field id="monitor-frequency" label="Reavaliar a cada">
                        <Controller control={form.control} name="frequencyDays" render={({ field }) => <OptionTabs id="monitor-frequency" aria-label="Reavaliar a cada" className={TABS} options={FREQUENCIES} value={String(field.value)} onChange={(value) => field.onChange(Number(value))} />} />
                    </Field>
                    <FormToggleCard id="monitor-publication" control={form.control} name="afterPublication" label="Reavaliar depois de publicar" description="Uma versão nova com entregas do épico marca a reavaliação para o fim do período de observação." onLabel="Sim" offLabel="Não" />
                    <Field id="monitor-observation" label="Período de observação">
                        <Controller control={form.control} name="observation" render={({ field }) => <OptionTabs id="monitor-observation" aria-label="Período de observação" className={TABS} options={PERIODS} value={field.value} onChange={field.onChange} />} />
                    </Field>
                    <div className={FORM_GRID}>
                        {number("minIntervalHours", "Intervalo mínimo entre análises (horas)")}
                        {number("minSample", "Medições exigidas por operação")}
                        {number("monthlyTokens", "Orçamento mensal de tokens", { hint: `Uma análise pode usar até ${engine.maxTokens.toLocaleString("pt-BR")} tokens.` })}
                        {number("monthlyUsd", "Orçamento mensal em dólares", { step: "0.01", placeholder: usdRequired ? "Obrigatório nesta cobrança" : "Sem orçamento em dólares" })}
                    </div>
                    <Field id="monitor-severity" label="Avisar a partir da gravidade">
                        <Controller control={form.control} name="noticeSeverity" render={({ field }) => <OptionTabs id="monitor-severity" aria-label="Avisar a partir da gravidade" className={TABS} options={SEVERITY_OPTIONS} value={field.value} onChange={field.onChange} />} />
                        <p className="text-xs text-muted-foreground">Uma regressão comprovada avisa sempre.</p>
                    </Field>
                    <Field id="monitor-environment" label="Ambiente">
                        <p id="monitor-environment" className="text-sm">
                            Produção, o único com registro de versões publicadas.
                        </p>
                    </Field>
                    <Field id="monitor-billing-origin" label="Cobrança">
                        <BillingField monitor={monitor} accepted={accepted !== null} onAccept={accept} disabled={save.isPending} />
                    </Field>
                </form>
                <DialogFooter className="gap-2 sm:space-x-0">
                    <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
                        Cancelar
                    </Button>
                    <ReasonButton disabledReason={blocked} disabled={save.isPending} onClick={() => void submit()}>
                        {save.isPending && <Loader2 className="animate-spin" aria-hidden />} {activating ? "Ativar" : "Salvar"}
                    </ReasonButton>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
