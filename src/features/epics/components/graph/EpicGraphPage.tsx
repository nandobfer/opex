"use client"

import { useCallback, useEffect, useRef } from "react"
import Link from "next/link"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/button"
import { usePrognosticRealtime } from "@/features/prognostic-agent/hooks/usePrognostic"
import { apiErrorMessage } from "@/lib/api"
import { EPIC_GALLERY_PATH } from "../../constants"
import { useEpicGraph, useEpicGraphRealtime } from "../../hooks/useEpicGraph"
import { useGraphMetrics } from "../../hooks/useGraphMetrics"
import { EpicGraphScreen, type GraphSize } from "./EpicGraphScreen"
import { EpicGraphSkeleton } from "./EpicGraphSkeleton"

/** Grafo de um épico (`/tarefas/epicos/ope-271`). */
export function EpicGraphPage({ epicId }: { epicId: string }) {
    useEpicGraphRealtime()
    usePrognosticRealtime()
    const query = useEpicGraph(epicId)
    const record = useGraphMetrics()
    const started = useRef<number | null>(null)
    useEffect(() => {
        started.current = performance.now()
    }, [])
    /** Só a primeira abertura conta; trocar entre lista e grafo não é carregamento. */
    const finishLoad = useCallback(
        (outcome: "ok" | "error", size: GraphSize) => {
            if (started.current === null) return
            record({ operation: "epic_graph.load", outcome, durationMs: Math.min(120_000, performance.now() - started.current), ...size })
            started.current = null
        },
        [record],
    )
    const failed = query.isError && !query.data
    useEffect(() => {
        if (failed) finishLoad("error", { nodes: 0, edges: 0 })
    }, [failed, finishLoad])
    const onReady = useCallback((size: GraphSize) => finishLoad("ok", size), [finishLoad])
    const onRelayout = useCallback((durationMs: number, size: GraphSize) => record({ operation: "epic_graph.relayout", outcome: "ok", durationMs: Math.min(120_000, durationMs), ...size }), [record])

    if (query.isLoading) return <EpicGraphSkeleton />
    if (!query.data)
        return (
            <div className="space-y-3 text-center">
                <ErrorState title="Não foi possível carregar o grafo" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
                <Button asChild variant="link">
                    <Link href={EPIC_GALLERY_PATH}>Voltar aos épicos</Link>
                </Button>
            </div>
        )
    return (
        <>
            {query.isError && (
                <p role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-sm text-warning">
                    Não foi possível atualizar o grafo. Os dados podem estar desatualizados.
                    <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
                        Tentar novamente
                    </Button>
                </p>
            )}
            <EpicGraphScreen key={query.data.epic.id} graph={query.data} onReady={onReady} onRelayout={onRelayout} />
        </>
    )
}
