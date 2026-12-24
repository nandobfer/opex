"use client"

import { useCallback, useMemo, useState } from "react"
import type { GraphPicking } from "../components/graph/graph-store"
import type { GraphNodeDto } from "../graph/types"

/** Escolha das entregas a iniciar. O que deixa de estar disponível sai da escolha sozinho. */
export function useEpicPicking(nodes: readonly GraphNodeDto[], eligible: readonly string[] | undefined) {
    const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null)
    const allowed = useMemo(() => new Map(nodes.flatMap((node) => (node.task && eligible?.includes(node.task.id) ? [[node.key, node.task.id] as const] : []))), [nodes, eligible])
    const picking = useMemo<GraphPicking | null>(() => chosen && { allowed: new Set(allowed.keys()), chosen: new Set([...chosen].filter((key) => allowed.has(key))) }, [chosen, allowed])
    const start = useCallback(() => setChosen(new Set()), [])
    const stop = useCallback(() => setChosen(null), [])
    const toggle = useCallback(
        (key: string) => {
            if (!allowed.has(key)) return
            setChosen((current) => {
                const next = new Set(current)
                if (!next.delete(key)) next.add(key)
                return next
            })
        },
        [allowed],
    )
    const toggleAll = () => setChosen(picking?.chosen.size === allowed.size ? new Set() : new Set(allowed.keys()))
    const taskIds = picking ? [...picking.chosen].map((key) => allowed.get(key)!) : []
    return { picking, taskIds, start, stop, toggle, toggleAll }
}
