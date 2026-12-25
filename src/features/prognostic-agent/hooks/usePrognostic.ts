"use client"

import { useEffect } from "react"
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { appChannel } from "@/lib/pusher/channel-names"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import type { ApiResponse } from "@/lib/types/api"
import { OBSERVABILITY_UPDATED_EVENT, type ObservabilityPart } from "@/features/observability/constants"
import { isActiveStatus, PROGNOSTIC_HEALTH_EVENT, PROGNOSTIC_PROPOSALS_EVENT, PROGNOSTIC_QUERY_KEY, PROGNOSTIC_RUN_EVENT, PROGNOSTIC_SETTINGS_EVENT } from "../constants"
import type { RunListParams } from "../filters"
import type { PreviewRunInput, PrognosticSettings, StartRunInput } from "../schemas"
import type { DeliveryHealthDto, EngineStatusDto, EpicHealthDto, EpicSettingsDto, PreviewDto, PrognosticRunEvent, RunDetailDto, RunListDto, SettingsDto } from "../types"

/** Consultas, ações e tempo real do Agente Prognóstico (OPE-277). */

const key = (...parts: unknown[]) => [PROGNOSTIC_QUERY_KEY, ...parts] as const
const RUNS = key("runs")
const PREVIEW = key("preview")
const CHECK = key("check")
const SETTINGS = key("settings")
const runKey = (id: string) => key("run", id)
const healthKey = (epicId: string) => key("health", epicId)
const epicSettingsKey = (epicId: string) => key("epic-settings", epicId)

const BASE = "/prognostic-agent"
const get = async <T,>(path: string, params?: object) => unwrapApi((await api.get<ApiResponse<T>>(`${BASE}${path}`, params ? { params } : undefined)).data)
const post = async <T,>(path: string, body: unknown) => unwrapApi((await api.post<ApiResponse<T>>(`${BASE}${path}`, body)).data)
const put = async <T,>(path: string, body: unknown) => unwrapApi((await api.put<ApiResponse<T>>(`${BASE}${path}`, body)).data)

export function useRunPages(params: RunListParams) {
    return useInfiniteQuery({
        queryKey: [...RUNS, params],
        queryFn: ({ pageParam }) => get<RunListDto>("/runs", { ...params, page: pageParam }),
        initialPageParam: 1,
        getNextPageParam: ({ page, pageSize, total }) => (page * pageSize < total ? page + 1 : undefined),
    })
}

/** Com o Pusher fora do ar, a análise em andamento ainda avança na tela. */
const ACTIVE_REFETCH_MS = 10_000

export const useRun = (id: string) =>
    useQuery({ queryKey: runKey(id), queryFn: () => get<RunDetailDto>(`/runs/${id}`), refetchInterval: ({ state }) => (state.data && isActiveStatus(state.data.status) ? ACTIVE_REFETCH_MS : false) })

export const useEpicHealth = (epicId: string, enabled = true) => useQuery({ queryKey: healthKey(epicId), queryFn: () => get<EpicHealthDto[]>(`/epics/${epicId}/health`), enabled: enabled && Boolean(epicId) })

/** Aba Saúde de uma entrega; com o id da tarefa principal, o que as análises deixaram só no épico. */
export const useDeliveryHealth = (epicId: string, taskId: string, enabled = true) =>
    useQuery({ queryKey: key("delivery-health", epicId, taskId), queryFn: () => get<DeliveryHealthDto>(`/epics/${epicId}/health/${taskId}`), enabled })

/** Entregas, vínculos e configuração de uma nova análise; não usa IA nem grava. */
export const useRunPreview = (input: PreviewRunInput | null) => useQuery({ queryKey: [...PREVIEW, input], queryFn: () => post<PreviewDto>("/preview", input), enabled: input !== null, placeholderData: keepPreviousData, staleTime: 15_000 })

/** A configuração pode rodar agora? */
export const useEngineCheck = (settings: PrognosticSettings | null) => useQuery({ queryKey: [...CHECK, settings], queryFn: () => post<EngineStatusDto>("/check", settings), enabled: settings !== null, placeholderData: keepPreviousData, staleTime: 15_000 })

export const usePrognosticSettings = () => useQuery({ queryKey: SETTINGS, queryFn: () => get<SettingsDto>("/settings") })
export const useEpicSettings = (epicId: string) => useQuery({ queryKey: epicSettingsKey(epicId), queryFn: () => get<EpicSettingsDto>(`/epics/${epicId}/settings`), enabled: Boolean(epicId) })

export function useSaveSettings() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (settings: PrognosticSettings) => put<SettingsDto>("/settings", settings),
        onSuccess: (saved) => {
            queryClient.setQueryData(SETTINGS, saved)
            void queryClient.invalidateQueries({ queryKey: PREVIEW })
            void queryClient.invalidateQueries({ queryKey: key("epic-settings") })
            toast.success("Configuração do Agente Prognóstico salva")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível salvar a configuração")),
    })
}

export function useSaveEpicSettings(epicId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (settings: PrognosticSettings | null) => put<EpicSettingsDto>(`/epics/${epicId}/settings`, { settings }),
        onSuccess: (saved) => {
            queryClient.setQueryData(epicSettingsKey(epicId), saved)
            void queryClient.invalidateQueries({ queryKey: PREVIEW })
            toast.success(saved.override ? "Ajuste do épico salvo" : "O épico voltou a usar o padrão do agente")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível salvar o ajuste do épico")),
    })
}

/** A análise que já ocupa o épico, quando o servidor recusa o disparo por causa dela. */
export function conflictingRunId(error: unknown): string | null {
    const id = (error as { response?: { data?: { details?: { runId?: unknown } } } } | null)?.response?.data?.details?.runId
    return typeof id === "string" ? id : null
}

export function useStartRun() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: StartRunInput) => post<{ id: string }>("/runs", input),
        onSuccess: () => void queryClient.invalidateQueries({ queryKey: RUNS }),
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível iniciar a análise")),
    })
}

export function useCancelRun(id: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: () => post<RunDetailDto>(`/runs/${id}/cancel`, {}),
        onSuccess: (run) => {
            queryClient.setQueryData(runKey(id), run)
            void queryClient.invalidateQueries({ queryKey: RUNS })
            if (run.status === "cancelled") toast.success("Análise cancelada")
            else toast.info("A análise já tinha terminado")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível cancelar a análise")),
    })
}

export function useRetryRun(id: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (clickKey: string) => post<{ id: string }>(`/runs/${id}/retry`, { key: clickKey }),
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: RUNS })
            void queryClient.invalidateQueries({ queryKey: runKey(id) })
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível tentar de novo")),
    })
}

/** O que mostra propostas: o detalhe dela, o relatório e a aba Saúde. */
export function refreshProposals(queryClient: QueryClient): void {
    for (const part of ["proposal", "run", "delivery-health"]) void queryClient.invalidateQueries({ queryKey: key(part) })
}

/** Relê só o que cada aviso do servidor afeta; ao reconectar, o provider refaz as consultas ativas. */
export function usePrognosticRealtime(): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        const refresh = (...queryKey: unknown[]) => void queryClient.invalidateQueries({ queryKey: key(...queryKey) })
        const onRun = (event: PrognosticRunEvent | undefined) => {
            refresh("runs")
            refresh("preview")
            refresh("delivery-health")
            if (event?.id) refresh("run", event.id)
        }
        const onHealth = (event: { epicId?: string } | undefined) => {
            for (const part of ["health", "delivery-health"]) refresh(part, ...(event?.epicId ? [event.epicId] : []))
        }
        const onProposals = () => refreshProposals(queryClient)
        const onSettings = () => {
            for (const part of ["settings", "epic-settings", "preview", "check"]) refresh(part)
        }
        // Uma publicação nova ou outro projeto muda a situação das entregas sem nenhuma análise.
        const onObservability = (event: { part?: ObservabilityPart } | undefined) => {
            if (event?.part === "releases" || event?.part === "project") for (const part of ["health", "delivery-health"]) refresh(part)
        }
        channel.bind(PROGNOSTIC_RUN_EVENT, onRun)
        channel.bind(PROGNOSTIC_HEALTH_EVENT, onHealth)
        channel.bind(PROGNOSTIC_PROPOSALS_EVENT, onProposals)
        channel.bind(PROGNOSTIC_SETTINGS_EVENT, onSettings)
        channel.bind(OBSERVABILITY_UPDATED_EVENT, onObservability)
        return () => {
            channel.unbind(PROGNOSTIC_RUN_EVENT, onRun)
            channel.unbind(PROGNOSTIC_HEALTH_EVENT, onHealth)
            channel.unbind(PROGNOSTIC_PROPOSALS_EVENT, onProposals)
            channel.unbind(PROGNOSTIC_SETTINGS_EVENT, onSettings)
            channel.unbind(OBSERVABILITY_UPDATED_EVENT, onObservability)
            releaseChannel(name)
        }
    }, [queryClient])
}
