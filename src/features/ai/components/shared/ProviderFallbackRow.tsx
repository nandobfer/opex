"use client"

import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import type { ReactNode } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { GripVertical, Pencil, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { getAiProvider, type AiModelModality, type AiProviderId, type AiProviderStatusDto } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { useAiModelsByModality } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi"
import { REMOVED_AI_PROVIDER_LABEL } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/AiProviderTabs"
import { modelModalityOf, ModelPickerField, VariantSelectField } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/ModelFields"
import type { ModelChoice } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/model-fallbacks"
import { joinModelRef, splitModelRef } from "../../model-ref"

interface ProviderFallbackRowProps {
    sortableId: string
    rowId: string
    index: number
    item: ModelChoice
    providers: readonly AiProviderStatusDto[]
    issue: string | null
    onChange: (next: ModelChoice) => void
    onRemove: () => void
    /** Abre o bloco provedor → modelo → variante para trocar este item na mesma posição. */
    onEdit: () => void
    /** Bloco de troca aberto para esta linha (renderizado abaixo dela). */
    editor?: ReactNode
    /** Modalidades oferecidas (OPE-268): com `"decision"`, a lista junta os modelos de decisão e a escolha leva a marca. */
    modalities?: readonly AiModelModality[]
}

/** Nome do provedor de um fallback: o do status, o do catálogo ou "Provedor removido" (customizado excluído). */
export function fallbackProviderLabel(provider: string | null, providers: readonly AiProviderStatusDto[]): string {
    if (!provider) return REMOVED_AI_PROVIDER_LABEL
    return providers.find((item) => item.id === provider)?.name ?? getAiProvider(provider as AiProviderId)?.name ?? REMOVED_AI_PROVIDER_LABEL
}

/** Um fallback da lista: arrastar, posição, provedor (fixo), modelo do catálogo dele, variante e remover. */
export function ProviderFallbackRow({ sortableId, rowId, index, item, providers, issue, onChange, onRemove, onEdit, editor, modalities }: ProviderFallbackRowProps) {
    const reduced = useReducedMotion()
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: sortableId })
    const ref = splitModelRef(item.model)
    const provider = (ref?.provider ?? null) as AiProviderId | null
    const models = useAiModelsByModality(provider, modalities)
    const modality: AiModelModality | null = modalities ? (item.modality === "decision" ? "decision" : "text") : null
    // Modalidade salva conhecida: só a entrada da mesma modalidade (o mesmo id na outra não empresta variantes).
    const model = ref ? models.data?.find((entry) => entry.id === ref.model && (!modality || modelModalityOf(entry) === modality)) : undefined
    const hasVariants = Boolean(model && model.variants.length > 0)

    return (
        <motion.li
            ref={setNodeRef}
            style={{ transform: CSS.Transform.toString(transform), transition }}
            initial={reduced ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            className={isDragging ? "relative z-10 opacity-80" : undefined}
            data-testid={`${rowId}-row`}
        >
            <div className="flex items-start gap-2">
                <button type="button" className="mt-8 cursor-grab text-muted-foreground hover:text-foreground" aria-label={`Arrastar o fallback ${index + 1}`} {...attributes} {...listeners}>
                    <GripVertical className="h-4 w-4" aria-hidden />
                </button>
                <span className="mt-8 w-4 shrink-0 text-xs text-muted-foreground">{index + 1}.</span>
                <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs font-medium text-muted-foreground" data-testid={`${rowId}-provider`}>
                        {fallbackProviderLabel(provider, providers)}
                    </p>
                    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                        <div className={hasVariants ? "min-w-0" : "min-w-0 sm:col-span-2"}>
                            <ModelPickerField id={`${rowId}-model`} provider={provider} models={models} modelId={ref?.model ?? item.model} modality={modality} disabled={!provider} onPick={(picked) => provider && onChange({ model: joinModelRef(provider, picked.id), variant: null, ...(modalities && modelModalityOf(picked) === "decision" ? { modality: "decision" as const } : {}) })} />
                        </div>
                        {model && hasVariants && provider && (
                            <VariantSelectField id={`${rowId}-variant`} label={getAiProvider(provider)?.variantLabel ?? "Variante"} variants={model.variants} value={item.variant} onChange={(variant) => onChange({ ...item, variant })} />
                        )}
                    </div>
                    {issue && <p className="text-xs text-destructive">{issue}</p>}
                </div>
                <Button type="button" variant="ghost" size="icon" className="mt-6 h-9 w-9 shrink-0" aria-label={`Trocar o fallback ${index + 1}`} title="Trocar provedor e modelo" aria-expanded={Boolean(editor)} onClick={onEdit}>
                    <Pencil className="h-4 w-4" aria-hidden />
                </Button>
                <Button type="button" variant="ghost" size="icon" className="mt-6 h-9 w-9 shrink-0" aria-label={`Remover o fallback ${index + 1}`} onClick={onRemove}>
                    <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
            </div>
            <AnimatePresence initial={false}>
                {editor && (
                    <motion.div key="editor" initial={reduced ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden pt-2 pl-10">
                        {editor}
                    </motion.div>
                )}
            </AnimatePresence>
        </motion.li>
    )
}
