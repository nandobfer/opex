"use client"

import { useEffect, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Controller, useForm, type FieldErrors } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { toast } from "sonner"
import { Info, Loader2, Save, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field } from "@/components/ui/field"
import { OptionTabs } from "@/components/ui/option-tabs"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { FormToggleCard } from "@/components/ui/toggle-card"
import { ErrorState } from "@/components/feedback/ErrorState"
import { apiErrorMessage } from "@/lib/api"
import { useAiProviderStatuses } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi"
import { SENTINEL_EXECUTION_LABELS } from "../../constants"
import { DEFAULT_SENTINEL_SETTINGS, sentinelSettingsSchema, type SentinelSettings } from "../../schemas"
import { useSaveSentinelSettings, useSentinelSettings } from "../../hooks/useSentinel"
import { CalibrationSection } from "../calibration/CalibrationSection"
import { SentinelPolicyCard } from "./SentinelPolicyFields"
import { SentinelExecutionSection } from "./SentinelExecutionSection"

export type SentinelSettingsSection = "geral" | "triagem" | "conferencia" | "padrao" | "calibracao"
const SECTIONS: { value: SentinelSettingsSection; label: string }[] = [
    { value: "geral", label: "Geral" },
    { value: "triagem", label: SENTINEL_EXECUTION_LABELS.triage },
    { value: "conferencia", label: SENTINEL_EXECUTION_LABELS.review },
    { value: "padrao", label: "Padrão das centrais" },
    { value: "calibracao", label: "Calibração" },
]
const sectionMotion = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -6 }, transition: { duration: 0.18 } }
const noticeMotion = { initial: { opacity: 0, height: 0 }, animate: { opacity: 1, height: "auto" }, exit: { opacity: 0, height: 0 }, transition: { duration: 0.2 } }

/** Seção com o primeiro erro ao salvar (OPE-248): o erro de uma execução leva à seção dela, sem tocar na outra. */
export function sectionWithErrors(errors: FieldErrors<SentinelSettings>): SentinelSettingsSection {
    if (errors.triage || errors.defaults?.triage) return "triagem"
    if (errors.review || errors.defaults?.review) return "conferencia"
    if (errors.defaults) return "padrao"
    return "geral"
}

/**
 * Aba "Sentinela" de `/integracoes/ia` (OPE-232, D6; OPE-248, D1): Geral (ativação, instruções gerais e
 * disponibilidade), uma seção por execução (triagem do plano e conferência de desvios, cada uma com ativação, limiar,
 * redator, nota, fallbacks, tempo e instruções), o padrão das centrais e a calibração (D4). O formulário fica acima
 * das seções (trocar de seção não descarta o rascunho); a calibração age na hora, fora do formulário.
 */
export function SentinelAgentTab({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
    const query = useSentinelSettings()
    const save = useSaveSentinelSettings()
    const { providers } = useAiProviderStatuses(true)
    const form = useForm<SentinelSettings>({ resolver: zodResolver(sentinelSettingsSchema), mode: "onChange", defaultValues: DEFAULT_SENTINEL_SETTINGS })
    const dirty = form.formState.isDirty
    const errors = form.formState.errors
    const [section, setSection] = useState<SentinelSettingsSection>("geral")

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
    // Revisão da configuração que está no formulário (F17): o formulário é reiniciado a cada `query.data`, então é a dele.
    const loadedRevision = query.data.revision ?? null
    const submit = form.handleSubmit(
        async (values) => {
            const saved = await save.mutateAsync({ settings: values, revision: loadedRevision }).catch(() => null)
            if (saved) form.reset(saved.settings)
        },
        (formErrors) => {
            setSection(sectionWithErrors(formErrors))
            toast.error("Corrija os campos destacados antes de salvar")
        },
    )

    return (
        <>
            <OptionTabs<SentinelSettingsSection> id="sentinel-section" options={SECTIONS} value={section} onChange={setSection} className="w-full" />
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
                                        description="Duas execuções, cada uma configurada na sua seção: a triagem do plano (decisões no plano antes de implementar) e a conferência de desvios (o diff contra o que você decidiu, antes do Agente Adversário). Não procura bugs."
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
                            <Card>
                                <CardHeader>
                                    <CardTitle className="text-base">Instruções gerais</CardTitle>
                                    <CardDescription>Valem nas duas execuções, antes das instruções próprias de cada uma.</CardDescription>
                                </CardHeader>
                                <CardContent>
                                    <Field id="sentinel-instructions" label="Instruções adicionais" error={errors.instructions?.message}>
                                        <Textarea id="sentinel-instructions" rows={5} placeholder="Ex.: decisões de layout podem seguir sem mim; mudanças em permissões sempre precisam de mim." {...form.register("instructions")} />
                                    </Field>
                                </CardContent>
                            </Card>
                        </>
                    )}
                    {section === "triagem" && <SentinelExecutionSection form={form} execution="triage" providers={providers} availability={query.data.executions?.triage} dirty={dirty} />}
                    {section === "conferencia" && <SentinelExecutionSection form={form} execution="review" providers={providers} availability={query.data.executions?.review} dirty={dirty} />}
                    {section === "padrao" && (
                        <Controller
                            control={form.control}
                            name="defaults"
                            render={({ field }) => (
                                <SentinelPolicyCard
                                    idPrefix="sentinel-defaults"
                                    value={field.value}
                                    onChange={field.onChange}
                                    errors={{ topics: errors.defaults?.alwaysOwner?.topics?.message, paths: errors.defaults?.alwaysOwner?.paths?.message }}
                                    description="Vale para todas as centrais que seguem o padrão global; cada central pode personalizar na aba Sentinela da página dela. A ativação e o limiar de cada execução ficam nas seções Triagem do plano e Conferência de desvios."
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

/** Skeleton da seção Geral: abas, ativação e instruções gerais. */
export function SentinelAgentTabSkeleton() {
    return (
        <div className="space-y-6" data-testid="sentinel-settings-skeleton">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-48 w-full" />
        </div>
    )
}
