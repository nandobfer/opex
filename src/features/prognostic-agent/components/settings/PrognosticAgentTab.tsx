"use client"

import { useEffect } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { toast } from "sonner"
import { AvailabilityNotice } from "@/components/feedback/AvailabilityNotice"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { usePrognosticRealtime, usePrognosticSettings, useSaveSettings } from "../../hooks/usePrognostic"
import { DEFAULT_PROGNOSTIC_SETTINGS, prognosticSettingsSchema, type PrognosticSettings } from "../../schemas"
import { SaveBar } from "./SaveBar"
import { SettingsFields } from "./SettingsFields"

export const SettingsSkeleton = () => (
    <div className="space-y-6" aria-label="Carregando a configuração">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-36 w-full" />
    </div>
)

/** Aba "Agente Prognóstico" de Integrações › Agentes: o padrão usado quando o épico não tem ajuste. */
export function PrognosticAgentTab({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
    usePrognosticRealtime()
    const query = usePrognosticSettings()
    const save = useSaveSettings()
    const form = useForm<PrognosticSettings>({ resolver: zodResolver(prognosticSettingsSchema), mode: "onChange", defaultValues: DEFAULT_PROGNOSTIC_SETTINGS })
    const dirty = form.formState.isDirty

    useEffect(() => {
        if (query.data) form.reset(query.data.settings, { keepDirtyValues: true })
    }, [query.data, form])
    useEffect(() => {
        onDirtyChange(dirty)
        return () => onDirtyChange(false)
    }, [dirty, onDirtyChange])

    if (query.isLoading) return <SettingsSkeleton />
    if (!query.data) return <ErrorState title="Não foi possível carregar a configuração" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />

    const { settings, isDefault, check } = query.data
    const submit = form.handleSubmit(
        async (values) => {
            const saved = await save.mutateAsync(values).catch(() => null)
            if (saved) form.reset(saved.settings)
        },
        () => toast.error("Corrija os campos destacados antes de salvar"),
    )
    return (
        <div className="space-y-6">
            <AvailabilityNotice reason={dirty ? null : check.reason} />
            <SettingsFields form={form} idPrefix="prognostic" />
            <SaveBar canUndo={dirty} canSave={dirty || isDefault} pending={save.isPending} onUndo={() => form.reset(settings)} onSave={() => void submit()} />
        </div>
    )
}
