"use client"

import { useEffect } from "react"

/** Rola até o item do endereço (`#achado-…`) quando a lista aparece: ela só existe depois da leitura. */
export function useAnchor(): void {
    useEffect(() => {
        const id = decodeURIComponent(window.location.hash.slice(1))
        if (id) document.getElementById(id)?.scrollIntoView({ block: "start" })
    }, [])
}
