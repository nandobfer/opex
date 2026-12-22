"use client"

import type { UseFormReturn } from "react-hook-form"
import type { AiProviderId, AiProviderStatusDto } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { ProviderModelCard } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/shared/ProviderModelCard"
import { modalityOf, MODEL_MODALITIES } from "@/features/ai/model-modality"
import type { SecretarySettings } from "../schemas"

/** Onde fica cada modelo do Secretário no formulário. */
export type SecretaryModelPrefix = "main" | "media.model" | "analysis.model" | "decision.model"

/** Só quem decide o assunto aceita modelos de decisão; os outros papéis geram texto. */
const acceptsDecision = (prefix: SecretaryModelPrefix) => prefix === "decision.model"
const namesOf = (prefix: SecretaryModelPrefix) => ({ provider: `${prefix}.provider`, model: `${prefix}.model`, agent: `${prefix}.agent`, variant: `${prefix}.variant`, ...(acceptsDecision(prefix) ? { modality: `${prefix}.modality` } : {}) })

/**
 * Provedor e modelo de um dos modelos do Secretário. O `ProviderModelCard` compartilhado só avisa a troca de provedor
 * (`onProviderChange`): aqui a troca grava o provedor, limpa o modelo e a variante e redefine a modalidade, como nas outras telas.
 */
export function SecretaryModelCard({ form, prefix, idPrefix, providers }: { form: UseFormReturn<SecretarySettings>; prefix: SecretaryModelPrefix; idPrefix: string; providers: AiProviderStatusDto[] }) {
    const set = form.setValue as (name: string, value: unknown, options?: { shouldDirty?: boolean; shouldValidate?: boolean }) => void
    const changeProvider = (provider: AiProviderId) => {
        set(`${prefix}.provider`, provider, { shouldDirty: true, shouldValidate: true })
        set(`${prefix}.model`, null, { shouldDirty: true, shouldValidate: true })
        set(`${prefix}.variant`, null, { shouldDirty: true })
        // O JEV só tem decisão; nos outros, a modalidade vem do modelo escolhido.
        if (acceptsDecision(prefix)) set(`${prefix}.modality`, modalityOf(provider, null), { shouldDirty: true })
    }
    return <ProviderModelCard form={form} providers={providers} names={namesOf(prefix)} modalities={acceptsDecision(prefix) ? MODEL_MODALITIES : undefined} hideAgent idPrefix={idPrefix} onProviderChange={changeProvider} />
}
