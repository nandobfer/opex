"use client"

import Link from "next/link"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/button"
import { apiErrorMessage } from "@/lib/api"
import { EPIC_GALLERY_PATH } from "../../constants"
import { useEpicGraph, useEpicGraphRealtime } from "../../hooks/useEpicGraph"
import { EpicGraphScreen } from "./EpicGraphScreen"
import { EpicGraphSkeleton } from "./EpicGraphSkeleton"

/** Grafo de um épico (`/tarefas/epicos/ope-271`). */
export function EpicGraphPage({ epicId }: { epicId: string }) {
    useEpicGraphRealtime()
    const query = useEpicGraph(epicId)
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
            <EpicGraphScreen key={query.data.epic.id} graph={query.data} />
        </>
    )
}
