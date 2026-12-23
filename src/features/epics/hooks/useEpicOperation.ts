"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { ConvertEpicInput, CreateEpicInput } from "../schemas"
import type { ConversionPreviewDto, EpicOperationDto, SubIssuesDto } from "../types"
import { EPICS_QUERY_KEY, epicOperationKey, refreshEpics } from "./useEpics"

const POLL_MS = 1500

/** Andamento da criação ou da conversão. A consulta periódica cobre a falta do Pusher. */
export function useEpicOperation(key: string | null) {
    return useQuery({
        queryKey: epicOperationKey(key ?? ""),
        queryFn: async () => unwrapApi((await api.get<ApiResponse<EpicOperationDto>>(`/epics/operations/${key}`)).data),
        enabled: Boolean(key),
        refetchInterval: (query) => (query.state.data?.running ? POLL_MS : false),
        // Operação ainda não enviada (rascunho): não há o que repetir.
        retry: false,
    })
}

export type EpicOperationRequest = { kind: "create"; input: CreateEpicInput } | { kind: "convert"; input: ConvertEpicInput }

export function useEpicOperationMutations() {
    const queryClient = useQueryClient()
    const store = (operation: EpicOperationDto) => {
        queryClient.setQueryData(epicOperationKey(operation.key), operation)
        refreshEpics(queryClient)
    }
    const start = useMutation({
        mutationFn: async ({ kind, input }: EpicOperationRequest) => unwrapApi((await api.post<ApiResponse<EpicOperationDto>>(kind === "create" ? "/epics" : "/epics/conversion", input)).data),
        onSuccess: store,
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível começar")),
    })
    const resume = useMutation({
        mutationFn: async (key: string) => unwrapApi((await api.post<ApiResponse<EpicOperationDto>>(`/epics/operations/${key}`)).data),
        onSuccess: store,
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível continuar")),
    })
    return { start, resume }
}

/** Sub-issues de uma issue (`dono/nome#12`), para escolher na criação. */
export function useSubIssues(issue: string | null) {
    return useQuery({
        queryKey: [EPICS_QUERY_KEY, "sub-issues", issue],
        queryFn: async () => unwrapApi((await api.post<ApiResponse<SubIssuesDto>>("/epics/sub-issues", { issue })).data),
        enabled: issue !== null,
        retry: false,
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

/** Prévia da conversão (só leitura). */
export function useConversionPreview(taskId: string) {
    return useQuery({
        queryKey: [EPICS_QUERY_KEY, "conversion", taskId],
        queryFn: async () => unwrapApi((await api.post<ApiResponse<ConversionPreviewDto>>("/epics/conversion/preview", { taskId })).data),
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}
