"use client"

import { useWatch, type UseFormReturn } from "react-hook-form"
import { FallbackModelsField } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/model-picker/FallbackModelsField"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { SentinelModelPart, SentinelSettings } from "../../schemas"
import { useSentinelModelCatalog } from "../../hooks/useSentinelModelCatalog"

const COPY: Record<SentinelModelPart, string> = {
    writer: "Se o redator falhar no provedor (indisponível, limite de uso, tempo esgotado), o próximo da lista assume. Só modelos de texto.",
    scorer: "Se quem dá a nota falhar no provedor, o próximo da lista assume — pode ser o JEV ou um modelo de texto, que dá a nota no mesmo formato.",
}

/**
 * "Modelos de fallback" do redator e da nota (D12, dono em 01/12/2026): o mesmo `FallbackModelsField` dos outros
 * agentes, com modelos de qualquer provedor conectado (`provedor/modelo`). Só no padrão global.
 */
export function SentinelFallbacksField({ form, part }: { form: UseFormReturn<SentinelSettings>; part: SentinelModelPart }) {
    const models = useSentinelModelCatalog(part)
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
                <FallbackModelsField
                    id={`sentinel-${part}-fallbacks`}
                    value={value ?? []}
                    onChange={(next) => form.setValue(`${part}.fallbacks`, next, { shouldDirty: true, shouldValidate: true })}
                    models={models}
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
