import { Card, CardContent } from "@/components/ui/card"
import { FORM_GRID } from "@/components/ui/form-grid"
import { Skeleton } from "@/components/ui/skeleton"

/** Mesmas dimensões do assistente: trilha das etapas, card da etapa e rodapé. */
export function EpicWizardSkeleton() {
    return (
        <div className="space-y-6" aria-label="Carregando assistente" role="status">
            <Skeleton className="h-[92px] w-full rounded-md" />
            <Card>
                <CardContent className="space-y-5 pt-6">
                    <Skeleton className="h-[58px] w-full" />
                    <Skeleton className="h-52 w-full" />
                    <div className={FORM_GRID}>
                        <Skeleton className="h-[58px] w-full" />
                        <Skeleton className="h-[58px] w-full" />
                        <Skeleton className="h-[58px] w-full" />
                    </div>
                    <div className="flex justify-end border-t pt-6">
                        <Skeleton className="h-9 w-28" />
                    </div>
                </CardContent>
            </Card>
        </div>
    )
}
