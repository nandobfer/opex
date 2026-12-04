"use client"

import { useEffect, useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { routineKeys } from "../../hooks/keys"
import { appearedToast, goneToast, muralListChanges } from "../../murals/list-changes"
import { muralIdOfTab } from "../../murals/tabs"
import type { MuralSummaryDto } from "../../murals/types"

/**
 * Mudanças nos murais com a página aberta (OPE-255/256, ao vivo pelo tempo real): mural novo ou compartilhado com o
 * agente → toast com "Abrir"; o mural da aba aberta sumiu (excluído ou acesso retirado) → volta para a Visão geral com o
 * toast. A primeira lista carregada só registra os murais que já existiam.
 */
export function useMuralListChanges({ agentId, murals, aba, open, goOverview }: { agentId: string; murals: readonly MuralSummaryDto[] | undefined; aba: string; open: (muralId: string) => void; goOverview: () => void }) {
    const queryClient = useQueryClient()
    const known = useRef<Map<string, string> | null>(null)
    const latest = useRef({ open, goOverview, aba })
    useEffect(() => {
        latest.current = { open, goOverview, aba }
    }, [open, goOverview, aba])
    useEffect(() => {
        if (!murals) return
        if (!known.current) {
            known.current = new Map(murals.map((mural) => [mural.id, mural.name]))
            return
        }
        const { appeared, gone } = muralListChanges(known.current, murals, agentId)
        known.current = new Map(murals.map((mural) => [mural.id, mural.name]))
        for (const item of appeared) toast.success(appearedToast(item), { id: `mural-appeared-${item.id}`, action: { label: "Abrir", onClick: () => latest.current.open(item.id) } })
        const openId = muralIdOfTab(latest.current.aba)
        const closed = gone.find((item) => item.id === openId)
        if (closed) {
            toast.info(goneToast(closed.name, queryClient.getQueryData(routineKeys.muralDeleted(closed.id)) === true), { id: `mural-gone-${closed.id}` })
            latest.current.goOverview()
        }
    }, [murals, agentId, queryClient])
}
