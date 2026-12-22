"use client"

import type { UseFormReturn } from "react-hook-form"
import type { AiProviderId, AiProviderStatusDto } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { ProviderModelCard } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/shared/ProviderModelCard"
import { modalityOf, MODEL_MODALITIES } from "@/features/ai/model-modality"
import type { MentorSettings } from "../../mentor/schemas"

type Part = "digest" | "decider" | "router" | "writer"

/** Partes que aceitam modelos de decisão (perguntas tipadas); digestor e redator geram texto. */
const acceptsDecision = (part: Part): part is "decider" | "router" => part === "decider" || part === "router"

/**
 * Provedor, modelo e variante de uma parte do Mentor (digestor, decisor, Triador ou redator), no seletor compartilhado.
 * Só os provedores conectados podem ser escolhidos; trocar de provedor limpa o modelo e redefine a modalidade.
 */
export function MentorModelFields({ form, part, providerIds, providers }: { form: UseFormReturn<MentorSettings>; part: Part; providerIds: readonly AiProviderId[]; providers: AiProviderStatusDto[] }) {
    const options = { shouldDirty: true, shouldValidate: true }
    const names = { provider: `${part}.provider`, model: `${part}.model`, agent: `${part}.agent`, variant: `${part}.variant`, ...(acceptsDecision(part) ? { modality: `${part}.modality` } : {}) }
    const changeProvider = (next: AiProviderId) => {
        if (next === form.getValues(`${part}.provider`)) return
        form.setValue(`${part}.provider`, next as never, options)
        form.setValue(`${part}.model`, null, options)
        form.setValue(`${part}.variant`, null, options)
        // O JEV só tem decisão; nos outros, a modalidade vem do modelo escolhido.
        if (acceptsDecision(part)) form.setValue(`${part}.modality`, modalityOf(next, null), options)
    }
    return (
        <ProviderModelCard
            form={form}
            providers={providerIds.flatMap((id) => providers.find((provider) => provider.id === id) ?? [])}
            onProviderChange={changeProvider}
            names={names}
            modalities={acceptsDecision(part) ? MODEL_MODALITIES : undefined}
            hideAgent
            idPrefix={`mentor-${part}`}
        />
    )
}
