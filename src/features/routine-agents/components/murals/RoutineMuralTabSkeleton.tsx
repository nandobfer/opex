"use client"

import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { useFillViewportHeight } from "@/hooks/useFillViewportHeight"
import { MURAL_BODY, MURAL_CARD, MURAL_HEADER, MURAL_MIN_HEIGHT_PX } from "./mural-layout"

/** Carregamento da aba do mural: o mesmo card (cabeçalho + corpo na altura útil da tela). */
export function RoutineMuralTabSkeleton() {
    const { ref, height } = useFillViewportHeight<HTMLDivElement>(MURAL_MIN_HEIGHT_PX)
    return (
        <Card className={MURAL_CARD} aria-busy aria-label="Carregando o mural" data-testid="mural-skeleton">
            <div className={MURAL_HEADER}>
                <div className="space-y-1.5">
                    <Skeleton className="h-4 w-48" />
                    <Skeleton className="h-3 w-72" />
                </div>
                <Skeleton className="h-3 w-40" />
            </div>
            <div ref={ref} className={MURAL_BODY} style={{ height: height ?? MURAL_MIN_HEIGHT_PX }}>
                <div className="grid h-full grid-cols-1 gap-3 p-4 sm:grid-cols-3">
                    {[0, 1, 2].map((index) => (
                        <Skeleton key={index} className="h-full min-h-40 w-full" />
                    ))}
                </div>
            </div>
        </Card>
    )
}
