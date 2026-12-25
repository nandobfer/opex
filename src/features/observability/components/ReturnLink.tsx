"use client"

import Link from "next/link"
import { Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useLocationSearch } from "@/hooks/useUrlFilters"
import { OBSERVABILITY_PATH, RETURN_PARAM, safeReturnPath } from "../constants"

const labelOf = (path: string) => (path.startsWith(OBSERVABILITY_PATH) ? "Voltar à observabilidade" : path.startsWith("/tarefas/epicos/") ? "Voltar ao grafo" : "Voltar à análise")

/** Volta para a tela de onde o link saiu, com a seleção e os filtros daquele momento. Some fora desse caminho. */
export function useReturnTarget(): { href: string; label: string } | null {
    const href = safeReturnPath(new URLSearchParams(useLocationSearch()).get(RETURN_PARAM))
    return href ? { href, label: labelOf(href) } : null
}

export function ReturnLink() {
    const target = useReturnTarget()
    if (!target) return null
    return (
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
            <Link href={target.href}>
                <Undo2 className="h-4 w-4" aria-hidden /> {target.label}
            </Link>
        </Button>
    )
}
