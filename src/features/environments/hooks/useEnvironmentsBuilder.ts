"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { ENVIRONMENTS_QUERY_KEY } from "../constants"
import type { BuilderActionInput, BuildQueueReleaseInput, EnvironmentsBuilder } from "../schemas"
import type { BuilderResultDto, BuilderStatus, EnvironmentsBuilderDto } from "../types"

/**
 * Builder por servidor (OPE-242): sem `serverId`, o do Servidor do Opex (rota antiga, atalho); com ele, a rota do servidor.
 * Dentro do prefixo do módulo: o tempo real (`environments`) também invalida o builder.
 */
const baseOf = (serverId?: string | null) => (serverId ? `/environments/servers/${encodeURIComponent(serverId)}/builder` : "/environments/builder")
export const builderKeyOf = (serverId?: string | null) => [ENVIRONMENTS_QUERY_KEY, "builder", serverId ?? "opex"] as const
/** Chave do builder do Servidor do Opex (compatível com o uso de antes). */
export const builderKey = builderKeyOf(null)

/** Builder do buildx do servidor (estado, limites e uso), a cada 10 s como a lista dos ambientes. */
export const useEnvironmentsBuilder = (serverId?: string | null) =>
    useQuery({ queryKey: builderKeyOf(serverId), queryFn: async () => unwrapApi((await api.get<ApiResponse<EnvironmentsBuilderDto>>(baseOf(serverId))).data), refetchInterval: 10_000 })

export function useSaveEnvironmentsBuilder(serverId?: string | null) {
    const queryClient = useQueryClient()
    const key = builderKeyOf(serverId)
    return useMutation({
        mutationFn: async (input: EnvironmentsBuilder) => unwrapApi((await api.put<ApiResponse<BuilderResultDto>>(baseOf(serverId), input)).data),
        onSuccess: (result) => {
            queryClient.setQueryData(key, result.builder)
            toast.success(result.message)
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível salvar o builder")),
        onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
    })
}

/** "Liberar a fila" do build de um servidor remoto (OPE-242): só depois da confirmação do dono. */
export function useReleaseBuildQueue(serverId: string) {
    const queryClient = useQueryClient()
    const key = builderKeyOf(serverId)
    return useMutation({
        mutationFn: async (input: BuildQueueReleaseInput) => unwrapApi((await api.post<ApiResponse<BuilderResultDto>>(`${baseOf(serverId)}/queue`, input)).data),
        onSuccess: (result) => {
            queryClient.setQueryData(key, result.builder)
            toast.success(result.message)
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível liberar a fila do build")),
        onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
    })
}

/** Estado que a linha mostra na hora (otimista) enquanto a ação roda. */
const PENDING_STATUS: Partial<Record<BuilderActionInput["action"], BuilderStatus>> = { start: "running", stop: "stopped" }

/** Ações no builder. Levantar/Derrubar são otimistas e voltam ao estado anterior com toast na falha. */
export function useEnvironmentsBuilderAction(serverId?: string | null) {
    const queryClient = useQueryClient()
    const key = builderKeyOf(serverId)
    return useMutation({
        mutationFn: async (input: BuilderActionInput) => unwrapApi((await api.post<ApiResponse<BuilderResultDto>>(`${baseOf(serverId)}/actions`, input)).data),
        onMutate: async (input) => {
            const status = PENDING_STATUS[input.action]
            if (!status) return { previous: undefined }
            await queryClient.cancelQueries({ queryKey: key })
            const previous = queryClient.getQueryData<EnvironmentsBuilderDto>(key)
            if (previous) queryClient.setQueryData<EnvironmentsBuilderDto>(key, { ...previous, status, usage: status === "stopped" ? null : previous.usage })
            return { previous }
        },
        onSuccess: (result) => {
            queryClient.setQueryData(key, result.builder)
            toast.success(result.message)
        },
        onError: (error, _input, context) => {
            if (context?.previous) queryClient.setQueryData(key, context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível executar a ação no builder"))
        },
        onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
    })
}
