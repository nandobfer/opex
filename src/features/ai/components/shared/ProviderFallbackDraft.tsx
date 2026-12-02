"use client"

import { useState } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { FORM_GRID_WIDE } from "@/components/ui/form-grid"
import { getAiProvider, type AiProviderId, type AiProviderStatusDto } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { useAiModels } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi"
import { AiProviderTabs } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/AiProviderTabs"
import { ModelPickerField, VariantSelectField } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/ModelFields"
import { fallbackIssue } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/model-picker/FallbackModelsField"
import type { ModelChoice } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/model-fallbacks"
import { joinModelRef } from "../../model-ref"

interface ProviderFallbackDraftProps {
    id: string
    providers: readonly AiProviderStatusDto[]
    allowed: readonly AiProviderId[]
    value: ModelChoice[]
    primary: { model: string | null; variant: string | null }
    onAdd: (item: ModelChoice) => void
    onCancel: () => void
}

/**
 * Bloco "Adicionar fallback" (OPE-246): o mesmo fluxo do modelo principal — provedor → modelo → variante — e só então
 * Adicionar. O rascunho fica neste componente: nada incompleto chega ao formulário.
 */
export function ProviderFallbackDraft({ id, providers, allowed, value, primary, onAdd, onCancel }: ProviderFallbackDraftProps) {
    const reduced = useReducedMotion()
    const [provider, setProvider] = useState<AiProviderId | null>(null)
    const [modelId, setModelId] = useState<string | null>(null)
    const [variant, setVariant] = useState<string | null>(null)
    const models = useAiModels(provider)
    const model = models.data?.find((item) => item.id === modelId)
    const choice: ModelChoice | null = provider && modelId ? { model: joinModelRef(provider, modelId), variant } : null
    const issue = choice ? fallbackIssue([...value, choice], value.length, primary) : null

    return (
        <div className="space-y-4 rounded-md border p-4" data-testid={`${id}-draft`}>
            <Field id={`${id}-provider`} label="Provedor">
                <AiProviderTabs
                    id={`${id}-provider`}
                    providers={providers}
                    allowed={allowed}
                    value={provider}
                    emptyText="Nenhum provedor conectado: configure e teste um provedor em Provedores de IA."
                    onChange={(next) => {
                        if (next === provider) return
                        setProvider(next as AiProviderId)
                        setModelId(null)
                        setVariant(null)
                    }}
                />
            </Field>
            <AnimatePresence initial={false}>
                {provider && (
                    <motion.div key="model" initial={reduced ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                        <div className={FORM_GRID_WIDE}>
                            <ModelPickerField
                                id={`${id}-model`}
                                provider={provider}
                                models={models}
                                modelId={modelId}
                                onPick={(item) => {
                                    setModelId(item.id)
                                    setVariant(null)
                                }}
                            />
                            {model && model.variants.length > 0 && <VariantSelectField id={`${id}-variant`} label={getAiProvider(provider)?.variantLabel ?? "Variante"} variants={model.variants} value={variant} onChange={setVariant} />}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
            {issue && <p className="text-xs text-destructive">{issue}</p>}
            <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
                    Cancelar
                </Button>
                <Button type="button" size="sm" className="gap-1.5" disabled={!choice || Boolean(issue)} onClick={() => choice && onAdd(choice)}>
                    <Check className="h-3.5 w-3.5" aria-hidden /> Adicionar
                </Button>
            </div>
        </div>
    )
}
