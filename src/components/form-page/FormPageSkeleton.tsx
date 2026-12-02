import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { FORM_PAGE_GRID, FORM_PAGE_SECTIONS } from "./form-page-layout"

/**
 * Carregamento das páginas de formulário com seções (editor de ambiente, servidor dos ambientes): o mesmo
 * leiaute do resultado (cabeçalho com as ações, índice e os cards das seções).
 */
export function FormPageSkeleton({ sections, cards = 3, label }: { sections: number; cards?: number; label: string }) {
    return (
        <div className="space-y-6" aria-label={label}>
            <div className="space-y-3">
                <Skeleton className="h-8 w-28" />
                <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
                    <div className="space-y-2">
                        <Skeleton className="h-7 w-56" />
                        <Skeleton className="h-4 w-72" />
                    </div>
                    <div className="flex gap-2">
                        <Skeleton className="h-9 w-24" />
                        <Skeleton className="h-9 w-24" />
                    </div>
                </div>
            </div>
            <div className={FORM_PAGE_GRID}>
                <div className="flex gap-1 lg:flex-col">
                    {Array.from({ length: sections }, (_, index) => (
                        <Skeleton key={index} className="h-9 w-32 lg:w-full" />
                    ))}
                </div>
                <div className={FORM_PAGE_SECTIONS}>
                    {Array.from({ length: cards }, (_, card) => (
                        <Card key={card}>
                            <CardContent className="space-y-5 pt-6">
                                <div className="space-y-2">
                                    <Skeleton className="h-5 w-40" />
                                    <Skeleton className="h-4 w-80 max-w-full" />
                                </div>
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <Skeleton className="h-16" />
                                    <Skeleton className="h-16" />
                                </div>
                            </CardContent>
                        </Card>
                    ))}
                </div>
            </div>
        </div>
    )
}
