"use client"

import { useMemo } from "react"
import { attentionItems, stepAttention, type AttentionItem } from "../execution/attention"
import type { EpicTaskExecutionDto } from "../execution/types"
import type { EpicGraphDto } from "../graph/types"

const NO_TASKS: EpicTaskExecutionDto[] = []

/** "Precisa de mim" do épico aberto, com o item atual pela seleção do grafo. */
export function useEpicAttention(graph: Pick<EpicGraphDto, "nodes" | "divergences">, tasks: readonly EpicTaskExecutionDto[] | undefined, selected: string | null) {
    const { nodes, divergences } = graph
    const items = useMemo(() => attentionItems({ nodes, tasks: tasks ?? NO_TASKS, divergences: divergences.length }), [nodes, tasks, divergences.length])
    const index = items.findIndex((item) => item.key === selected)
    const step = (direction: 1 | -1): AttentionItem | null => stepAttention(items, selected, direction)
    return { items, index, step }
}
