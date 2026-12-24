"use client"

import { useCallback, useRef } from "react"
import { navigateInPage, replaceInPage, useLocationSearch } from "@/hooks/useUrlFilters"
import { DETAIL_PARAM } from "../constants"

/** Endereço da página com o detalhe de uma operação aberto (`null` fecha), mantendo os filtros. */
export function detailHref(search: string, operation: string | null): string {
    const params = new URLSearchParams(search)
    if (operation) params.set(DETAIL_PARAM, operation)
    else params.delete(DETAIL_PARAM)
    const query = params.toString()
    return `${window.location.pathname}${query ? `?${query}` : ""}`
}

/** Operação aberta em detalhe. Abrir entra no histórico: o Voltar do navegador fecha. */
export function useOperationDetail() {
    const search = useLocationSearch()
    const operation = new URLSearchParams(search).get(DETAIL_PARAM)
    const opened = useRef(false)
    const open = useCallback((next: string) => {
        opened.current = true
        navigateInPage(detailHref(window.location.search, next))
    }, [])
    const close = useCallback(() => {
        // Aberto por um link direto, voltar sairia da página.
        if (opened.current) window.history.back()
        else replaceInPage(detailHref(window.location.search, null))
        opened.current = false
    }, [])
    return { operation, open, close }
}
