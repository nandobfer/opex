import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { GALLERY_CARD_CLASS, GALLERY_COUNTERS_CLASS, GALLERY_GRID_CLASS } from "./gallery-layout"

const CARDS = 6

/** Carregamento da galeria, com a mesma grade e os mesmos blocos do cartão. */
export function EpicGalleryCardsSkeleton() {
    return (
        <div className={GALLERY_GRID_CLASS} aria-label="Carregando épicos" aria-busy="true" data-testid="epic-gallery-skeleton">
            {Array.from({ length: CARDS }, (_, index) => (
                <div key={index} className={GALLERY_CARD_CLASS}>
                    <div className="border-b bg-background/40 px-2 py-1">
                        <div className="flex h-32 items-center justify-center gap-6">
                            <Skeleton className="h-8 w-14" />
                            <div className="space-y-3">
                                <Skeleton className="h-5 w-10" />
                                <Skeleton className="h-5 w-10" />
                            </div>
                            <Skeleton className="h-5 w-10" />
                        </div>
                    </div>
                    <div className="flex flex-col gap-3 p-4">
                        <Skeleton className="h-[18px] w-24" />
                        <div className="h-10 space-y-2 pt-0.5">
                            <Skeleton className="h-3.5 w-full" />
                            <Skeleton className="h-3.5 w-2/3" />
                        </div>
                        <Skeleton className="h-4 w-1/2" />
                        <div className="space-y-2">
                            <Skeleton className="h-3 w-full" />
                            <Skeleton className="h-3 w-1/3" />
                        </div>
                        <div className={GALLERY_COUNTERS_CLASS}>
                            {Array.from({ length: 4 }, (_, item) => (
                                <Skeleton key={item} className="h-4 w-4/5" />
                            ))}
                        </div>
                        <Skeleton className="h-3 w-1/2" />
                    </div>
                </div>
            ))}
        </div>
    )
}

/** Enquanto o código da galeria carrega: a faixa dos filtros e os cartões. */
export function EpicGallerySkeleton({ className }: { className?: string }) {
    return (
        <div className={cn("space-y-4", className)}>
            <Skeleton className="h-[134px] w-full rounded-lg" />
            <EpicGalleryCardsSkeleton />
        </div>
    )
}
