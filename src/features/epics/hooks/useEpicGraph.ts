"use client"

import { useEffect } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import { appChannel } from "@/lib/pusher/channel-names"
import { AGENTIC_UPDATED_EVENT } from "@/features/agentic/constants"
import { TASK_COLUMNS_UPDATED_EVENT, TASKS_UPDATED_EVENT } from "@/features/tasks/constants"
import { EPIC_UPDATED_EVENT, EPICS_QUERY_KEY, TASK_DEPENDENCIES_UPDATED_EVENT } from "../constants"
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

export function useEpicGraph(id: string, enabled = true) {
    return useQuery({
        queryKey: epicGraphKey(id),
        queryFn: async () => unwrapApi((await api.get<ApiResponse<EpicGraphDto>>(`/epics/${id}/graph`)).data),
        enabled,
        staleTime: 15_000,
    })
}

const EVENTS = [EPIC_UPDATED_EVENT, TASK_DEPENDENCIES_UPDATED_EVENT, TASKS_UPDATED_EVENT, TASK_COLUMNS_UPDATED_EVENT, AGENTIC_UPDATED_EVENT] as const

/** Relê a galeria e o grafo abertos quando tarefas, vínculos ou mesas mudam. A reconexão é tratada pelo provider. */
export function useEpicGraphRealtime(enabled = true): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!enabled || !isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        let timer: ReturnType<typeof setTimeout> | null = null
        // Janela fixa a partir do primeiro evento: uma rajada contínua não adia a leitura para sempre.
        const refresh = () => {
            timer ??= setTimeout(() => {
                timer = null
                void queryClient.invalidateQueries({ queryKey: epicGalleryKey })
                void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY, "graph"] })
            }, GRAPH_REFRESH_WINDOW_MS)
        }
        for (const event of EVENTS) channel.bind(event, refresh)
        return () => {
            if (timer) clearTimeout(timer)
            for (const event of EVENTS) channel.unbind(event, refresh)
            releaseChannel(name)
        }
    }, [queryClient, enabled])
}
