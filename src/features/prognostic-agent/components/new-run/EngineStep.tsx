"use client"

import { AnimatePresence, motion } from "framer-motion"
import { useWatch } from "react-hook-form"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleCard } from "@/components/ui/toggle-card"
import { apiErrorMessage } from "@/lib/api"
import { CONFIG_SOURCE_LABELS } from "../../constants"
import type { NewRunState } from "../../hooks/useNewRun"
import { activeChoice } from "../../logic/config"
import type { PrognosticSettings } from "../../schemas"
import { EngineSummary } from "../EngineSummary"
import { SettingsFields } from "../settings/SettingsFields"

/** Etapa 4: a configuração usada, o consumo e os limites, antes de qualquer gasto. */
export function EngineStep({ state: { preview, custom, changeCustom, form, check } }: { state: NewRunState }) {
    const values = useWatch({ control: form.control }) as PrognosticSettings
    if (!preview) return null
    const settings = custom ? values : preview.settings.settings
    const status = check.data
    return (
        <div className="space-y-4">
            <ToggleCard id="new-run-custom" checked={custom} onCheckedChange={changeCustom} label="Configurar só esta análise" description={`Desligado, vale: ${CONFIG_SOURCE_LABELS[preview.settings.source]}`} onLabel="Sim" offLabel="Não" />
            <AnimatePresence initial={false}>
                {custom && (
                    <motion.div key="fields" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                        <SettingsFields form={form} idPrefix="new-run" />
                    </motion.div>
                )}
            </AnimatePresence>
            {status ? (
                <div className="space-y-3 rounded-lg border p-4">
                    <EngineSummary
                        engine={settings.engine}
                        source={custom ? "run" : preview.settings.source}
                        providerLabel={status.providerLabel}
                        modelLabel={status.modelLabel}
                        variant={activeChoice(settings).variant}
                        consumption={status.consumption}
                        limits={status.limits}
                        readCode={settings.readCode}
                    />
                    {!status.ok && (
                        <p role="alert" className="text-sm text-destructive">
                            {status.reason}
                        </p>
                    )}
                </div>
            ) : check.isError ? (
                <ErrorState title="Não foi possível conferir o motor" description={apiErrorMessage(check.error, "Tente novamente.")} onRetry={() => void check.refetch()} />
            ) : (
                <Skeleton className="h-64 w-full" aria-label="Conferindo o motor" />
            )}
        </div>
    )
}
