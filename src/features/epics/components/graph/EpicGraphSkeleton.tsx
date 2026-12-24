import { Skeleton } from "@/components/ui/skeleton"
import { NODE_KINDS } from "../../graph/node-kinds"
import { EXECUTION_BAR_CLASS } from "../execution/execution-layout"
import { GRAPH_FRAME_CLASS, GRAPH_HEADER_CLASS } from "./graph-layout-classes"

const LAYERS = [1, 3, 2]

/** Mesmo quadro da página pronta: cabeçalho, controles e cartões em camadas. */
export function EpicGraphSkeleton() {
    return (
        <div role="status" aria-label="Carregando o grafo" className="space-y-3">
            <div className={GRAPH_HEADER_CLASS}>
                <div className="flex items-center gap-2">
                    <Skeleton className="h-8 w-20" />
                    <Skeleton className="h-6 w-64 max-w-[60%]" />
                </div>
                <Skeleton className="h-2 w-full" />
            </div>
            <div className={GRAPH_FRAME_CLASS} style={{ height: "60dvh" }}>
                <div className={EXECUTION_BAR_CLASS}>
                    <Skeleton className="h-4 w-40" />
                    <Skeleton className="ml-auto h-8 w-32" />
                    <Skeleton className="h-8 w-36" />
                </div>
                <div className="flex items-center gap-1 border-b bg-card px-2 py-1.5">
                    <Skeleton className="mr-auto h-8 w-40" />
                    <Skeleton className="h-8 w-48" />
                    {Array.from({ length: 6 }, (_, index) => (
                        <Skeleton key={index} className="h-8 w-8" />
                    ))}
                </div>
                <div className="flex flex-1 items-center gap-24 overflow-hidden p-6">
                    {LAYERS.map((count, layer) => (
                        <div key={layer} className="flex shrink-0 flex-col gap-8">
                            {Array.from({ length: count }, (_, index) => (
                                <Skeleton key={index} style={{ width: NODE_KINDS[layer ? "delivery" : "epic"].width, height: NODE_KINDS[layer ? "delivery" : "epic"].height }} />
                            ))}
                        </div>
                    ))}
                </div>
            </div>
        </div>
    )
}
