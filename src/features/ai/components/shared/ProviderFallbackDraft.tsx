"use client"

import { useEffect, useRef, useState } from "react"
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
import { sameModelChoice, type ModelChoice } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/model-fallbacks"
import { applyFallbackChoice, connectedProvidersFirst } from "../../fallback-draft"
import { joinModelRef, splitModelRef } from "../../model-ref"

interface ProviderFallbackDraftProps {
    id: string
    providers: readonly AiProviderStatusDto[]
    allowed: readonly AiProviderId[]
    value: ModelChoice[]
    primary: { model: string | null; variant: string | null }
    /** Item em edição (trocar provedor/modelo/variante na mesma posição); sem ele, adiciona no fim. */
    editing?: { index: number; item: ModelChoice } | null
    onSubmit: (next: ModelChoice[]) => void
    onCancel: () => void
}

/**
 * Problema da escolha na posição dela: igual ao principal ou repetida. O `fallbackIssue` da lib só aponta a
 * repetição na segunda ocorrência; ao trocar um item que fica ANTES do repetido, a escolha também é recusada.
 */
function draftIssue(list: ModelChoice[], position: number, primary: { model: string | null; variant: string | null }): string | null {
    const own = fallbackIssue(list, position, primary)
    if (own) return own
    const choice = list[position]
    return choice && list.some((item, index) => index !== position && sameModelChoice(item, choice)) ? "Modelo repetido" : null
}

/** Primeira aba de provedor a focar ao abrir: a marcada ou, sem ela, a primeira habilitada. */
function focusProviderTab(root: HTMLElement | null): void {
    const target = root?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]:not([disabled])') ?? root?.querySelector<HTMLElement>('[role="radio"]:not([disabled])')
    target?.focus()
}

/**
 * Bloco do fallback (OPE-246): o mesmo fluxo do modelo principal — provedor → modelo → variante — e só então
 * Adicionar (no fim) ou Aplicar (na mesma posição, ao trocar um item). O rascunho fica neste componente: nada
 * incompleto chega ao formulário.
 */
export function ProviderFallbackDraft({ id, providers, allowed, value, primary, editing = null, onSubmit, onCancel }: ProviderFallbackDraftProps) {
    const reduced = useReducedMotion()
    const initial = editing ? splitModelRef(editing.item.model) : null
    const [provider, setProvider] = useState<AiProviderId | null>((initial?.provider ?? null) as AiProviderId | null)
    const [modelId, setModelId] = useState<string | null>(initial?.model ?? null)
    const [variant, setVariant] = useState<string | null>(editing?.item.variant ?? null)
    const rootRef = useRef<HTMLDivElement>(null)
    const models = useAiModels(provider)
    const model = models.data?.find((item) => item.id === modelId)
    const choice: ModelChoice | null = provider && modelId ? { model: joinModelRef(provider, modelId), variant } : null
    const applied = choice ? applyFallbackChoice(value, choice, editing?.index ?? null) : null
    const issue = applied ? draftIssue(applied.list, applied.position, primary) : null
    const ordered = connectedProvidersFirst(allowed, providers)

    useEffect(() => focusProviderTab(rootRef.current), [])

    return (
        <div ref={rootRef} className="space-y-4 rounded-md border p-4" data-testid={`${id}-draft`}>
            <Field id={`${id}-provider`} label="Provedor">
                <AiProviderTabs
                    id={`${id}-provider`}
                    providers={providers}
                    allowed={ordered}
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
                <Button type="button" size="sm" className="gap-1.5" disabled={!applied || Boolean(issue)} onClick={() => applied && onSubmit(applied.list)}>
                    <Check className="h-3.5 w-3.5" aria-hidden /> {editing ? "Aplicar" : "Adicionar"}
                </Button>
            </div>
        </div>
    )
}
