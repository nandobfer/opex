"use client"

import { useEffect } from "react"
import { keepPreviousData, useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { appChannel } from "@/lib/pusher/channel-names"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import type { ApiResponse } from "@/lib/types/api"
import { OBSERVABILITY_QUERY_KEY, OBSERVABILITY_UPDATED_EVENT, type ObservabilityEnvironment, type ObservabilityQuery } from "../constants"
import type { ReadFilters } from "../filters"
import type { AssociationsDto, LinkState, ObservabilityData, ObservabilityEnvelope, ObservabilityOptionsDto, ObservabilityUpdatedEvent, PanelHealthDto, TaskObservabilityDto } from "../types"

/** `[observability, projeto | "all" | "task", tipo, ...]`: o evento de um projeto só relê o que é dele. */
const ALL = "all"
const TASK = "task"
const readKey = (project: string | undefined, query: ObservabilityQuery) => [OBSERVABILITY_QUERY_KEY, project ?? ALL, "read", query] as const

const get = async <T,>(url: string, params?: Record<string, string>) => unwrapApi((await api.get<ApiResponse<T>>(url, { params })).data)

export type ReadResult<Q extends ObservabilityQuery> = UseQueryResult<ObservabilityEnvelope<ObservabilityData[Q]>>

export function useObservabilityRead<Q extends ObservabilityQuery>(query: Q, filters: ReadFilters = {}, enabled = true): ReadResult<Q> {
    return useQuery<ObservabilityEnvelope<ObservabilityData[Q]>>({
        queryKey: [...readKey(filters.project, query), filters],
        queryFn: async () => unwrapApi((await api.post<ApiResponse<ObservabilityEnvelope<ObservabilityData[Q]>>>("/observability/read", { query, ...filters })).data),
        placeholderData: keepPreviousData,
        enabled,
    })
}

export const useObservabilityOptions = (project: string, environment: ObservabilityEnvironment) =>
    useQuery({ queryKey: [OBSERVABILITY_QUERY_KEY, project, "options", environment], queryFn: () => get<ObservabilityOptionsDto>("/observability/options", { project, environment }), placeholderData: keepPreviousData })

export const usePanelHealth = (project: string) => useQuery({ queryKey: [OBSERVABILITY_QUERY_KEY, project, "health"], queryFn: () => get<PanelHealthDto>("/observability/health", { project }) })

export const useTaskObservability = (taskId: string) => useQuery({ queryKey: [OBSERVABILITY_QUERY_KEY, TASK, taskId], queryFn: () => get<TaskObservabilityDto>(`/observability/tasks/${taskId}`) })

export interface LinkChange {
    operation: string
    taskId: string
    state: LinkState | null
    origin: "manual" | "hypothesis"
}

const sameLink = (change: LinkChange) => (item: { operation: string; task: { id: string } }) => item.operation === change.operation && item.task.id === change.taskId

/** Desfeito, o vínculo sai da lista: só o servidor sabe se ele volta como hipótese. */
export function applyLinkChange(data: AssociationsDto, change: LinkChange): AssociationsDto {
    const matches = sameLink(change)
    const { state } = change
    const items = state ? data.items.map((item) => (matches(item) ? { ...item, state } : item)) : data.items.filter((item) => !matches(item))
    return { ...data, items, total: data.total - (data.items.length - items.length) }
}

export function applyTaskLinkChange(data: TaskObservabilityDto, project: string, change: LinkChange): TaskObservabilityDto {
    const matches = sameLink(change)
    return {
        projects: data.projects.map((item) => {
            if (item.id !== project) return item
            const changed = [...item.confirmed, ...item.hypotheses].filter(matches)
            const confirmed = item.confirmed.filter((link) => !matches(link))
            return { ...item, confirmed: change.state === "confirmed" ? [...confirmed, ...changed.map((link) => ({ ...link, state: "confirmed" as const }))] : confirmed, hypotheses: item.hypotheses.filter((link) => !matches(link)) }
        }),
    }
}

const DONE: Record<LinkState | "removed", string> = { confirmed: "Vínculo confirmado", rejected: "Vínculo recusado", removed: "Vínculo desfeito" }

/** Confirma, recusa ou desfaz um vínculo: a tela muda na hora e volta atrás se o servidor recusar. */
export function useOperationLink(project: string) {
    const queryClient = useQueryClient()
    const associations = readKey(project, "associations")
    const task = [OBSERVABILITY_QUERY_KEY, TASK] as const
    return useMutation({
        mutationFn: async (change: LinkChange) => unwrapApi((await api.put<ApiResponse<{ state: LinkState | null }>>("/observability/links", { project, ...change })).data),
        onMutate: async (change) => {
            await Promise.all([queryClient.cancelQueries({ queryKey: associations }), queryClient.cancelQueries({ queryKey: task })])
            const previous = [...queryClient.getQueriesData({ queryKey: associations }), ...queryClient.getQueriesData({ queryKey: task })]
            queryClient.setQueriesData<ObservabilityEnvelope<AssociationsDto>>({ queryKey: associations }, (current) => current && { ...current, data: applyLinkChange(current.data, change) })
            queryClient.setQueriesData<TaskObservabilityDto>({ queryKey: task }, (current) => current && applyTaskLinkChange(current, project, change))
            return previous
        },
        onError: (error, _change, previous) => {
            for (const [key, data] of previous ?? []) queryClient.setQueryData(key, data)
            toast.error(apiErrorMessage(error, "Não foi possível salvar o vínculo"))
        },
        onSuccess: (_data, { state }) => toast.success(DONE[state ?? "removed"]),
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: [OBSERVABILITY_QUERY_KEY, project] })
            void queryClient.invalidateQueries({ queryKey: task })
        },
    })
}

/** Relê o que mudou. Sem projeto, só a lista e as tarefas. A reconexão é tratada pela casca do app. */
export function useObservabilityRealtime(project?: string): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        const onUpdate = (payload: Partial<ObservabilityUpdatedEvent>) => {
            for (const scope of [ALL, TASK]) void queryClient.invalidateQueries({ queryKey: [OBSERVABILITY_QUERY_KEY, scope] })
            if (project && payload.project === project) void queryClient.invalidateQueries({ queryKey: [OBSERVABILITY_QUERY_KEY, project] })
        }
        channel.bind(OBSERVABILITY_UPDATED_EVENT, onUpdate)
        return () => {
            channel.unbind(OBSERVABILITY_UPDATED_EVENT, onUpdate)
            releaseChannel(name)
        }
    }, [queryClient, project])
}
