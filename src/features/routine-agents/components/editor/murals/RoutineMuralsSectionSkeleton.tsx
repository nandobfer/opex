import { Skeleton } from "@/components/ui/skeleton"
import { MURAL_ROW, MURAL_ROW_ACTIONS, MURAL_ROW_LINE, MURALS_LIST } from "./murals-section-layout"

/** Carregamento da lista de murais (OPE-256): mesmas linhas, alça, selos e ações do resultado final. */
export function RoutineMuralsSectionSkeleton() {
    return (
        <ul className={MURALS_LIST} data-testid="murals-section-skeleton" aria-busy>
            {[0, 1].map((index) => (
                <li key={index} className={MURAL_ROW}>
                    <div className={MURAL_ROW_LINE}>
                        <Skeleton className="mt-0.5 h-4 w-4" />
                        <div className="min-w-0 flex-1 space-y-1.5">
                            <Skeleton className="h-4 w-40" />
                            <Skeleton className="h-3 w-3/4" />
                            <div className="flex gap-1.5">
                                <Skeleton className="h-5 w-36 rounded-full" />
                                <Skeleton className="h-5 w-32 rounded-full" />
                            </div>
                        </div>
                        <div className={MURAL_ROW_ACTIONS}>
                            <Skeleton className="h-7 w-16" />
                            <Skeleton className="h-7 w-20" />
                            <Skeleton className="h-7 w-16" />
                        </div>
                    </div>
                </li>
            ))}
        </ul>
    )
}
