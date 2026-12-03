"use client"

import { useWatch, type UseFormReturn } from "react-hook-form"
import type { AiProviderId, AiProviderStatusDto } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ProviderFallbackModelsField } from "@/features/ai/components/shared/ProviderFallbackModelsField"
import { fallbackProviderAllowed, type SentinelModelPart, type SentinelSettings } from "../../schemas"

const COPY: Record<SentinelModelPart, string> = {
    writer: "Se o redator falhar no provedor (indisponível, limite de uso, tempo esgotado), o próximo da lista assume. Só modelos de texto.",
    scorer: "Se quem dá a nota falhar no provedor, o próximo da lista assume — pode ser o JEV ou um modelo de texto, que dá a nota no mesmo formato.",
}

/** Provedores oferecidos ao adicionar um fallback da parte (redator: texto; nota: JEV e texto; nunca o OpenCode). */
export function sentinelFallbackProviders(part: SentinelModelPart, providers: readonly AiProviderStatusDto[]): AiProviderId[] {
    return providers.map((provider) => provider.id).filter((id) => fallbackProviderAllowed(part, id))
}

/**
 * "Modelos de fallback" do redator e da nota (D12, dono em 01/12/2026), com modelos de qualquer provedor aceito na
 * parte (`provedor/modelo`). "Adicionar fallback" abre provedor → modelo → variante (OPE-246). Só no padrão global.
 */
export function SentinelFallbacksField({ form, part, providers }: { form: UseFormReturn<SentinelSettings>; part: SentinelModelPart; providers: readonly AiProviderStatusDto[] }) {
    const provider = useWatch({ control: form.control, name: `${part}.provider` })
    const model = useWatch({ control: form.control, name: `${part}.model` })
    const variant = useWatch({ control: form.control, name: `${part}.variant` })
    const value = useWatch({ control: form.control, name: `${part}.fallbacks` })
    const error = form.formState.errors[part]?.fallbacks
    const messages = Array.isArray(error) ? error.flatMap((item) => (item?.model?.message ? [item.model.message] : [])) : []
    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-base">Modelos de fallback</CardTitle>
                <CardDescription>{COPY[part]}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
                <ProviderFallbackModelsField
                    id={`sentinel-${part}-fallbacks`}
                    providers={providers}
                    allowed={sentinelFallbackProviders(part, providers)}
                    value={value ?? []}
                    onChange={(next) => form.setValue(`${part}.fallbacks`, next, { shouldDirty: true, shouldValidate: true })}
                    primary={{ model: provider && model ? `${provider}/${model}` : null, variant: variant ?? null }}
                />
                {messages.map((message, index) => (
                    <p key={`${message}-${index}`} className="text-xs text-destructive">
                        {message}
                    </p>
                ))}
            </CardContent>
        </Card>
    )
}
