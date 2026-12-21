"use client"

import { useEffect, useRef, useState } from "react"
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core"
import { SortableContext, arrayMove, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { AiModelModality, AiProviderId, AiProviderStatusDto } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { fallbackIssue } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/model-picker/FallbackModelsField"
import { MAX_MODEL_FALLBACKS, type ModelChoice } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/model-fallbacks"
import { ProviderFallbackDraft } from "./ProviderFallbackDraft"
import { ProviderFallbackRow } from "./ProviderFallbackRow"

export interface ProviderFallbackModelsFieldProps {
    id: string
    /** Status dos provedores (`useAiProviderStatuses`): os não conectados ficam desabilitados nas abas. */
    providers: readonly AiProviderStatusDto[]
    /** Provedores oferecidos ao adicionar um fallback, na ordem exibida. */
    allowed: readonly AiProviderId[]
    /** Itens no formato `provedor/modelo`. */
    value: ModelChoice[]
    onChange: (next: ModelChoice[]) => void
    /** Modelo principal em `provedor/modelo` (o fallback igual a ele é apontado como erro). */
    primary: { model: string | null; variant: string | null; modality?: AiModelModality }
    /**
     * Modalidades oferecidas (OPE-268): com `"decision"`, os modelos de decisão dos provedores que os têm entram na
     * lista com o selo "Decisão" e o item leva `modality: "decision"`. Ausente = só texto, como antes.
     */
    modalities?: readonly AiModelModality[]
}

/**
 * "Modelos de fallback" de vários provedores (OPE-246): até 5 itens `provedor/modelo`, tentados em ordem quando o
 * anterior falha. "Adicionar fallback" abre o fluxo do modelo principal (provedor → modelo → variante); cada linha
 * troca modelo/variante no catálogo do provedor dela ou, por "Trocar", abre o mesmo fluxo para trocar também o
 * provedor na mesma posição (aplicado só com uma escolha válida); ordem por arrastar (dnd-kit). O `FallbackModelsField`
 * da lib continua sendo o campo dos fallbacks só do OpenCode.
 */
export function ProviderFallbackModelsField({ id, providers, allowed, value, onChange, primary, modalities }: ProviderFallbackModelsFieldProps) {
    const reduced = useReducedMotion()
    const [adding, setAdding] = useState(false)
    const [editing, setEditing] = useState<number | null>(null)
    const latest = useRef(value)
    useEffect(() => {
        latest.current = value
    }, [value])
    const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
    const ids = value.map((_, index) => `${id}-item-${index}`)
    const full = value.length >= MAX_MODEL_FALLBACKS
    const onDragEnd = ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) return
        setEditing(null)
        onChange(arrayMove(value, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))))
    }
    const draft = (index: number | null) => (
        <ProviderFallbackDraft
            id={index === null ? `${id}-new` : `${id}-${index}-edit`}
            providers={providers}
            allowed={allowed}
            value={value}
            primary={primary}
            editing={index === null ? null : { index, item: value[index]! }}
            modalities={modalities}
            onCancel={() => (index === null ? setAdding(false) : setEditing(null))}
            onSubmit={(next, base) => {
                // Editor que ainda sai (AnimatePresence) com a lista antiga: aplicar restauraria um item removido.
                if (base !== latest.current) return
                onChange(next)
                setAdding(false)
                setEditing(null)
            }}
        />
    )

    return (
        <div className="space-y-3" role="group" aria-label="Modelos de fallback">
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                <SortableContext items={ids} strategy={verticalListSortingStrategy}>
                    <ul className="space-y-3">
                        <AnimatePresence initial={false}>
                            {value.map((item, index) => (
                                <ProviderFallbackRow
                                    key={ids[index]}
                                    sortableId={ids[index]!}
                                    rowId={`${id}-${index}`}
                                    index={index}
                                    item={item}
                                    providers={providers}
                                    issue={fallbackIssue(value, index, primary)}
                                    modalities={modalities}
                                    onChange={(next) => onChange(value.map((entry, position) => (position === index ? next : entry)))}
                                    onRemove={() => {
                                        setEditing(null)
                                        onChange(value.filter((_, position) => position !== index))
                                    }}
                                    onEdit={() => {
                                        setAdding(false)
                                        setEditing((current) => (current === index ? null : index))
                                    }}
                                    editor={editing === index && value[index] ? draft(index) : undefined}
                                />
                            ))}
                        </AnimatePresence>
                    </ul>
                </SortableContext>
            </DndContext>
            <AnimatePresence initial={false} mode="wait">
                {full ? (
                    <motion.p key="full" initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="text-xs text-muted-foreground">
                        Limite de {MAX_MODEL_FALLBACKS} modelos de fallback.
                    </motion.p>
                ) : adding ? (
                    <motion.div key="draft" initial={reduced ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                        {draft(null)}
                    </motion.div>
                ) : (
                    <motion.div key="add" initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => {
                                setEditing(null)
                                setAdding(true)
                            }}
                        >
                            <Plus className="h-3.5 w-3.5" aria-hidden /> Adicionar fallback
                        </Button>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    )
}
