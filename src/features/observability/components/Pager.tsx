"use client"

import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"

interface PagerProps {
    page: number
    pageSize: number
    total: number
    onPage: (page: number) => void
}

/** Anterior e próxima; some quando tudo cabe numa página. */
export function Pager({ page, pageSize, total, onPage }: PagerProps) {
    const pages = Math.max(1, Math.ceil(total / pageSize))
    if (pages === 1 && page === 1) return null
    return (
        <nav aria-label="Páginas" className="flex items-center justify-end gap-2 pt-3 text-xs text-muted-foreground">
            <span>
                Página {page} de {pages}
            </span>
            <Button type="button" variant="outline" size="icon" className="h-8 w-8 bg-transparent" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Página anterior">
                <ChevronLeft className="h-4 w-4" aria-hidden />
            </Button>
            <Button type="button" variant="outline" size="icon" className="h-8 w-8 bg-transparent" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Próxima página">
                <ChevronRight className="h-4 w-4" aria-hidden />
            </Button>
        </nav>
    )
}
