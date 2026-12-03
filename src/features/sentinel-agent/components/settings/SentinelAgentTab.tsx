"use client"

import { useEffect, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { toast } from "sonner"
import { Info, Loader2, Save, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { OptionTabs } from "@/components/ui/option-tabs"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { FormToggleCard } from "@/components/ui/toggle-card"
import { ErrorState } from "@/components/feedback/ErrorState"
import { apiErrorMessage } from "@/lib/api"
import type { AiProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { useAiProviderStatuses } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi"
import { ProviderModelCard } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/shared/ProviderModelCard"
import { SENTINEL_TIMEOUT_MAX, SENTINEL_TIMEOUT_MIN } from "../../constants"
import { DEFAULT_SENTINEL_SETTINGS, sentinelSettingsSchema, type SentinelSettings } from "../../schemas"
import { useSaveSentinelSettings, useSentinelSettings } from "../../hooks/useSentinel"
import { CalibrationSection } from "../calibration/CalibrationSection"
import { SentinelPolicyCard } from "./SentinelPolicyFields"
import { SentinelFallbacksField } from "./SentinelFallbacksField"

type Section = "geral" | "padrao" | "calibracao"
const SECTIONS: { value: Section; label: string }[] = [
    { value: "geral", label: "Geral" },
    { value: "padrao", label: "Padrão das centrais" },
    { value: "calibracao", label: "Calibração" },
]
const sectionMotion = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -6 }, transition: { duration: 0.18 } }
const noticeMotion = { initial: { opacity: 0, height: 0 }, animate: { opacity: 1, height: "auto" }, exit: { opacity: 0, height: 0 }, transition: { duration: 0.2 } }

/**
 * Aba "Sentinela" de `/integracoes/ia` (OPE-232, D6): ativação, o redator (divide o plano, redige os cards e explica os desvios),
 * quem dá a nota (JEV ou modelo de texto), os modelos de fallback de cada um (D12), o padrão das centrais e a calibração (D4). O formulário fica acima das
 * seções (trocar de seção não descarta o rascunho); a calibração age na hora, fora do formulário.
 */
export function SentinelAgentTab({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
    const query = useSentinelSettings()
    const save = useSaveSentinelSettings()
    const { providers } = useAiProviderStatuses(true)
    const form = useForm<SentinelSettings>({ resolver: zodResolver(sentinelSettingsSchema), mode: "onChange", defaultValues: DEFAULT_SENTINEL_SETTINGS })
    const dirty = form.formState.isDirty
    const errors = form.formState.errors
    const [section, setSection] = useState<Section>("geral")

    useEffect(() => {
        if (query.data) form.reset(query.data.settings)
    }, [query.data, form])
    useEffect(() => {
        onDirtyChange(dirty)
        return () => onDirtyChange(false)
    }, [dirty, onDirtyChange])

    if (query.isLoading) return <SentinelAgentTabSkeleton />
    if (query.isError || !query.data) return <ErrorState title="Não foi possível carregar a configuração" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />

    const availability = query.data.availability
    const changeProvider = (part: "writer" | "scorer") => (next: AiProviderId) => {
        if (next === form.getValues(`${part}.provider`)) return
        form.setValue(`${part}.provider`, next as never, { shouldDirty: true, shouldValidate: true })
        form.setValue(`${part}.model`, null, { shouldDirty: true, shouldValidate: true })
        form.setValue(`${part}.variant`, null, { shouldDirty: true })
    }
    const names = (part: "writer" | "scorer") => ({ provider: `${part}.provider`, model: `${part}.model`, agent: `${part}.agent`, variant: `${part}.variant` })
    const submit = form.handleSubmit(
        async (values) => {
            const saved = await save.mutateAsync(values).catch(() => null)
            if (saved) form.reset(saved.settings)
        },
        (formErrors) => {
            setSection(formErrors.defaults && !formErrors.writer && !formErrors.scorer ? "padrao" : "geral")
            toast.error("Corrija os campos destacados antes de salvar")
        },
    )

    return (
        <>
            <OptionTabs<Section> id="sentinel-section" options={SECTIONS} value={section} onChange={setSection} className="w-full" />
            <AnimatePresence mode="wait" initial={false}>
                <motion.div key={section} {...sectionMotion} className="space-y-6">
                    {section === "geral" && (
                        <>
                            <Card>
                                <CardContent className="space-y-3 pt-6">
                                    <FormToggleCard<SentinelSettings>
                                        control={form.control}
                                        name="enabled"
                                        id="sentinel-enabled"
                                        label="Agente Sentinela"
                                        description="Dá a cada item do plano e a cada trecho do diff uma nota de 0 a 100% de quanto precisa de você: decisões no plano antes de implementar e desvios do plano antes do Agente Adversário. Não procura bugs."
                                    />
                                    <AnimatePresence initial={false}>
                                        {!dirty && !availability.available && availability.reason && (
                                            <motion.p key="availability" {...noticeMotion} className="flex items-start gap-2 overflow-hidden text-xs text-muted-foreground">
                                                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {availability.reason}
                                            </motion.p>
                                        )}
                                    </AnimatePresence>
                                </CardContent>
                            </Card>
                            <section aria-label="Redator" className="space-y-2">
                                <p className="text-sm font-medium">Redator (divide o plano em itens, escreve os cards e explica os desvios)</p>
                                <ProviderModelCard form={form} providers={providers.filter((provider) => provider.id !== "jev")} onProviderChange={changeProvider("writer")} names={names("writer")} hideAgent idPrefix="sentinel-writer" />
                                <SentinelFallbacksField form={form} part="writer" providers={providers} />
                            </section>
                            <section aria-label="Quem dá a nota" className="space-y-2">
                                <p className="text-sm font-medium">Quem dá a nota (JEV com perguntas tipadas, ou um modelo de texto)</p>
                                <ProviderModelCard form={form} providers={providers} onProviderChange={changeProvider("scorer")} names={names("scorer")} hideAgent idPrefix="sentinel-scorer" />
                                <SentinelFallbacksField form={form} part="scorer" providers={providers} />
                            </section>
                            <Card>
                                <CardHeader>
                                    <CardTitle className="text-base">Instruções e tempo</CardTitle>
                                    <CardDescription>As instruções entram no redator e no modelo de texto que dá a nota.</CardDescription>
                                </CardHeader>
                                <CardContent className="space-y-4">
                                    <Field id="sentinel-timeout" label="Tempo máximo de cada chamada (segundos)" error={errors.timeoutSeconds?.message}>
                                        <Controller control={form.control} name="timeoutSeconds" render={({ field }) => <Input id="sentinel-timeout" type="number" min={SENTINEL_TIMEOUT_MIN} max={SENTINEL_TIMEOUT_MAX} value={field.value} onChange={(event) => field.onChange(Number(event.target.value))} />} />
                                    </Field>
                                    <Field id="sentinel-instructions" label="Instruções adicionais" error={errors.instructions?.message}>
                                        <Textarea id="sentinel-instructions" rows={5} placeholder="Ex.: decisões de layout podem seguir sem mim; mudanças em permissões sempre precisam de mim." {...form.register("instructions")} />
                                    </Field>
                                </CardContent>
                            </Card>
                        </>
                    )}
                    {section === "padrao" && (
                        <Controller
                            control={form.control}
                            name="defaults"
                            render={({ field }) => (
                                <SentinelPolicyCard
                                    idPrefix="sentinel-defaults"
                                    value={field.value}
                                    onChange={field.onChange}
                                    errors={{ threshold: errors.defaults?.threshold?.message, topics: errors.defaults?.alwaysOwner?.topics?.message, paths: errors.defaults?.alwaysOwner?.paths?.message }}
                                    description="Vale para todas as centrais que seguem o padrão global; cada central pode personalizar na aba Sentinela da página dela."
                                />
                            )}
                        />
                    )}
                    {section === "calibracao" && <CalibrationSection />}
                </motion.div>
            </AnimatePresence>

            {section !== "calibracao" && (
                <div className="flex flex-wrap justify-end gap-2 border-t pt-6">
                    <Button type="button" variant="outline" className="gap-1.5" disabled={!dirty || save.isPending} onClick={() => form.reset(query.data.settings)}>
                        <Undo2 className="h-4 w-4" aria-hidden /> Desfazer
                    </Button>
                    <Button type="button" data-ctrl-enter-submit className="gap-1.5" disabled={(!dirty && !query.data.isDefault) || save.isPending} onClick={() => void submit()}>
                        {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                        Salvar
                    </Button>
                </div>
            )}
        </>
    )
}

/** Skeleton da seção Geral: abas, ativação, redator e nota (cada um com o bloco de fallbacks) e instruções. */
export function SentinelAgentTabSkeleton() {
    return (
        <div className="space-y-6" data-testid="sentinel-settings-skeleton">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-20 w-full" />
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
