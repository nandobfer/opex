"use client"

import { useCallback, useMemo, useState } from "react"
import type { GraphPicking } from "../components/graph/graph-store"
import type { GraphNodeDto, GraphProposalDto } from "../graph/types"

/** Escolha de cartões no grafo ou na lista. O que deixa de poder ser escolhido sai da escolha sozinho. */
function usePicking(allowed: ReadonlyMap<string, string>) {
    const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null)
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
    const ids = picking ? [...picking.chosen].map((key) => allowed.get(key)!) : []
    return { picking, ids, start, stop, toggle, toggleAll }
}

/** Entregas a iniciar. */
export function useEpicPicking(nodes: readonly GraphNodeDto[], eligible: readonly string[] | undefined) {
    const allowed = useMemo(() => new Map(nodes.flatMap((node) => (node.task && eligible?.includes(node.task.id) ? [[node.key, node.task.id] as const] : []))), [nodes, eligible])
    return usePicking(allowed)
}

/** Propostas a aprovar juntas. */
export function useProposalPicking(proposals: readonly GraphProposalDto[]) {
    const allowed = useMemo(() => new Map(proposals.filter(({ status }) => status === "open").map(({ key, id }) => [key, id])), [proposals])
    return usePicking(allowed)
}
