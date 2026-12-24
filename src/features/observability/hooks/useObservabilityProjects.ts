"use client"

import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { OBSERVABILITY_QUERY_KEY } from "../constants"
import type { CheckObservabilityProjectInput, CheckPart, CreateObservabilityProjectInput, UpdateObservabilityProjectInput } from "../project-schemas"
import type { ObservabilityProjectDetailDto, ObservabilitySourcesDto, ProjectCheckDto, ProjectMetricsDto } from "../types"

/** Cadastro dos projetos (OPE-283). O detalhe fica sob a chave do projeto, então o evento dele já o relê. */
const detailKey = (project: string) => [OBSERVABILITY_QUERY_KEY, project, "registration"] as const
const SOURCES_KEY = [OBSERVABILITY_QUERY_KEY, "sources"] as const

const read = async <T,>(url: string, params?: Record<string, string>) => unwrapApi((await api.get<ApiResponse<T>>(url, { params })).data)

export const useProjectRegistration = (project: string | null) =>
    useQuery({ queryKey: detailKey(project ?? ""), queryFn: () => read<ObservabilityProjectDetailDto>(`/observability/projects/${project}`), enabled: project !== null, retry: false })

/** Alvos, sites, ambientes e repositórios. Uma fonte fora do ar vem marcada, sem derrubar as outras. */
export const useObservabilitySources = () => useQuery({ queryKey: SOURCES_KEY, queryFn: () => read<ObservabilitySourcesDto>("/observability/sources"), staleTime: 30_000 })

const metricsQuery = (project: string) => ({ queryKey: [...SOURCES_KEY, project], queryFn: () => read<ProjectMetricsDto>("/observability/sources", { project }), staleTime: 60_000, retry: false })
export const useProjectMetrics = (project: string) => useQuery({ ...metricsQuery(project), enabled: project !== "" })
export const loadProjectMetrics = (queryClient: QueryClient, project: string) => queryClient.fetchQuery(metricsQuery(project))

/** O que uma fonte devolve com as escolhas atuais. `null` = as escolhas ainda não estão completas. */
export function useProjectCheck(part: CheckPart, input: Omit<CheckObservabilityProjectInput, "parts"> | null) {
    return useQuery({
        queryKey: [OBSERVABILITY_QUERY_KEY, "check", part, input],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<ProjectCheckDto>>("/observability/projects/check", { ...input, parts: [part] }, { signal })).data),
        enabled: input !== null,
        placeholderData: keepPreviousData,
        staleTime: 60_000,
        retry: false,
        refetchOnWindowFocus: false,
    })
}

function store(queryClient: QueryClient, project: ObservabilityProjectDetailDto) {
    queryClient.setQueryData(detailKey(project.id), project)
    void queryClient.invalidateQueries({ queryKey: [OBSERVABILITY_QUERY_KEY] })
}

export type ProjectChange = { create: CreateObservabilityProjectInput } | { id: string; update: UpdateObservabilityProjectInput }

export function useSaveProject() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (change: ProjectChange) => {
            const response = "create" in change ? await api.post<ApiResponse<ObservabilityProjectDetailDto>>("/observability/projects", change.create) : await api.put<ApiResponse<ObservabilityProjectDetailDto>>(`/observability/projects/${change.id}`, change.update)
            return unwrapApi(response.data)
        },
        onSuccess: (project, change) => {
            store(queryClient, project)
            toast.success("create" in change ? "Projeto cadastrado" : "Projeto salvo")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível salvar o projeto")),
    })
}

export function useArchiveProject(id: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async ({ archive, version }: { archive: boolean; version: number }) => unwrapApi((await api.post<ApiResponse<ObservabilityProjectDetailDto>>(`/observability/projects/${id}/${archive ? "archive" : "restore"}`, { version })).data),
        onSuccess: (project) => {
            store(queryClient, project)
            toast.success(project.archivedAt ? "Projeto arquivado" : "Projeto restaurado")
        },
        onError: (error) => {
            toast.error(apiErrorMessage(error, "Não foi possível alterar o projeto"))
            void queryClient.invalidateQueries({ queryKey: detailKey(id) })
        },
    })
}
