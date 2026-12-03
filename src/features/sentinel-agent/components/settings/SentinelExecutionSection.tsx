"use client"

import { AnimatePresence, motion } from "framer-motion"
import { Controller, type UseFormReturn } from "react-hook-form"
import { Info } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { FormToggleCard } from "@/components/ui/toggle-card"
import type { AiFeatureAvailability } from "@/features/ai/types"
import type { AiProviderId, AiProviderStatusDto } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { ProviderModelCard } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/shared/ProviderModelCard"
import { SENTINEL_EXECUTION_LABELS, SENTINEL_TIMEOUT_MAX, SENTINEL_TIMEOUT_MIN, type SentinelExecution } from "../../constants"
import type { SentinelModelPart, SentinelSettings } from "../../schemas"
import { SentinelFallbacksField } from "./SentinelFallbacksField"
import { SentinelThresholdSlider } from "./SentinelThresholdSlider"

const noticeMotion = { initial: { opacity: 0, height: 0 }, animate: { opacity: 1, height: "auto" }, exit: { opacity: 0, height: 0 }, transition: { duration: 0.2 } }

const COPY: Record<SentinelExecution, { toggle: string; threshold: string; instructions: string }> = {
    triage: {
        toggle: "Depois do planejamento, transforma em cards de decisão só o que precisa de você no plano. Desligada, o plano vai direto para Plano pronto, sem cards.",
        threshold: "Nota no limiar ou acima vira decisão do dono no plano.",
        instructions: "Ex.: decisões de layout podem seguir sem mim.",
    },
    review: {
        toggle: "Depois da implementação, confere o diff contra o que você decidiu (plano aprovado + respostas da triagem). Desligada, a implementação segue direto para o Adversário ou a prévia/PR.",
        threshold: "Nota no limiar ou acima, sem decorrer do que você decidiu, vira desvio.",
        instructions: "Ex.: testes e mensagens novos que cumprem o plano não precisam de mim.",
    },
}

/**
 * Seção de UMA execução do Agente Sentinela (OPE-248, D1/D2): ativação e limiar (o padrão global das centrais daquela
 * execução), redator e nota com os fallbacks, tempo máximo e instruções próprias. Nada aqui vale para a outra execução.
 */
export function SentinelExecutionSection({ form, execution, providers, availability, dirty }: { form: UseFormReturn<SentinelSettings>; execution: SentinelExecution; providers: AiProviderStatusDto[]; availability: AiFeatureAvailability | undefined; dirty: boolean }) {
    const errors = form.formState.errors
    const ownErrors = errors[execution]
    const policyErrors = errors.defaults?.[execution]
    const idPrefix = `sentinel-${execution}`
    const thresholdLabel = `Limiar da ${SENTINEL_EXECUTION_LABELS[execution].toLowerCase()} (%)`
    const changeProvider = (part: SentinelModelPart) => (next: AiProviderId) => {
        if (next === form.getValues(`${execution}.${part}.provider`)) return
        form.setValue(`${execution}.${part}.provider`, next as never, { shouldDirty: true, shouldValidate: true })
        form.setValue(`${execution}.${part}.model`, null, { shouldDirty: true, shouldValidate: true })
        form.setValue(`${execution}.${part}.variant`, null, { shouldDirty: true })
    }
    const names = (part: SentinelModelPart) => ({ provider: `${execution}.${part}.provider`, model: `${execution}.${part}.model`, agent: `${execution}.${part}.agent`, variant: `${execution}.${part}.variant` })
    return (
        <div className="space-y-6" data-testid={`${idPrefix}-section`}>
            <Card>
                <CardContent className="space-y-3 pt-6">
                    <FormToggleCard<SentinelSettings> control={form.control} name={`defaults.${execution}.enabled`} id={`${idPrefix}-enabled`} label={SENTINEL_EXECUTION_LABELS[execution]} description={COPY[execution].toggle} />
                    {execution === "review" ? (
                        // D6: o limiar da conferência é um slider de 5 em 5.
                        <Controller
                            control={form.control}
                            name="defaults.review.threshold"
                            render={({ field }) => <SentinelThresholdSlider id={`${idPrefix}-threshold`} label={thresholdLabel} value={field.value} onChange={field.onChange} onBlur={field.onBlur} error={policyErrors?.threshold?.message} />}
                        />
                    ) : (
                        <Field id={`${idPrefix}-threshold`} label={thresholdLabel} error={policyErrors?.threshold?.message}>
                            <Controller
                                control={form.control}
                                name={`defaults.${execution}.threshold`}
                                render={({ field }) => (
                                    <Input id={`${idPrefix}-threshold`} type="number" min={0} max={100} step={5} value={field.value} onChange={(event) => field.onChange(event.target.value === "" ? 0 : Number(event.target.value))} aria-invalid={policyErrors?.threshold ? true : undefined} />
                                )}
                            />
                        </Field>
                    )}
                    <p className="text-xs text-muted-foreground">{COPY[execution].threshold} Vale para as centrais que seguem o padrão global; cada central pode personalizar na aba Sentinela dela.</p>
                    <AnimatePresence initial={false}>
                        {!dirty && availability && !availability.available && availability.reason && (
                            <motion.p key="availability" {...noticeMotion} className="flex items-start gap-2 overflow-hidden text-xs text-muted-foreground">
                                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {availability.reason}
                            </motion.p>
                        )}
                    </AnimatePresence>
                </CardContent>
            </Card>
            <section aria-label={`Redator da ${SENTINEL_EXECUTION_LABELS[execution].toLowerCase()}`} className="space-y-2">
                <p className="text-sm font-medium">{execution === "triage" ? "Redator (divide o plano em itens e escreve os cards de decisão)" : "Redator (explica os desvios)"}</p>
                <ProviderModelCard form={form} providers={providers.filter((provider) => provider.id !== "jev")} onProviderChange={changeProvider("writer")} names={names("writer")} hideAgent idPrefix={`${idPrefix}-writer`} />
                <SentinelFallbacksField form={form} execution={execution} part="writer" providers={providers} />
            </section>
            <section aria-label={`Quem dá a nota na ${SENTINEL_EXECUTION_LABELS[execution].toLowerCase()}`} className="space-y-2">
                <p className="text-sm font-medium">Quem dá a nota (JEV com perguntas tipadas, ou um modelo de texto)</p>
                <ProviderModelCard form={form} providers={providers} onProviderChange={changeProvider("scorer")} names={names("scorer")} hideAgent idPrefix={`${idPrefix}-scorer`} />
                <SentinelFallbacksField form={form} execution={execution} part="scorer" providers={providers} />
            </section>
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Instruções e tempo</CardTitle>
                    <CardDescription>As instruções desta execução entram depois das instruções gerais (seção Geral), no redator e no modelo de texto que dá a nota.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <Field id={`${idPrefix}-timeout`} label="Tempo máximo de cada chamada (segundos)" error={ownErrors?.timeoutSeconds?.message}>
                        <Controller
                            control={form.control}
                            name={`${execution}.timeoutSeconds`}
                            render={({ field }) => <Input id={`${idPrefix}-timeout`} type="number" min={SENTINEL_TIMEOUT_MIN} max={SENTINEL_TIMEOUT_MAX} value={field.value} onChange={(event) => field.onChange(Number(event.target.value))} />}
                        />
                    </Field>
                    <Field id={`${idPrefix}-instructions`} label={`Instruções da ${SENTINEL_EXECUTION_LABELS[execution].toLowerCase()}`} error={ownErrors?.instructions?.message}>
                        <Textarea id={`${idPrefix}-instructions`} rows={4} placeholder={COPY[execution].instructions} {...form.register(`${execution}.instructions`)} />
                    </Field>
                </CardContent>
            </Card>
        </div>
    )
}

/** Skeleton de uma seção de execução: ativação + limiar, redator e nota (cada um com fallbacks) e instruções. */
export function SentinelExecutionSectionSkeleton() {
    return (
        <div className="space-y-6" data-testid="sentinel-execution-skeleton">
            <Skeleton className="h-36 w-full" />
            {["writer", "scorer"].map((part) => (
                <div key={part} className="space-y-2">
                    <Skeleton className="h-4 w-64" />
                    <Skeleton className="h-36 w-full" />
                    <Skeleton className="h-28 w-full" />
                </div>
            ))}
            <Skeleton className="h-56 w-full" />
        </div>
    )
}
