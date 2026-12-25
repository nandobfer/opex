"use client"

import { useEffect } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import { appChannel } from "@/lib/pusher/channel-names"
import { AGENTIC_UPDATED_EVENT } from "@/features/agentic/constants"
import { agenticKey } from "@/features/agentic/hooks/useAgentic"
import { workbenchEventTarget } from "@/features/agentic/realtime-invalidation"
import { TASK_COLUMNS_UPDATED_EVENT, TASKS_UPDATED_EVENT } from "@/features/tasks/constants"
import { EPIC_UPDATED_EVENT, EPICS_QUERY_KEY, TASK_DEPENDENCIES_UPDATED_EVENT } from "../constants"
import { EPIC_EXECUTION_UPDATED_EVENT } from "../execution/constants"
import { PROGNOSTIC_MONITOR_EVENT } from "@/features/prognostic-agent/monitor/constants"
import { isActiveStatus, PROGNOSTIC_PROPOSALS_EVENT, PROGNOSTIC_RUN_EVENT } from "@/features/prognostic-agent/constants"
import type { EpicGalleryDto, EpicGraphDto } from "../graph/types"

/** Galeria e grafo de épicos: consultas e tempo real. */

export const epicGalleryKey = [EPICS_QUERY_KEY, "gallery"] as const
export const epicGraphKey = (id: string) => [EPICS_QUERY_KEY, "graph", id] as const

/** Uma mesa publica várias mudanças seguidas; uma leitura por janela basta. */
export const GRAPH_REFRESH_WINDOW_MS = 600

export function useEpicGallery(enabled = true) {
    return useQuery({
        queryKey: epicGalleryKey,
        queryFn: async () => unwrapApi((await api.get<ApiResponse<EpicGalleryDto>>("/epics/gallery")).data),
        enabled,
        staleTime: 15_000,
    })
}

/** Com o Pusher fora do ar, a análise em andamento ainda avança no grafo. */
const ANALYSIS_REFETCH_MS = 10_000

export function useEpicGraph(id: string, enabled = true) {
    return useQuery({
        queryKey: epicGraphKey(id),
        queryFn: async () => unwrapApi((await api.get<ApiResponse<EpicGraphDto>>(`/epics/${id}/graph`)).data),
        enabled,
        staleTime: 15_000,
        refetchInterval: ({ state }) => (state.data?.evolution.analyses.some(({ status }) => isActiveStatus(status)) ? ANALYSIS_REFETCH_MS : false),
    })
}

const EVENTS = [EPIC_UPDATED_EVENT, TASK_DEPENDENCIES_UPDATED_EVENT, TASKS_UPDATED_EVENT, TASK_COLUMNS_UPDATED_EVENT, AGENTIC_UPDATED_EVENT, EPIC_EXECUTION_UPDATED_EVENT, PROGNOSTIC_RUN_EVENT, PROGNOSTIC_PROPOSALS_EVENT, PROGNOSTIC_MONITOR_EVENT] as const

/** Relê a galeria, o grafo e a mesa do painel quando tarefas, vínculos ou mesas mudam. A reconexão é tratada pelo provider. */
export function useEpicGraphRealtime(enabled = true): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!enabled || !isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        let timer: ReturnType<typeof setTimeout> | null = null
        const workbenches = new Map<string, readonly unknown[]>()
        // Janela fixa a partir do primeiro evento: uma rajada contínua não adia a leitura para sempre.
        const refresh = () => {
            timer ??= setTimeout(() => {
                timer = null
                void queryClient.invalidateQueries({ queryKey: epicGalleryKey })
                for (const scope of ["graph", "execution", "metrics"]) void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY, scope] })
                for (const queryKey of workbenches.values()) void queryClient.invalidateQueries({ queryKey })
                workbenches.clear()
            }, GRAPH_REFRESH_WINDOW_MS)
        }
        // Só os detalhes da mesa que mudou; sem alvo no evento, os da que estiver aberta.
        const refreshWorkbench = (payload: unknown) => {
            const taskId = workbenchEventTarget(payload)?.taskId
            workbenches.set(taskId ?? "", taskId ? agenticKey("workbench", taskId) : agenticKey("workbench"))
            refresh()
        }
        const handlers = EVENTS.map((event) => [event, event === AGENTIC_UPDATED_EVENT ? refreshWorkbench : refresh] as const)
        for (const [event, handler] of handlers) channel.bind(event, handler)
        return () => {
            if (timer) clearTimeout(timer)
            for (const [event, handler] of handlers) channel.unbind(event, handler)
            releaseChannel(name)
        }
    }, [queryClient, enabled])
}
