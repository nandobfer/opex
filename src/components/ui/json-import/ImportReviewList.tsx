"use client"

import { useRef, type ReactNode } from "react"
import { VirtualStack } from "@/components/list/VirtualStack"
import { ACTIVE_ITEM_ROW_SKELETON_CLASS } from "@/components/list/ActiveItemRow"
import { Skeleton } from "@/components/ui/skeleton"

/** Lista rolável dentro do diálogo (o mesmo contêiner no skeleton). */
export const IMPORT_REVIEW_LIST_CLASS = "max-h-[50vh] overflow-y-auto pr-1"

/**
 * Etapa 2 do Importar em JSON (OPE-237, extraída na OPE-257): o resumo e as ações de seleção no topo e um card por
 * item numa lista rolável, virtualizada (só os visíveis são montados).
 */
export function ImportReviewList<T>({ header, items, getKey, estimateSize, listLabel, renderItem }: { header: ReactNode; items: readonly T[]; getKey: (item: T) => string; estimateSize: number; listLabel: string; renderItem: (item: T) => ReactNode }) {
    const scrollRef = useRef<HTMLDivElement>(null)
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">{header}</div>
            <div ref={scrollRef} className={IMPORT_REVIEW_LIST_CLASS} role="list" aria-label={listLabel}>
                <VirtualStack
                    count={items.length}
                    scrollRef={scrollRef}
                    estimateSize={estimateSize}
                    getKey={(index) => {
                        const item = items[index]
                        return item === undefined ? String(index) : getKey(item)
                    }}
                    renderItem={(index) => {
                        const item = items[index]
                        if (item === undefined) return null
                        return (
                            <div role="listitem" className="pb-2">
                                {renderItem(item)}
                            </div>
                        )
                    }}
                />
            </div>
        </div>
    )
}

/** Skeleton da revisão enquanto o servidor compara: o resumo e três cards. */
export function ImportReviewSkeleton({ cardClassName = ACTIVE_ITEM_ROW_SKELETON_CLASS }: { cardClassName?: string }) {
    return (
        <div className="space-y-3" aria-busy="true" data-testid="import-review-skeleton">
            <div className="flex gap-2">
                <Skeleton className="h-6 w-20 rounded-full" />
                <Skeleton className="h-6 w-24 rounded-full" />
                <Skeleton className="h-6 w-28 rounded-full" />
            </div>
            <div className={IMPORT_REVIEW_LIST_CLASS}>
                {Array.from({ length: 3 }, (_, index) => (
                    <div key={index} className="pb-2">
                        <Skeleton className={cardClassName} />
                    </div>
                ))}
            </div>
        </div>
    )
}
