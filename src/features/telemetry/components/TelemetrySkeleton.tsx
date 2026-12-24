import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { PANEL_CLASS, SOURCE_CARD_CLASS, SOURCES_CLASS } from "./telemetry-layout"

function TableSkeleton({ rows }: { rows: number }) {
    return (
        <div className={cn(PANEL_CLASS, "divide-y divide-border")}>
            <Skeleton className="m-4 h-5 w-40" />
            {Array.from({ length: rows }, (_, index) => (
                <div key={index} className="p-4">
                    <Skeleton className="h-9 w-full" />
                </div>
            ))}
        </div>
    )
}

interface TelemetrySkeletonProps {
    /** Diagnóstico: cards das fontes, envio do navegador e versões em volta da tabela. */
    diagnostics?: boolean
    rows: number
}

export function TelemetrySkeleton({ diagnostics = false, rows }: TelemetrySkeletonProps) {
    return (
        <div role="status" aria-label="Carregando" className="flex min-w-0 flex-col gap-6">
            {diagnostics && (
                <div className={SOURCES_CLASS}>
                    {Array.from({ length: 4 }, (_, index) => (
                        <div key={index} className={SOURCE_CARD_CLASS}>
                            <Skeleton className="h-5 w-24" />
                            <Skeleton className="h-5 w-20 rounded-full" />
                            <Skeleton className="h-8 w-full" />
                        </div>
                    ))}
                </div>
            )}
            <TableSkeleton rows={rows} />
            {diagnostics && (
                <>
                    <div className={cn(PANEL_CLASS, "space-y-4 p-4")}>
                        <Skeleton className="h-6 w-40" />
                        <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
                            {Array.from({ length: 7 }, (_, index) => (
                                <Skeleton key={index} className="h-11 w-full" />
                            ))}
                        </div>
                    </div>
                    <TableSkeleton rows={rows} />
                </>
            )}
        </div>
    )
}
