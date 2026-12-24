"use client"

import { useCallback, useEffect, useRef } from "react"
import { useReactFlow } from "@xyflow/react"
import type { GraphLayout } from "../graph/layout"
import { FIT_PADDING } from "../graph/view-state"

/** Enquadra os cartões pedidos. Só a pessoa move a câmera: nenhum evento do servidor passa por aqui. */
export function useGraphCamera(layout: GraphLayout, reducedMotion: boolean, mounted: boolean) {
    const flow = useReactFlow()
    /** Alvo que ainda não está na tela (ex.: estava recolhido): enquadra assim que o layout o traz. */
    const waiting = useRef<string[] | null>(null)
    /** Canvas pronto. Na lista do celular ele não existe: o alvo espera a abertura. */
    const ready = useRef(false)
    useEffect(() => {
        if (!mounted) ready.current = false
    }, [mounted])

    const frame = useCallback(
        (keys: readonly string[]) => {
            const boxes = keys.flatMap((key) => layout.get(key) ?? [])
            if (!boxes.length) return false
            const x = Math.min(...boxes.map((box) => box.x))
            const y = Math.min(...boxes.map((box) => box.y))
            const width = Math.max(...boxes.map((box) => box.x + box.width)) - x
            const height = Math.max(...boxes.map((box) => box.y + box.height)) - y
            const duration = reducedMotion ? 0 : 250
            // Um cartão só não ocupa a tela inteira.
            if (boxes.length === 1) void flow.setCenter(x + width / 2, y + height / 2, { zoom: 1, duration })
            else void flow.fitBounds({ x, y, width, height }, { padding: FIT_PADDING, duration })
            return true
        },
        [layout, flow, reducedMotion],
    )

    const flush = useCallback(() => {
        if (ready.current && waiting.current && frame(waiting.current)) waiting.current = null
    }, [frame])
    useEffect(flush, [flush])
    const onCanvasReady = useCallback(() => {
        ready.current = true
        flush()
    }, [flush])

    const show = useCallback(
        (keys: readonly string[]) => {
            waiting.current = ready.current && keys.every((key) => layout.has(key)) && frame(keys) ? null : [...keys]
        },
        [frame, layout],
    )
    const showAll = useCallback(() => void frame([...layout.keys()]), [frame, layout])
    return { show, showAll, onCanvasReady }
}
