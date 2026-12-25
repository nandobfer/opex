"use client"

import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import type { GraphProposalDto } from "../graph/types"
import { epicGraphKey } from "./useEpicGraph"
import { useProposalPicking } from "./useEpicPicking"

/** Aprovação aberta: vive fora do painel da proposta, que some quando a tarefa toma o lugar dela. */
export interface OpenApproval {
    ids: readonly string[]
    operationKey: string | null
}

/** Nova análise, escolha e aprovação de propostas a partir do grafo. */
export function useGraphAnalysis(epicId: string, proposals: readonly GraphProposalDto[], onStarted: (key: string) => void) {
    const queryClient = useQueryClient()
    /** Entregas já marcadas na nova análise; vazio = o épico inteiro; `null` = diálogo fechado. */
    const [scope, setScope] = useState<readonly string[] | null>(null)
    const [approval, setApproval] = useState<OpenApproval | null>(null)
    const picking = useProposalPicking(proposals)
    return {
        scope,
        approval,
        picking,
        analyze: (taskId: string | null) => setScope(taskId ? [taskId] : []),
        closeAnalysis: () => setScope(null),
        started: (runId: string) => {
            setScope(null)
            void queryClient.invalidateQueries({ queryKey: epicGraphKey(epicId) })
            onStarted(`analysis:${runId}`)
        },
        approve: setApproval,
        closeApproval: () => setApproval(null),
    }
}
