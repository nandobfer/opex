import type { ReactNode } from "react"
import { Skeleton } from "@/components/ui/skeleton"

/** Um dado do painel: rótulo em cima, valor embaixo. */
export function PanelField({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="space-y-1">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words text-sm">{children}</dd>
        </div>
    )
}

export function PanelSkeleton() {
    return (
        <div role="status" aria-label="Carregando os detalhes" className="space-y-4">
            {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className="space-y-1.5">
                    <Skeleton className="h-3 w-20" />
                    <Skeleton className="h-6 w-full" />
                </div>
            ))}
        </div>
    )
}
