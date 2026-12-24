"use client"

import Link from "next/link"
import { Activity } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useLocationSearch } from "@/hooks/useUrlFilters"
import { RETURN_PARAM, safeReturnPath } from "../constants"

/** "Voltar à observabilidade", com os filtros de quando a tarefa foi aberta. Some fora desse caminho. */
export function ReturnLink() {
    const path = safeReturnPath(new URLSearchParams(useLocationSearch()).get(RETURN_PARAM))
    if (!path) return null
    return (
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
            <Link href={path}>
                <Activity className="h-4 w-4" aria-hidden /> Voltar à observabilidade
            </Link>
        </Button>
    )
}
