"use client"

import { useEffect, useRef, useState } from "react"

/** Tempo para a entrada animada de uma aba (≈200 ms, deslocamento vertical) terminar antes da medida final. */
export const FILL_SETTLE_MS = 350

function scrollParentOf(element: HTMLElement): HTMLElement | null {
    let node = element.parentElement
    while (node) {
        const { overflowY } = getComputedStyle(node)
        if (overflowY === "auto" || overflowY === "scroll") return node
        node = node.parentElement
    }
    return null
}

/**
 * Altura que sobra da área visível do `<main>` rolável a partir do topo do elemento, seja qual for o que fica acima
 * (cabeçalho da página, abas), com um mínimo (abaixo dele a página rola). Mede de novo ao redimensionar, quando o que
 * fica acima muda de altura e depois da entrada animada da aba (o deslocamento não muda tamanho e deixaria a primeira
 * medida curta). Extraído do inbox do Agente Secretário (OPE-207) para os murais (OPE-255).
 */
export function useFillViewportHeight<T extends HTMLElement = HTMLDivElement>(minHeight: number) {
    const ref = useRef<T>(null)
    const [height, setHeight] = useState<number>()

    useEffect(() => {
        const element = ref.current
        const container = element && scrollParentOf(element)
        if (!element || !container || typeof ResizeObserver === "undefined") return
        const compute = () => {
            const style = getComputedStyle(container)
            const paddingTop = parseFloat(style.paddingTop) || 0
            const visible = container.clientHeight - paddingTop - (parseFloat(style.paddingBottom) || 0)
            // Topo do elemento dentro do conteúdo (independe da rolagem).
            const offset = element.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - paddingTop
            setHeight(Math.max(minHeight, Math.round(visible - offset)))
        }
        const observer = new ResizeObserver(compute)
        observer.observe(container)
        if (container.firstElementChild) observer.observe(container.firstElementChild)
        compute()
        const settle = window.setTimeout(compute, FILL_SETTLE_MS)
        window.addEventListener("resize", compute)
        return () => {
            observer.disconnect()
            window.clearTimeout(settle)
            window.removeEventListener("resize", compute)
        }
    }, [minHeight])

    return { ref, height }
}
