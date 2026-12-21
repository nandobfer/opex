import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

/**
 * Carregamento da seção Ferramentas do Agente Opex, na estrutura do `OpexToolsCard` (OPE-267): "Entrega das
 * ferramentas" (rótulo, abas e explicação), o bloco "Sempre ligadas" com as duas meta-ferramentas e a árvore.
 */
export function OpexToolsCardSkeleton() {
    return (
        <Card data-testid="opex-tools-skeleton">
            <CardHeader className="space-y-2">
                <Skeleton className="h-5 w-28" />
                <Skeleton className="h-4 w-full" />
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="space-y-2">
                    <Skeleton className="h-4 w-44" />
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-3 w-3/4" />
                </div>
                <div className="space-y-2 rounded-md border border-border p-3">
                    <Skeleton className="h-4 w-28" />
                    {[0, 1].map((row) => (
                        <div key={row} className="flex items-start gap-2">
                            <Skeleton className="mt-0.5 size-3.5 shrink-0" />
                            <div className="flex-1 space-y-1">
                                <Skeleton className="h-4 w-1/2" />
                                <Skeleton className="h-3 w-full" />
                            </div>
                            <Skeleton className="h-4 w-24 shrink-0 rounded-full" />
                        </div>
                    ))}
                    <Skeleton className="h-3 w-2/3" />
                </div>
                <Skeleton className="h-9 w-full" />
                <div className="space-y-2">
                    {Array.from({ length: 6 }, (_, row) => (
                        <Skeleton key={row} className="h-8 w-full" />
                    ))}
                </div>
            </CardContent>
        </Card>
    )
}
