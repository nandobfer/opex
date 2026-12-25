"use client"

import { useEffect } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { appChannel } from "@/lib/pusher/channel-names"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import type { ApiResponse } from "@/lib/types/api"
import { EPICS_QUERY_KEY } from "@/features/epics/constants"
import { PROGNOSTIC_PROPOSALS_EVENT, PROGNOSTIC_QUERY_KEY, PROGNOSTIC_RUN_EVENT, PROGNOSTIC_SETTINGS_EVENT } from "../constants"
import { PROGNOSTIC_MONITOR_EVENT, type MonitorState } from "../monitor/constants"
import type { SaveMonitorData } from "../monitor/schemas"
import type { MonitorDto } from "../monitor/types"
import type { CycleDto } from "../types"

/** Acompanhamento contínuo e ciclos de um épico (OPE-279). */

export const monitorKey = (epicId: string) => [PROGNOSTIC_QUERY_KEY, "monitor", epicId] as const
const cyclesKey = (epicId: string) => [PROGNOSTIC_QUERY_KEY, "cycles", epicId] as const
const base = (epicId: string) => `/prognostic-agent/epics/${epicId}`

export const readMonitor = async (epicId: string) => unwrapApi((await api.get<ApiResponse<MonitorDto>>(`${base(epicId)}/monitor`)).data)
export const useMonitor = (epicId: string, enabled = true) => useQuery({ queryKey: monitorKey(epicId), queryFn: () => readMonitor(epicId), enabled: enabled && Boolean(epicId) })
export const useCycles = (epicId: string, enabled = true) =>
    useQuery({ queryKey: cyclesKey(epicId), queryFn: async () => unwrapApi((await api.get<ApiResponse<CycleDto[]>>(`${base(epicId)}/cycles`)).data), enabled: enabled && Boolean(epicId) })

/** Ações do acompanhamento. Pausar, retomar e desativar aparecem na hora e voltam atrás se o servidor recusar. */
export function useMonitorActions(epicId: string) {
    const queryClient = useQueryClient()
    const key = monitorKey(epicId)
    const store = (monitor: MonitorDto) => {
        queryClient.setQueryData(key, monitor)
        void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY] })
    }
    const post = async (action: string, body: unknown = {}) => unwrapApi((await api.post<ApiResponse<MonitorDto>>(`${base(epicId)}/monitor/${action}`, body)).data)
    const failed = (message: string) => (error: unknown) => {
        toast.error(apiErrorMessage(error, message))
        void queryClient.invalidateQueries({ queryKey: key })
    }
    const optimistic = async (state: MonitorState) => {
        await queryClient.cancelQueries({ queryKey: key })
        const previous = queryClient.getQueryData<MonitorDto>(key)
        if (previous) queryClient.setQueryData<MonitorDto>(key, { ...previous, state, ...(state === "disabled" || state === "paused" ? { nextAt: null } : {}) })
        return { previous }
    }
    const revert = (message: string) => (error: unknown, _input: unknown, context: { previous?: MonitorDto } | undefined) => {
        if (context?.previous) queryClient.setQueryData(key, context.previous)
        failed(message)(error)
    }
    const save = useMutation({
        mutationFn: async (data: SaveMonitorData) => unwrapApi((await api.put<ApiResponse<MonitorDto>>(`${base(epicId)}/monitor`, data)).data),
        onSuccess: (monitor) => {
            store(monitor)
            toast.success("Acompanhamento salvo")
        },
        onError: failed("Não foi possível salvar o acompanhamento"),
    })
    const setPaused = useMutation({
        mutationFn: (paused: boolean) => post(paused ? "pause" : "resume"),
        onMutate: (paused: boolean) => optimistic(paused ? "paused" : "monitoring"),
        onSuccess: store,
        onError: revert("Não foi possível mudar o acompanhamento"),
    })
    const disable = useMutation({
        mutationFn: async () => unwrapApi((await api.delete<ApiResponse<MonitorDto>>(`${base(epicId)}/monitor`)).data),
        onMutate: () => optimistic("disabled"),
        onSuccess: store,
        onError: revert("Não foi possível desativar o acompanhamento"),
    })
    const authorize = useMutation({
        mutationFn: (billing: string) => post("authorize", { billing }),
        onSuccess: (monitor) => {
            store(monitor)
            toast.success("Cobrança autorizada")
        },
        onError: failed("Não foi possível autorizar a cobrança"),
    })
    const check = useMutation({ mutationFn: () => post("check"), onSuccess: store, onError: failed("Não foi possível conferir os dados") })
    return { save, setPaused, disable, authorize, check }
}

/** Relê o acompanhamento e os ciclos do épico; ao reconectar, o provider refaz as consultas ativas. */
export function useMonitorRealtime(epicId: string): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!epicId || !isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        const mine = (refresh: () => void) => (event: { epicId?: string | null } | undefined) => {
            if (!event?.epicId || event.epicId === epicId) refresh()
        }
        const monitor = () => void queryClient.invalidateQueries({ queryKey: monitorKey(epicId) })
        const cycles = () => void queryClient.invalidateQueries({ queryKey: cyclesKey(epicId) })
        const handlers = [
            [PROGNOSTIC_MONITOR_EVENT, mine(monitor)],
            [PROGNOSTIC_SETTINGS_EVENT, mine(monitor)],
            [PROGNOSTIC_PROPOSALS_EVENT, mine(cycles)],
            [PROGNOSTIC_RUN_EVENT, mine(() => (monitor(), cycles()))],
        ] as const
        for (const [event, handler] of handlers) channel.bind(event, handler)
        return () => {
            for (const [event, handler] of handlers) channel.unbind(event, handler)
            releaseChannel(name)
        }
    }, [epicId, queryClient])
}
