"use client"

import { useEffect, useMemo } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { AxiosInstance } from "axios"
import { toast } from "sonner"
import { apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { clientChannel } from "@/lib/pusher/channel-names"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import { useClientePortal } from "@/features/orcamentos/portal/ClientePortalContext"
import { CLIENTE_QUERY_KEY } from "@/features/orcamentos/portal/hooks"
import { CLIENTE_ENVIRONMENTS_EVENT, PORTAL_ACTION_LABELS, type PortalEnvironmentAction } from "../constants"
import type { EnvironmentDeploysApi } from "../components/deploys-api"
import type { PortalDeployInfoDto, PortalDeploySummaryDto, PortalEnvironmentDto } from "../types"

/**
 * Ambientes no portal do cliente: lista (estado a cada 15 s), ações do admin, logs, deploys (OPE-265) e tempo real. Toda
 * consulta fica sob `portalEnvironmentsKey(clientId)`: o evento do canal do cliente invalida a lista, o histórico e o
 * deploy aberto de uma vez.
 */

export const portalEnvironmentsKey = (clientId: string) => [CLIENTE_QUERY_KEY, "environments", clientId] as const
export const portalEnvironmentsListKey = (clientId: string) => [...portalEnvironmentsKey(clientId), "list"] as const

/** Fonte do modal do deploy, do histórico e dos logs no portal (rotas de `/api/cliente/ambientes`, com o vínculo). */
export function portalDeploysApi(api: AxiosInstance, clientId: string): EnvironmentDeploysApi {
    const prefix = portalEnvironmentsKey(clientId)
    return {
        deployKey: (deployId) => [...prefix, "deploy", deployId],
        deploysKey: (environmentId) => [...prefix, "deploys", environmentId],
        getDeploy: async (deployId) => unwrapApi((await api.get<ApiResponse<PortalDeployInfoDto>>(`/cliente/ambientes/deploys/${encodeURIComponent(deployId)}`)).data),
        listDeploys: async (environmentId) => unwrapApi((await api.get<ApiResponse<PortalDeploySummaryDto[]>>(`/cliente/ambientes/${environmentId}/deploys`)).data),
        // O log ao vivo vai por `fetch` (sem o `x-client-id` do axios): o cliente vai na URL, para a pré-visualização do dono.
        eventsPath: (deployId) => `/api/cliente/ambientes/deploys/${encodeURIComponent(deployId)}/events?clientId=${encodeURIComponent(clientId)}`,
        readLogs: async (environmentId) => unwrapApi((await api.post<ApiResponse<{ output: string }>>(`/cliente/ambientes/${environmentId}/logs`)).data).output,
    }
}

/** A fonte do portal do cliente atual (estável enquanto o cliente não muda). */
export function usePortalDeploysApi(): EnvironmentDeploysApi {
    const { api, clientId } = useClientePortal()
    return useMemo(() => portalDeploysApi(api, clientId), [api, clientId])
}

/** Logs de um ambiente (qualquer usuário do cliente; recusa vira toast). */
export function usePortalEnvironmentLogs() {
    const { readLogs } = usePortalDeploysApi()
    return useMutation({
        mutationFn: ({ id }: { id: string }) => readLogs(id),
        onError: (error) => void toast.error(apiErrorMessage(error, "Não foi possível ler os logs do ambiente")),
    })
}

export function usePortalEnvironments() {
    const { api, clientId } = useClientePortal()
    return useQuery({
        queryKey: portalEnvironmentsListKey(clientId),
        queryFn: async () => unwrapApi((await api.get<ApiResponse<PortalEnvironmentDto[]>>("/cliente/ambientes")).data),
        refetchInterval: 15_000,
    })
}

/**
 * Implantar / levantar / reiniciar (admin do cliente). Resposta otimista no deploy (a linha passa a
 * "Implantando"), revertida com toast em caso de falha.
 */
export function usePortalEnvironmentAction() {
    const { api, clientId } = useClientePortal()
    const queryClient = useQueryClient()
    const key = portalEnvironmentsListKey(clientId)
    return useMutation({
        mutationFn: async ({ id, action }: { id: string; action: PortalEnvironmentAction }) => unwrapApi((await api.post<ApiResponse<{ started: boolean }>>(`/cliente/ambientes/${id}/actions`, { action })).data),
        onMutate: async ({ id, action }) => {
            await queryClient.cancelQueries({ queryKey: key })
            const previous = queryClient.getQueryData<PortalEnvironmentDto[]>(key)
            if (action === "deploy") queryClient.setQueryData<PortalEnvironmentDto[]>(key, (current) => current?.map((env) => (env.id === id ? { ...env, deploying: true } : env)))
            return { previous }
        },
        onError: (error, { action }, context) => {
            if (context?.previous) queryClient.setQueryData(key, context.previous)
            toast.error(apiErrorMessage(error, `Não foi possível ${PORTAL_ACTION_LABELS[action].toLowerCase()} o ambiente`))
        },
        onSuccess: (_result, { action }) => {
            toast.success(action === "deploy" ? "Deploy iniciado" : action === "up" ? "Ambiente levantado" : "Ambiente reiniciado")
        },
        onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
    })
}

/** Recarrega a lista quando o servidor avisa `{ id, change }` no canal do cliente. Nunca publica. */
export function usePortalEnvironmentsRealtime(): void {
    const { clientId } = useClientePortal()
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const name = clientChannel(clientId)
        const channel = acquireChannel(name)
        const handler = () => void queryClient.invalidateQueries({ queryKey: portalEnvironmentsKey(clientId) })
        channel.bind(CLIENTE_ENVIRONMENTS_EVENT, handler)
        return () => {
            channel.unbind(CLIENTE_ENVIRONMENTS_EVENT, handler)
            releaseChannel(name)
        }
    }, [clientId, queryClient])
}
