"use client"

import { useEffect, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { toast } from "sonner"
import { ErrorState } from "@/components/feedback/ErrorState"
import { ToggleCard } from "@/components/ui/toggle-card"
import { apiErrorMessage } from "@/lib/api"
import { ENGINE_LABELS } from "../../constants"
import { useEpicSettings, useSaveEpicSettings } from "../../hooks/usePrognostic"
import { activeChoice } from "../../logic/config"
import { prognosticSettingsSchema, type PrognosticSettings } from "../../schemas"
import type { EpicSettingsDto } from "../../types"
import { SettingsSkeleton } from "./PrognosticAgentTab"
import { SaveBar } from "./SaveBar"
import { SettingsFields } from "./SettingsFields"

/** Ajuste de um épico: usar o padrão do agente ou uma configuração própria. */
export function EpicSettingsForm({ epicId }: { epicId: string }) {
    const query = useEpicSettings(epicId)
    if (query.isLoading) return <SettingsSkeleton />
    if (!query.data) return <ErrorState title="Não foi possível carregar o ajuste do épico" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
    return <EpicSettingsContent key={epicId} data={query.data} />
}

const describe = (settings: PrognosticSettings) => `${ENGINE_LABELS[settings.engine]} · ${activeChoice(settings).model || "modelo não escolhido"}`

function EpicSettingsContent({ data: { epicId, override, inherited } }: { data: EpicSettingsDto }) {
    const save = useSaveEpicSettings(epicId)
    const [inherits, setInherits] = useState(override === null)
    const form = useForm<PrognosticSettings>({ resolver: zodResolver(prognosticSettingsSchema), mode: "onChange", defaultValues: override ?? inherited })
    const dirty = form.formState.isDirty
    const switched = inherits !== (override === null)

    // Uma mudança feita em outra tela só substitui os campos que não foram editados aqui.
    useEffect(() => form.reset(override ?? inherited, { keepDirtyValues: true }), [form, inherited, override])

    const store = async (settings: PrognosticSettings | null) => {
        const saved = await save.mutateAsync(settings).catch(() => null)
        if (!saved) return
        form.reset(saved.override ?? saved.inherited)
        setInherits(saved.override === null)
    }
    const submit = () => (inherits ? void store(null) : void form.handleSubmit(store, () => toast.error("Corrija os campos destacados antes de salvar"))())
    const undo = () => {
        form.reset(override ?? inherited)
        setInherits(override === null)
    }
    return (
        <div className="space-y-6">
            <ToggleCard id="prognostic-epic-inherits" checked={inherits} onCheckedChange={setInherits} label="Usar o padrão do agente" description={`Padrão atual: ${describe(inherited)}`} onLabel="Sim" offLabel="Não" />
            <AnimatePresence initial={false}>
                {!inherits && (
                    <motion.div key="fields" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                        <SettingsFields form={form} idPrefix="prognostic-epic" />
                    </motion.div>
                )}
            </AnimatePresence>
            <SaveBar canUndo={switched || dirty} canSave={switched || (!inherits && dirty)} pending={save.isPending} onUndo={undo} onSave={submit} />
        </div>
    )
}
