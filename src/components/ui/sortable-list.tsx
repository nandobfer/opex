"use client"

import type { ReactNode } from "react"
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core"
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { GripVertical } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * Lista reordenável por arrastar (dnd-kit + `motion`), compartilhada: alça com teclado (espaço para pegar, setas para
 * mover), entrada e saída dos itens com `AnimatePresence` e movimento reduzido respeitado. Quem usa monta o conteúdo de
 * cada linha e recebe a lista na ordem nova (OPE-256; referência: categorias do Engramind e murais do rotineiro).
 */

export interface SortableListItemContext {
    index: number
    /** Alça de arrastar (já com os atributos de acessibilidade e de teclado). */
    handle: ReactNode
    isDragging: boolean
}

export interface SortableListProps<T> {
    items: readonly T[]
    getId: (item: T, index: number) => string
    onReorder: (next: T[]) => void
    renderItem: (item: T, context: SortableListItemContext) => ReactNode
    /** Rótulo acessível da alça ("Arrastar o mural X"). */
    handleLabel: (item: T, index: number) => string
    disabled?: boolean
    className?: string
    itemClassName?: string
}

export function SortableList<T>({ items, getId, onReorder, renderItem, handleLabel, disabled, className, itemClassName }: SortableListProps<T>) {
    const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
    const ids = items.map((item, index) => getId(item, index))
    const onDragEnd = ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) return
        const from = ids.indexOf(String(active.id))
        const to = ids.indexOf(String(over.id))
        if (from < 0 || to < 0) return
        onReorder(arrayMove([...items], from, to))
    }
    return (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={disabled}>
                <ul className={className}>
                    <AnimatePresence initial={false}>
                        {items.map((item, index) => (
                            <SortableRow key={ids[index]} id={ids[index]!} label={handleLabel(item, index)} disabled={disabled} className={itemClassName}>
                                {(handle, isDragging) => renderItem(item, { index, handle, isDragging })}
                            </SortableRow>
                        ))}
                    </AnimatePresence>
                </ul>
            </SortableContext>
        </DndContext>
    )
}

function SortableRow({ id, label, disabled, className, children }: { id: string; label: string; disabled?: boolean; className?: string; children: (handle: ReactNode, isDragging: boolean) => ReactNode }) {
    const reduced = useReducedMotion()
    const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled })
    const handle = (
        <button
            type="button"
            ref={setActivatorNodeRef}
            className={cn("shrink-0 touch-none text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50", disabled ? undefined : "cursor-grab")}
            aria-label={label}
            disabled={disabled}
            {...attributes}
            {...listeners}
        >
            <GripVertical className="h-4 w-4" aria-hidden />
        </button>
    )
    return (
        <motion.li
            ref={setNodeRef}
            style={{ transform: CSS.Transform.toString(transform), transition }}
            initial={reduced ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            className={cn(className, isDragging && "relative z-10 opacity-80")}
        >
            {children(handle, isDragging)}
        </motion.li>
    )
}
