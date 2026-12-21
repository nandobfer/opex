"use client"

import { useEffect, useRef, useState } from "react"
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion"
import { Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { FORM_GRID_WIDE } from "@/components/ui/form-grid"
import { getAiProvider, type AiModelModality, type AiProviderId, type AiProviderStatusDto } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { useAiModelsByModality } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi"
import { AiProviderTabs } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/AiProviderTabs"
import { modelModalityOf, ModelPickerField, VariantSelectField } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/ModelFields"
import { fallbackIssue } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/model-picker/FallbackModelsField"
import { sameModelChoice, type ModelChoice } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/model-fallbacks"
import { applyFallbackChoice, connectedProvidersFirst, isSelectableProvider } from "../../fallback-draft"
import { fallbackProviderLabel } from "./ProviderFallbackRow"
import { joinModelRef, splitModelRef } from "../../model-ref"

interface ProviderFallbackDraftProps {
    id: string
    providers: readonly AiProviderStatusDto[]
    allowed: readonly AiProviderId[]
    value: ModelChoice[]
    primary: { model: string | null; variant: string | null }
    /** Item em edição (trocar provedor/modelo/variante na mesma posição); sem ele, adiciona no fim. */
    editing?: { index: number; item: ModelChoice } | null
    /** Modalidades oferecidas (OPE-268); com `"decision"`, os modelos de decisão entram com o selo e a escolha leva a marca. */
    modalities?: readonly AiModelModality[]
    /** Lista com a escolha aplicada e a lista de origem (o campo recusa se ela já mudou). */
    onSubmit: (next: ModelChoice[], base: ModelChoice[]) => void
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
export function ProviderFallbackDraft({ id, providers, allowed, value, primary, editing = null, modalities, onSubmit, onCancel }: ProviderFallbackDraftProps) {
    const reduced = useReducedMotion()
    // Saindo (AnimatePresence ainda o mantém montado): nada mais pode ser confirmado.
    const present = useIsPresent()
    const initial = editing ? splitModelRef(editing.item.model) : null
    // Provedor salvo que não pode ser escolhido (desconectado, excluído ou fora da parte): a referência fica no texto
    // "Atual", e as abas começam sem marcação para que a primeira habilitada entre na ordem de tabulação.
    const initialUsable = Boolean(initial && isSelectableProvider(initial.provider, allowed, providers))
    const [provider, setProvider] = useState<AiProviderId | null>(initialUsable ? (initial!.provider as AiProviderId) : null)
    const [modelId, setModelId] = useState<string | null>(initialUsable ? initial!.model : null)
    const [variant, setVariant] = useState<string | null>(initialUsable ? (editing?.item.variant ?? null) : null)
    const [modality, setModality] = useState<AiModelModality>(initialUsable && editing?.item.modality === "decision" ? "decision" : "text")
    const rootRef = useRef<HTMLDivElement>(null)
    const models = useAiModelsByModality(provider, modalities)
    const model = models.data?.find((item) => item.id === modelId && (!modalities || modelModalityOf(item) === modality))
    const choice: ModelChoice | null = provider && modelId ? { model: joinModelRef(provider, modelId), variant, ...(modalities && modality === "decision" ? { modality } : {}) } : null
    const applied = choice ? applyFallbackChoice(value, choice, editing?.index ?? null) : null
    const issue = applied ? draftIssue(applied.list, applied.position, primary) : null
    const ordered = connectedProvidersFirst(allowed, providers)

    useEffect(() => focusProviderTab(rootRef.current), [])

    return (
        <div ref={rootRef} className="space-y-4 rounded-md border p-4" data-testid={`${id}-draft`}>
            {editing && initial && !initialUsable && (
                <p className="text-xs text-muted-foreground" data-testid={`${id}-current`}>
                    Atual: {fallbackProviderLabel(initial.provider, providers)} · {initial.model}
                    {editing.item.variant ? ` (${editing.item.variant})` : ""} — provedor indisponível: escolha outro.
                </p>
            )}
            <Field id={`${id}-provider`} label="Provedor">
                <AiProviderTabs
                    id={`${id}-provider`}
                    providers={providers}
                    allowed={ordered}
                    value={provider}
                    disabled={!present}
                    emptyText="Nenhum provedor conectado: configure e teste um provedor em Provedores de IA."
                    onChange={(next) => {
                        if (next === provider) return
                        setProvider(next as AiProviderId)
                        setModelId(null)
                        setVariant(null)
                        setModality("text")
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
                                modality={modalities ? modality : null}
                                disabled={!present}
                                onPick={(item) => {
                                    setModelId(item.id)
                                    setModality(modelModalityOf(item))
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
                <Button type="button" variant="ghost" size="sm" disabled={!present} onClick={onCancel}>
                    Cancelar
                </Button>
                <Button type="button" size="sm" className="gap-1.5" disabled={!present || !applied || Boolean(issue)} onClick={() => present && applied && onSubmit(applied.list, value)}>
                    <Check className="h-3.5 w-3.5" aria-hidden /> {editing ? "Aplicar" : "Adicionar"}
                </Button>
            </div>
        </div>
    )
}
