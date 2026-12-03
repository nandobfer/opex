"use client"

import { useEffect } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { appChannel } from "@/lib/pusher/channel-names"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import { ENVIRONMENT_SERVERS_EVENT, ENVIRONMENT_SERVERS_QUERY_KEY, ENVIRONMENTS_QUERY_KEY } from "../constants"
import type { EnvironmentServerInput, InspectKeyInput, ServerSecretField, ServerTestInput } from "../server-schemas"
import type { ConnectionTestDto, EnvironmentServerDto, KeyInspectDto } from "../types"

const base = "/environments/servers"
const SUBSCRIPTION_SUCCEEDED = "pusher:subscription_succeeded"
export const environmentServersKey = [ENVIRONMENT_SERVERS_QUERY_KEY, "list"] as const

/** Servidores dos ambientes (o Servidor do Opex primeiro), sem segredos. */
export const useEnvironmentServers = () => useQuery({ queryKey: environmentServersKey, queryFn: async () => unwrapApi((await api.get<ApiResponse<EnvironmentServerDto[]>>(base)).data) })

export function useSaveEnvironmentServer(id: string | null) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (input: EnvironmentServerInput) => unwrapApi((id ? await api.put<ApiResponse<EnvironmentServerDto>>(`${base}/${id}`, input) : await api.post<ApiResponse<EnvironmentServerDto>>(base, input)).data),
        onSuccess: (saved) => {
            queryClient.setQueryData<EnvironmentServerDto[]>(environmentServersKey, (list) => (list ? (list.some((item) => item.id === saved.id) ? list.map((item) => (item.id === saved.id ? saved : item)) : [...list, saved]) : list))
            void queryClient.invalidateQueries({ queryKey: [ENVIRONMENT_SERVERS_QUERY_KEY] })
            // A lista dos ambientes traz os servidores (OPE-242): todo servidor salvo ou criado a atualiza.
            void queryClient.invalidateQueries({ queryKey: [ENVIRONMENTS_QUERY_KEY] })
            toast.success(id ? "Servidor salvo" : "Servidor criado")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível salvar o servidor")),
    })
}

/** Remover: some da lista na hora; volta (animado) se o servidor recusar (padrão ou em uso, com a lista dos ambientes). */
export function useDeleteEnvironmentServer() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (id: string) => unwrapApi((await api.delete<ApiResponse<{ id: string }>>(`${base}/${id}`)).data),
        onMutate: async (id) => {
            await queryClient.cancelQueries({ queryKey: environmentServersKey })
            const previous = queryClient.getQueryData<EnvironmentServerDto[]>(environmentServersKey)
            if (previous) queryClient.setQueryData<EnvironmentServerDto[]>(environmentServersKey, previous.filter((item) => item.id !== id))
            return { previous }
        },
        onSuccess: () => toast.success("Servidor removido"),
        onError: (error, _id, context) => {
            if (context?.previous) queryClient.setQueryData(environmentServersKey, context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível remover o servidor"))
        },
        onSettled: () => void queryClient.invalidateQueries({ queryKey: environmentServersKey }),
    })
}

/** Testar conexão (o rascunho do formulário). Sem toast: o resultado aparece passo a passo na seção. */
export const useTestServerConnection = () =>
    useMutation({ mutationFn: async (input: ServerTestInput) => unwrapApi((await api.post<ApiResponse<ConnectionTestDto>>(`${base}/test`, input)).data) })

/** Tipo e impressão digital da chave pelo servidor (PEM) e a conferência da passphrase. */
export const useInspectPrivateKey = () => useMutation({ mutationFn: async (input: InspectKeyInput) => unwrapApi((await api.post<ApiResponse<KeyInspectDto>>(`${base}/inspect-key`, input)).data) })

/**
 * "Visualizar" de um segredo salvo: buscado na hora (auditado no servidor), devolvido a quem chamou e nunca
 * guardado no cache das consultas (a mutação é zerada logo depois).
 */
export function useRevealServerSecret(id: string | null) {
    const mutation = useMutation({ mutationFn: async (field: ServerSecretField) => unwrapApi((await api.post<ApiResponse<{ field: ServerSecretField; value: string }>>(`${base}/${id}/reveal`, { field })).data) })
    const { mutateAsync, reset } = mutation
    return async (field: ServerSecretField): Promise<string> => {
        try {
            return (await mutateAsync(field)).value
        } catch (error) {
            throw new Error(apiErrorMessage(error, "Não foi possível mostrar o valor salvo"))
        } finally {
            reset()
        }
    }
}

/** Recarrega os servidores quando o servidor avisa `{ id, action }` (e ao reconectar). */
export function useEnvironmentServersRealtime(): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        const handler = () => void queryClient.invalidateQueries({ queryKey: [ENVIRONMENT_SERVERS_QUERY_KEY] })
        channel.bind(ENVIRONMENT_SERVERS_EVENT, handler)
        // Reinscrito depois de uma queda: relê o que pode ter mudado enquanto o canal estava fora.
        channel.bind(SUBSCRIPTION_SUCCEEDED, handler)
        return () => {
            channel.unbind(ENVIRONMENT_SERVERS_EVENT, handler)
            channel.unbind(SUBSCRIPTION_SUCCEEDED, handler)
            releaseChannel(name)
        }
    }, [queryClient])
}
