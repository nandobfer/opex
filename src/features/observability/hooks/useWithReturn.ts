"use client"

import { useCallback } from "react"
import { usePathname } from "next/navigation"
import { useLocationSearch } from "@/hooks/useUrlFilters"
import { RETURN_PARAM, safeReturnPath } from "../constants"

/** Acrescenta ao link a volta para a tela atual, com a seleção e os filtros dela. Fora das telas que oferecem volta, o link fica como está. */
export function useWithReturn(): (href: string) => string {
    const pathname = usePathname()
    const search = useLocationSearch()
    return useCallback(
        (href) => {
            const back = safeReturnPath(`${pathname}${search}`)
            return back ? `${href}${href.includes("?") ? "&" : "?"}${new URLSearchParams({ [RETURN_PARAM]: back })}` : href
        },
        [pathname, search],
    )
}
