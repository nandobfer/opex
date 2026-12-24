import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { PANEL_CLASS, SOURCE_CARD_CLASS, SOURCES_CLASS } from "./telemetry-layout"

interface TelemetrySkeletonProps {
    /** Cards das fontes acima da tabela (Diagnóstico). */
    sources?: boolean
    rows: number
}

export function TelemetrySkeleton({ sources = false, rows }: TelemetrySkeletonProps) {
    return (
        <div role="status" aria-label="Carregando" className="flex min-w-0 flex-col gap-6">
            {sources && (
                <div className={SOURCES_CLASS}>
                    {Array.from({ length: 3 }, (_, index) => (
                        <div key={index} className={SOURCE_CARD_CLASS}>
                            <Skeleton className="h-5 w-24" />
                            <Skeleton className="h-5 w-20 rounded-full" />
                            <Skeleton className="h-8 w-full" />
                        </div>
                    ))}
                </div>
            )}
            <div className={cn(PANEL_CLASS, "divide-y divide-border")}>
                <Skeleton className="m-4 h-5 w-40" />
                {Array.from({ length: rows }, (_, index) => (
                    <div key={index} className="p-4">
                        <Skeleton className="h-9 w-full" />
                    </div>
                ))}
            </div>
        </div>
    )
}
