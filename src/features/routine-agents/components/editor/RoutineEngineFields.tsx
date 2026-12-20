"use client"

import { Controller, useWatch, type UseFormReturn } from "react-hook-form"
import { Field } from "@/components/ui/field"
import { OptionTabs } from "@/components/ui/option-tabs"
import { ProviderModelCard } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/shared/ProviderModelCard"
import { useAiProviderStatuses } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi"
import { statusesFor } from "@/features/ai/provider-choices"
import type { OpexProviderId } from "@/features/opex-agent/constants"
import { DEFAULT_OPEX_TOOL_LOADING } from "@/features/opex-agent/dynamic-tools"
import { ToolLoadingField } from "@/features/opex-agent/components/settings/ToolLoadingField"
import { ROUTINE_ENGINES, ROUTINE_ENGINE_LABELS, type RoutineAgentInput, type RoutineEngine } from "../../schemas"

const ENGINE_OPTIONS = ROUTINE_ENGINES.map((value) => ({ value, label: ROUTINE_ENGINE_LABELS[value] }))
const OPEX_NAMES = { provider: "opex.provider", model: "opex.model", agent: "opex.agent", variant: "opex.variant" }
const OPENCODE_NAMES = { provider: "opencode.provider", model: "opencode.model", agent: "opencode.agent", variant: "opencode.variant" }

/**
 * Motor e modelo: **Opex** (provedores de texto do app, como nos outros agentes) ou **OpenCode no host**
 * (modelos e agentes do serviço OpenCode). A troca vale só para as próximas execuções.
 */
export function RoutineEngineFields({ form, editing }: { form: UseFormReturn<RoutineAgentInput>; editing: boolean }) {
    const engine = useWatch({ control: form.control, name: "engine" })
    const { providers: all } = useAiProviderStatuses()
    const providers = statusesFor("text", all)
    // D9: o motor Opex usa só os provedores do Agente Opex (com os customizados); o OpenCode é o próprio motor "OpenCode no host".
    const opexProviders = statusesFor("apiText", all)
    return (
        <div className="space-y-4">
            <Field id="routine-engine" label="Motor">
                <Controller
                    control={form.control}
                    name="engine"
                    render={({ field }) => <OptionTabs<RoutineEngine> id="routine-engine" aria-label="Motor" className="w-full" options={ENGINE_OPTIONS} value={field.value} onChange={field.onChange} />}
                />
            </Field>
            {editing && <p className="text-xs text-muted-foreground">Trocar o motor ou o modelo vale só para as próximas execuções; as em andamento seguem com a configuração do disparo.</p>}
            {engine === "opex" ? (
                <div className="space-y-2">
                <ProviderModelCard
                    form={form}
                    providers={opexProviders}
                    names={OPEX_NAMES}
                    hideAgent
                    idPrefix="routine-opex"
                    onProviderChange={(provider) => {
                        form.setValue("opex.provider", provider as OpexProviderId, { shouldDirty: true, shouldValidate: true })
                        form.setValue("opex.model", "", { shouldDirty: true })
                        form.setValue("opex.variant", null, { shouldDirty: true })
                    }}
                />
                <p className="text-xs text-muted-foreground">O OpenCode não aparece: ele não aceita as ferramentas do app. Para usar o OpenCode, escolha o motor OpenCode no host.</p>
                <Controller
                    control={form.control}
                    name="opex.toolLoading"
                    render={({ field }) => <ToolLoadingField id="routine-opex-tool-loading" value={field.value ?? DEFAULT_OPEX_TOOL_LOADING} onChange={field.onChange} />}
                />
                </div>
            ) : (
                <ProviderModelCard form={form} providers={providers} names={OPENCODE_NAMES} fixedProvider="opencode" idPrefix="routine-opencode" fallbacksName="opencode.fallbacks" />
            )}
        </div>
    )
}
