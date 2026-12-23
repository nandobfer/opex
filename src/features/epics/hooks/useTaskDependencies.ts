"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { TaskDependenciesDto } from "../types"
import { EPICS_QUERY_KEY, epicListKey, taskDependenciesKey } from "./useEpics"

export function useTaskDependencies(taskId: string, enabled = true) {
    return useQuery({
        queryKey: taskDependenciesKey(taskId),
        queryFn: async () => unwrapApi((await api.get<ApiResponse<TaskDependenciesDto>>(`/tasks/${taskId}/dependencies`)).data),
        enabled,
    })
}

export function useTaskDependencyMutations(taskId: string) {
    const queryClient = useQueryClient()
    const path = `/tasks/${taskId}/dependencies`
    const key = taskDependenciesKey(taskId)
    const store = (data: TaskDependenciesDto) => queryClient.setQueryData(key, data)
    const onSettled = () => {
        void queryClient.invalidateQueries({ queryKey: epicListKey })
        void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY, "detail"] })
        void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY, "dependencies"] })
    }

    const set = useMutation<TaskDependenciesDto, unknown, string[], TaskDependenciesDto | undefined>({
        mutationFn: async (blockers) => unwrapApi((await api.put<ApiResponse<TaskDependenciesDto>>(path, { blockers })).data),
        onMutate: async (blockers) => {
            await queryClient.cancelQueries({ queryKey: key })
            const previous = queryClient.getQueryData<TaskDependenciesDto>(key)
            // A remoção aparece na hora; a inclusão depende da conferência do servidor (ciclo, prova).
            if (previous) store({ ...previous, blockers: previous.blockers.filter((item) => blockers.includes(item.blockerKey)) })
            return previous
        },
        onError: (error, _blockers, previous) => {
            if (previous) store(previous)
            toast.error(apiErrorMessage(error, "Não foi possível salvar as dependências"))
        },
        onSuccess: (data) => {
            store(data)
            toast.success("Dependências atualizadas")
            if (data.blocked && data.workbenchActive) toast.warning("A mesa desta tarefa já está aberta e não foi interrompida, mas há pré-requisito pendente.")
        },
        onSettled,
    })

    const setException = useMutation({
        mutationFn: async ({ dependencyId, reason }: { dependencyId: string; reason: string | null }) => {
            const url = `${path}/${dependencyId}/exception`
            return unwrapApi((await (reason === null ? api.delete<ApiResponse<TaskDependenciesDto>>(url) : api.put<ApiResponse<TaskDependenciesDto>>(url, { reason }))).data)
        },
        onSuccess: (data, { reason }) => {
            store(data)
            toast.success(reason === null ? "Exceção desfeita" : "Dependência liberada com exceção")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível alterar a exceção")),
        onSettled,
    })

    const check = useMutation({
        mutationFn: async () => unwrapApi((await api.post<ApiResponse<TaskDependenciesDto>>(`${path}/sync`)).data),
        onSuccess: (data) => {
            store(data)
            toast.success(data.blockers.every((item) => item.satisfied) ? "Todos os pré-requisitos foram entregues" : "Entregas conferidas no GitHub")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível verificar no GitHub")),
        onSettled,
    })

    return { set, setException, check }
}
