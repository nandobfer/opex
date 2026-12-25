"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useReducedMotion } from "framer-motion"

/** Há conteúdo escondido antes/depois da faixa (com 1 px de folga para o arredondamento). */
export function scrollEdges(scrollLeft: number, clientWidth: number, scrollWidth: number): { start: boolean; end: boolean } {
    return { start: scrollLeft > 1, end: scrollLeft + clientWidth < scrollWidth - 1 }
}

/**
 * `scrollLeft` que deixa a aba (`left`/`width` relativos ao conteúdo da faixa) inteira à vista, mexendo o mínimo;
 * `null` quando ela já está visível.
 */
export function revealScrollLeft(left: number, width: number, scrollLeft: number, clientWidth: number): number | null {
    if (left < scrollLeft) return left
    if (left + width > scrollLeft + clientWidth) return left + width - clientWidth
    return null
}

/**
 * Faixa de abas que rola na horizontal quando não cabe: a aba ativa entra na área visível ao ser escolhida e quando a
 * largura muda (girar o celular), e `edges` diz de que lado há abas escondidas. A faixa precisa ser `relative` (a posição
 * da aba é medida em relação a ela) e chamar `measure` no `onScroll`. `revealActive` traz de volta a aba já ativa que ficou
 * cortada: tocar nela não muda `value`.
 */
export function useTabStripScroll(value: string, tabCount: number) {
    const listRef = useRef<HTMLDivElement>(null)
    const reduceMotion = useReducedMotion()
    const [edges, setEdges] = useState({ start: false, end: false })
    const measure = useCallback(() => {
        const list = listRef.current
        if (!list) return
        const next = scrollEdges(list.scrollLeft, list.clientWidth, list.scrollWidth)
        setEdges((current) => (current.start === next.start && current.end === next.end ? current : next))
    }, [])
    // Só na horizontal e só na própria faixa (OPE-249): o `scrollIntoView` também rolava a página na vertical.
    const reveal = useCallback((behavior: ScrollBehavior) => {
        const list = listRef.current
        const active = list?.querySelector<HTMLElement>('[aria-selected="true"]')
        if (!list || !active) return
        const left = revealScrollLeft(active.offsetLeft, active.offsetWidth, list.scrollLeft, list.clientWidth)
        if (left !== null) list.scrollTo?.({ left, behavior })
    }, [])
    useLayoutEffect(() => {
        measure()
        const list = listRef.current
        if (!list || typeof ResizeObserver === "undefined") return
        let width = list.clientWidth
        const observer = new ResizeObserver(() => {
            measure()
            if (list.clientWidth === width) return
            width = list.clientWidth
            reveal("auto")
        })
        observer.observe(list)
        return () => observer.disconnect()
    }, [measure, reveal, tabCount])
    const revealActive = useCallback(() => reveal(reduceMotion ? "auto" : "smooth"), [reduceMotion, reveal])
    useEffect(() => {
        revealActive()
    }, [value, revealActive])

    return { listRef, edges, measure, revealActive }
}
