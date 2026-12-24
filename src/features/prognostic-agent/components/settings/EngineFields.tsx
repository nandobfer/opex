"use client"

import { Controller, useWatch, type UseFormReturn } from "react-hook-form"
import { ProviderModelCard } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/shared/ProviderModelCard"
import { useAiProviderStatuses } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi"
import { Field } from "@/components/ui/field"
import { OptionTabs } from "@/components/ui/option-tabs"
import { statusesFor } from "@/features/ai/provider-choices"
import type { OpexProviderId } from "@/features/opex-agent/constants"
import type { PrognosticEngine } from "../../constants"
import { ENGINE_OPTIONS } from "../../filters"
import type { PrognosticSettings } from "../../schemas"

const OPEX_NAMES = { provider: "opex.provider", model: "opex.model", agent: "opex.agent", variant: "opex.variant" }
const OPENCODE_NAMES = { provider: "opencode.provider", model: "opencode.model", agent: "opencode.agent", variant: "opencode.variant" }

/** Motor, provedor, modelo e raciocínio. A escolha do motor que não está em uso continua guardada. */
export function EngineFields({ form, idPrefix }: { form: UseFormReturn<PrognosticSettings>; idPrefix: string }) {
    const engine = useWatch({ control: form.control, name: "engine" })
    const { providers } = useAiProviderStatuses()
    return (
        <div className="space-y-4">
            <Field id={`${idPrefix}-engine`} label="Motor">
                <Controller
                    control={form.control}
                    name="engine"
                    render={({ field }) => <OptionTabs<PrognosticEngine> id={`${idPrefix}-engine`} aria-label="Motor" className="w-full" options={ENGINE_OPTIONS} value={field.value} onChange={field.onChange} />}
                />
            </Field>
            {engine === "opex" ? (
                <ProviderModelCard
                    key="opex"
                    form={form}
                    providers={statusesFor("apiText", providers)}
                    names={OPEX_NAMES}
                    hideAgent
                    idPrefix={`${idPrefix}-opex`}
                    onProviderChange={(provider) => {
                        form.setValue("opex", { provider: provider as OpexProviderId, model: "", variant: null }, { shouldDirty: true, shouldValidate: true })
                    }}
                />
            ) : (
                <ProviderModelCard key="opencode" form={form} providers={statusesFor("text", providers)} names={OPENCODE_NAMES} fixedProvider="opencode" hideAgent idPrefix={`${idPrefix}-opencode`} />
            )}
        </div>
    )
}
