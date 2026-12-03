"use client"

import { useEffect } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { appChannel } from "@/lib/pusher/channel-names"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import { ENVIRONMENT_SERVERS_EVENT, ENVIRONMENT_SERVERS_QUERY_KEY, ENVIRONMENTS_EVENT, ENVIRONMENTS_QUERY_KEY } from "../constants"
import type { AdoptInput, ComposeServicesInput, EnvironmentActionInput, EnvironmentInput, LinkVolumesInput } from "../schemas"
import type { ComposeServicesDto, EnvironmentDeploySummaryDto, EnvironmentDto, EnvironmentEnvValuesDto, EnvironmentsListDto, RegistryStatusDto } from "../types"

const base = "/environments"
export const environmentsKey = [ENVIRONMENTS_QUERY_KEY, "list"] as const
const registryKey = [ENVIRONMENTS_QUERY_KEY, "registry"] as const

/** Lista com o estado dos serviços (CPU/RAM atualizados a cada 10 s). */
export const useEnvironments = () =>
    useQuery({ queryKey: environmentsKey, queryFn: async () => unwrapApi((await api.get<ApiResponse<EnvironmentsListDto>>(base)).data), refetchInterval: 10_000 })

/** Histórico de deploys de um ambiente (os 30 últimos, sem o log); o tempo real invalida pelo prefixo. */
export const useEnvironmentDeploys = (id: string | null) =>
    useQuery({
        queryKey: [ENVIRONMENTS_QUERY_KEY, "deploys", id] as const,
        enabled: id !== null,
        queryFn: async () => unwrapApi((await api.get<ApiResponse<EnvironmentDeploySummaryDto[]>>(`${base}/${id}/deploys`)).data),
        refetchInterval: 10_000,
    })

/**
 * Valores das variáveis extras para o formulário Editar: lidos a cada abertura e tirados do cache ao
 * fechar (são segredos; a reabertura nunca mostra os da vez anterior), sem novas tentativas silenciosas
 * (o erro bloqueia o Salvar e oferece tentar de novo).
 */
export function useEnvironmentEnvValues(id: string | null, open: boolean) {
    const queryClient = useQueryClient()
    // Fora do prefixo do módulo: o tempo real invalida `[ENVIRONMENTS_QUERY_KEY]` e não pode reler os valores no meio da edição.
    const queryKey = ["environment-env-values", id] as const
    useEffect(() => {
        if (!open) queryClient.removeQueries({ queryKey: ["environment-env-values"] })
    }, [open, queryClient])
    // Sair da página de edição (desmontar) também tira os valores do cache.
    useEffect(() => () => queryClient.removeQueries({ queryKey: ["environment-env-values"] }), [queryClient])
    return useQuery({
        queryKey,
        enabled: open && id !== null,
        gcTime: 0,
        staleTime: 0,
        retry: false,
        refetchOnWindowFocus: false,
        queryFn: async () => unwrapApi((await api.get<ApiResponse<EnvironmentEnvValuesDto>>(`${base}/${id}/env`)).data),
    })
}

export function useSaveEnvironment(id: string | null) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (input: EnvironmentInput) =>
            unwrapApi((id ? await api.put<ApiResponse<EnvironmentDto>>(`${base}/${id}`, input) : await api.post<ApiResponse<EnvironmentDto>>(base, input)).data),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: environmentsKey })
            toast.success(id ? "Ambiente salvo" : "Ambiente criado")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível salvar o ambiente")),
    })
}

/**
 * Leitura do compose da página Novo/Editar: serviços, limites e dados declarados no compose da origem. Sem
 * toast: a leitura é automática e o erro aparece na própria seção, com "Tentar novamente".
 */
export const useReadComposeServices = () =>
    useMutation({
        mutationFn: async (input: ComposeServicesInput) => unwrapApi((await api.post<ApiResponse<ComposeServicesDto>>(`${base}/compose-services`, input)).data),
    })

export function useAdoptProject() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (input: AdoptInput) => unwrapApi((await api.post<ApiResponse<EnvironmentDto>>(`${base}/adopt`, input)).data),
        onSuccess: (env) => {
            void queryClient.invalidateQueries({ queryKey: environmentsKey })
            toast.success(`Projeto adotado como "${env.name}"`)
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível adotar o projeto")),
    })
}

/** "Vincular volumes" (OPE-242): só depois da confirmação explícita do dono. */
export function useLinkEnvironmentVolumes(id: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (input: LinkVolumesInput) => unwrapApi((await api.post<ApiResponse<{ volumes: string[] }>>(`${base}/${id}/volumes/link`, input)).data),
        onSuccess: (result) => toast.success(`Volume(s) vinculado(s) ao ambiente: ${result.volumes.join(", ")}. Implante de novo.`),
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível vincular os volumes")),
        onSettled: () => void queryClient.invalidateQueries({ queryKey: [ENVIRONMENTS_QUERY_KEY] }),
    })
}

const PENDING_STATE: Partial<Record<EnvironmentActionInput["action"], string>> = { up: "starting", down: "stopping", restart: "restarting" }

/**
 * Ações do ambiente. Levantar/derrubar/reiniciar são otimistas (os serviços mostram o estado
 * pretendido) e voltam ao anterior com toast na falha; deploy/mover devolvem o id do deploy.
 */
export function useEnvironmentAction(id: string, options: { onOriginChoiceRequired?: () => void } = {}) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (input: EnvironmentActionInput) => unwrapApi((await api.post<ApiResponse<{ deployId: string | null; output: string | null }>>(`${base}/${id}/actions`, input)).data),
        onMutate: async (input) => {
            const state = PENDING_STATE[input.action]
            if (!state) return { previous: undefined }
            await queryClient.cancelQueries({ queryKey: environmentsKey })
            const previous = queryClient.getQueryData<EnvironmentsListDto>(environmentsKey)
            if (previous)
                queryClient.setQueryData<EnvironmentsListDto>(environmentsKey, {
                    ...previous,
                    items: previous.items.map((env) => (env.id === id ? { ...env, services: env.services.map((service) => ({ ...service, state })) } : env)),
                })
            return { previous }
        },
        onError: (error, _input, context) => {
            if (context?.previous) queryClient.setQueryData(environmentsKey, context.previous)
            // Mover entre servidores sem a escolha sobre a origem (OPE-242): a tela abre a pergunta em vez do toast.
            if (options.onOriginChoiceRequired && apiErrorCode(error) === ORIGIN_CHOICE_REQUIRED_CODE) {
                options.onOriginChoiceRequired()
                return
            }
            toast.error(apiErrorMessage(error, "Não foi possível executar a ação"))
        },
        onSettled: () => void queryClient.invalidateQueries({ queryKey: environmentsKey }),
    })
}

export const ORIGIN_CHOICE_REQUIRED_CODE = "ENVIRONMENT_ORIGIN_CHOICE_REQUIRED"

/** Apagar: some da lista na hora; volta (animado) se o servidor recusar. */
export function useDeleteEnvironment() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async ({ id, volumes }: { id: string; volumes: boolean }) => unwrapApi((await api.delete<ApiResponse<{ id: string }>>(`${base}/${id}${volumes ? "?volumes=1" : ""}`)).data),
        onMutate: async ({ id }) => {
            await queryClient.cancelQueries({ queryKey: environmentsKey })
            const previous = queryClient.getQueryData<EnvironmentsListDto>(environmentsKey)
            if (previous) queryClient.setQueryData<EnvironmentsListDto>(environmentsKey, { ...previous, items: previous.items.filter((env) => env.id !== id) })
            return { previous }
        },
        onSuccess: () => toast.success("Ambiente apagado"),
        onError: (error, _input, context) => {
            if (context?.previous) queryClient.setQueryData(environmentsKey, context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível apagar o ambiente"))
        },
        onSettled: () => void queryClient.invalidateQueries({ queryKey: environmentsKey }),
    })
}

export const useRegistryStatus = (enabled: boolean) =>
    useQuery({ queryKey: registryKey, enabled, queryFn: async () => unwrapApi((await api.get<ApiResponse<RegistryStatusDto>>(`${base}/registry`)).data) })

/** Recarrega a lista quando o servidor avisa `{ id, change }` (e ao reconectar). */
export function useEnvironmentsRealtime(): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        const handler = () => void queryClient.invalidateQueries({ queryKey: [ENVIRONMENTS_QUERY_KEY] })
        // Os servidores entram na lista (OPE-242): criar, salvar ou testar um servidor também relê a lista.
        const servers = () => {
            void queryClient.invalidateQueries({ queryKey: [ENVIRONMENTS_QUERY_KEY] })
            void queryClient.invalidateQueries({ queryKey: [ENVIRONMENT_SERVERS_QUERY_KEY] })
        }
        channel.bind(ENVIRONMENTS_EVENT, handler)
        channel.bind(ENVIRONMENT_SERVERS_EVENT, servers)
        return () => {
            channel.unbind(ENVIRONMENTS_EVENT, handler)
            channel.unbind(ENVIRONMENT_SERVERS_EVENT, servers)
            releaseChannel(name)
        }
    }, [queryClient])
}
