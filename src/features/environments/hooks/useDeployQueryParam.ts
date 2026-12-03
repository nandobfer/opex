"use client"

import { useEffect, useRef } from "react"
import { replaceInPage, useLocationSearch } from "@/hooks/useUrlFilters"
import { DEPLOY_QUERY_PARAM } from "../constants"

/** URL sem o `?deploy=` (os outros parâmetros, como os filtros da lista, ficam). */
export function withoutDeployParam(pathname: string, search: string, hash = ""): string {
    const params = new URLSearchParams(search)
    params.delete(DEPLOY_QUERY_PARAM)
    const rest = params.toString()
    return `${pathname}${rest ? `?${rest}` : ""}${hash}`
}

/**
 * Entrada do modal do deploy pela URL (OPE-247): `/ambientes?deploy=<id>` (o redirecionamento da antiga página do log
 * ou um link) abre o modal uma vez e tira o parâmetro com `replaceState` (estado `null`, sem nova entrada). O modal não
 * fica na URL: recarregar depois não o reabre. Lê a URL sem `useSearchParams` (a página é estática, sem Suspense).
 */
export function useDeployQueryParam(open: (deployId: string) => void): void {
    const search = useLocationSearch()
    const deployId = new URLSearchParams(search).get(DEPLOY_QUERY_PARAM)
    const openRef = useRef(open)
    useEffect(() => {
        openRef.current = open
    }, [open])
    useEffect(() => {
        if (!deployId) return
        openRef.current(deployId)
        replaceInPage(withoutDeployParam(window.location.pathname, window.location.search, window.location.hash))
    }, [deployId])
}
