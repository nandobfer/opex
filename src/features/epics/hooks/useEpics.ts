"use client"

import { useEffect, useMemo } from "react"
import { useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import { appChannel } from "@/lib/pusher/channel-names"
import { patchTasksInCache, TASKS_QUERY_KEY } from "@/features/tasks/hooks/useTasks"
import { TASKS_UPDATED_EVENT } from "@/features/tasks/constants"
import { OBSERVABILITY_UPDATED_EVENT } from "@/features/observability/constants"
import type { ObservabilityUpdatedEvent } from "@/features/observability/types"
import { PROGNOSTIC_MONITOR_EVENT } from "@/features/prognostic-agent/monitor/constants"
import { EPIC_UPDATED_EVENT, EPICS_QUERY_KEY, TASK_DEPENDENCIES_UPDATED_EVENT } from "../constants"
import type { CloseEpicInput, ReconcileEpicInput, UpdateEpicInput } from "../schemas"
import type { EpicDetailDto, EpicListDto, EpicSummaryDto, EpicUpdatedEvent, TaskBlockDto, TaskDependenciesUpdatedEvent } from "../types"

/** Épicos: consultas, mutações e tempo real. */

export { EPICS_QUERY_KEY }
export const epicListKey = [EPICS_QUERY_KEY, "list"] as const
export const epicDetailKey = (id: string) => [EPICS_QUERY_KEY, "detail", id] as const
export const epicOperationKey = (key: string) => [EPICS_QUERY_KEY, "operation", key] as const
export const taskDependenciesKey = (taskId: string) => [EPICS_QUERY_KEY, "dependencies", taskId] as const

const NO_EPICS: EpicSummaryDto[] = []
const NO_BLOCKS: Record<string, TaskBlockDto[]> = {}
const NO_IDS: string[] = []

export function useEpicList(enabled = true) {
    const query = useQuery({
        queryKey: epicListKey,
        queryFn: async () => unwrapApi((await api.get<ApiResponse<EpicListDto>>("/epics")).data),
        enabled,
        staleTime: 30_000,
    })
    const epics = query.data?.epics ?? NO_EPICS
    const byId = useMemo(() => new Map(epics.map((epic) => [epic.id, epic])), [epics])
    const byColumn = useMemo(() => new Map(epics.flatMap((epic) => (epic.columnKey ? [[epic.columnKey, epic] as const] : []))), [epics])
    const availableIds = query.data?.available ?? NO_IDS
    const available = useMemo(() => new Set(availableIds), [availableIds])
    return { ...query, epics, byId, byColumn, available, blocks: query.data?.blocks ?? NO_BLOCKS }
}

export function useEpicDetail(id: string, enabled = true) {
    return useQuery({
        queryKey: epicDetailKey(id),
        queryFn: async () => unwrapApi((await api.get<ApiResponse<EpicDetailDto>>(`/epics/${id}`)).data),
        enabled,
    })
}

/** Recarrega épicos e dependências quando o servidor avisa; ao reconectar, o provider refaz as consultas ativas. */
export function useEpicsRealtime(): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        const onEpic = (event: EpicUpdatedEvent) => {
            void queryClient.invalidateQueries({ queryKey: epicListKey })
            void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY, "operation"] })
            if (event?.epicId) void queryClient.invalidateQueries({ queryKey: epicDetailKey(event.epicId) })
        }
        const onDependencies = (event: TaskDependenciesUpdatedEvent) => {
            void queryClient.invalidateQueries({ queryKey: epicListKey })
            void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY, "detail"] })
            for (const id of event?.taskIds ?? []) void queryClient.invalidateQueries({ queryKey: taskDependenciesKey(id) })
        }
        // Mover, arquivar ou excluir uma tarefa muda o progresso do épico dela.
        const onTasks = () => {
            void queryClient.invalidateQueries({ queryKey: epicListKey })
            void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY, "detail"] })
        }
        // O atalho da observabilidade depende do repositório cadastrado no projeto.
        const onObservability = (event: ObservabilityUpdatedEvent) => {
            if (event?.part === "project") void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY, "detail"] })
        }
        channel.bind(TASKS_UPDATED_EVENT, onTasks)
        channel.bind(OBSERVABILITY_UPDATED_EVENT, onObservability)
        channel.bind(EPIC_UPDATED_EVENT, onEpic)
        channel.bind(PROGNOSTIC_MONITOR_EVENT, onEpic)
        channel.bind(TASK_DEPENDENCIES_UPDATED_EVENT, onDependencies)
        return () => {
            channel.unbind(TASKS_UPDATED_EVENT, onTasks)
            channel.unbind(OBSERVABILITY_UPDATED_EVENT, onObservability)
            channel.unbind(EPIC_UPDATED_EVENT, onEpic)
            channel.unbind(PROGNOSTIC_MONITOR_EVENT, onEpic)
            channel.unbind(TASK_DEPENDENCIES_UPDATED_EVENT, onDependencies)
            releaseChannel(name)
        }
    }, [queryClient])
}

/** Vínculos mudaram: épicos, dependências, tarefas e colunas são relidos. */
export function refreshEpics(queryClient: QueryClient): void {
    void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY] })
    void queryClient.invalidateQueries({ queryKey: [TASKS_QUERY_KEY] })
}

type Snapshot = [QueryKey, unknown][]
const snapshotOf = (queryClient: QueryClient): Snapshot => [...queryClient.getQueriesData({ queryKey: [TASKS_QUERY_KEY] }), ...queryClient.getQueriesData({ queryKey: [EPICS_QUERY_KEY] })]
const restore = (queryClient: QueryClient, snapshot: Snapshot | undefined) => {
    for (const [key, data] of snapshot ?? []) queryClient.setQueryData(key, data)
}

export interface LinkChildrenVariables {
    epicId: string
    taskIds: string[]
    transfer?: boolean
    /** Épico de cada tarefa quando a pessoa confirmou; o servidor recusa se mudou. */
    origins?: Record<string, string | null>
    success?: string
}

interface LinkResult {
    linked: string[]
    transferred: string[]
    activeBlocked: string[]
}

export function useEpicChildrenMutations() {
    const queryClient = useQueryClient()
    const optimistic = async (taskIds: string[], epicId: string | null): Promise<Snapshot> => {
        await queryClient.cancelQueries({ queryKey: [TASKS_QUERY_KEY] })
        const snapshot = snapshotOf(queryClient)
        patchTasksInCache(queryClient, new Map(taskIds.map((id) => [id, { epicId }])))
        return snapshot
    }

    const link = useMutation<LinkResult, unknown, LinkChildrenVariables, Snapshot>({
        mutationFn: async ({ epicId, taskIds, transfer, origins }) => unwrapApi((await api.post<ApiResponse<LinkResult>>(`/epics/${epicId}/children`, { taskIds, transfer, origins })).data),
        onMutate: ({ epicId, taskIds }) => optimistic(taskIds, epicId),
        onError: (error, _variables, snapshot) => {
            restore(queryClient, snapshot)
            toast.error(apiErrorMessage(error, "Não foi possível vincular ao épico"))
        },
        onSuccess: (result, { success }) => {
            toast.success(success ?? (result.linked.length + result.transferred.length === 1 ? "Tarefa vinculada ao épico" : "Tarefas vinculadas ao épico"))
            if (result.activeBlocked.length) toast.warning("Há mesa aberta em tarefa com pré-requisito pendente. Ela não foi interrompida.")
        },
        onSettled: () => refreshEpics(queryClient),
    })

    const unlink = useMutation<{ unlinked: string[] }, unknown, { epicId: string; taskIds: string[] }, Snapshot>({
        mutationFn: async ({ epicId, taskIds }) => unwrapApi((await api.delete<ApiResponse<{ unlinked: string[] }>>(`/epics/${epicId}/children`, { data: { taskIds } })).data),
        onMutate: async ({ epicId, taskIds }) => {
            const snapshot = await optimistic(taskIds, null)
            queryClient.setQueryData<EpicDetailDto>(epicDetailKey(epicId), (data) => (data ? { ...data, children: data.children.filter((child) => !taskIds.includes(child.task.id)) } : data))
            return snapshot
        },
        onError: (error, _variables, snapshot) => {
            restore(queryClient, snapshot)
            toast.error(apiErrorMessage(error, "Não foi possível desvincular"))
        },
        onSuccess: (result) => toast.success(result.unlinked.length === 1 ? "Tarefa desvinculada do épico" : "Tarefas desvinculadas do épico"),
        onSettled: () => refreshEpics(queryClient),
    })

    const reorder = useMutation<EpicDetailDto, unknown, { epicId: string; order: string[] }, Snapshot>({
        mutationFn: async ({ epicId, order }) => unwrapApi((await api.put<ApiResponse<EpicDetailDto>>(`/epics/${epicId}/children`, { order })).data),
        onMutate: async ({ epicId, order }) => {
            await queryClient.cancelQueries({ queryKey: epicDetailKey(epicId) })
            const snapshot = snapshotOf(queryClient)
            const position = new Map(order.map((id, index) => [id, index]))
            queryClient.setQueryData<EpicDetailDto>(epicDetailKey(epicId), (data) =>
                data ? { ...data, children: [...data.children].sort((a, b) => (position.get(a.task.id) ?? data.children.length) - (position.get(b.task.id) ?? data.children.length)) } : data,
            )
            return snapshot
        },
        onError: (error, _variables, snapshot) => {
            restore(queryClient, snapshot)
            toast.error(apiErrorMessage(error, "Não foi possível reordenar"))
        },
        onSettled: (_data, _error, { epicId }) => void queryClient.invalidateQueries({ queryKey: epicDetailKey(epicId) }),
    })

    return { link, unlink, reorder }
}

/** Ações do épico inteiro. O servidor devolve o detalhe atualizado, que entra direto no cache. */
export function useEpicMutations(epicId: string) {
    const queryClient = useQueryClient()
    const onDone = (success: string) => (detail: EpicDetailDto) => {
        queryClient.setQueryData(epicDetailKey(epicId), detail)
        toast.success(success)
    }
    const onSettled = () => refreshEpics(queryClient)
    const onError = (fallback: string) => (error: unknown) => void toast.error(apiErrorMessage(error, fallback))
    const post = async (action: string, body?: unknown) => unwrapApi((await api.post<ApiResponse<EpicDetailDto>>(`/epics/${epicId}/${action}`, body)).data)

    const update = useMutation({
        mutationFn: async (input: UpdateEpicInput) => unwrapApi((await api.patch<ApiResponse<EpicDetailDto>>(`/epics/${epicId}`, input)).data),
        onSuccess: onDone("Épico atualizado"),
        onError: onError("Não foi possível salvar o épico"),
        onSettled,
    })
    const conclude = useMutation({ mutationFn: (input: CloseEpicInput) => post("conclude", input), onSuccess: onDone("Épico concluído"), onError: onError("Não foi possível concluir o épico"), onSettled })
    const archive = useMutation({ mutationFn: (input: CloseEpicInput) => post("archive", input), onSuccess: onDone("Épico arquivado"), onError: onError("Não foi possível arquivar o épico"), onSettled })
    const reopen = useMutation({ mutationFn: (reason: string | undefined) => post("reopen", reason ? { reason } : {}), onSuccess: onDone("Desenvolvimento retomado"), onError: onError("Não foi possível reabrir o épico"), onSettled })
    const reconcile = useMutation({ mutationFn: (input: ReconcileEpicInput) => post("reconcile", input), onSuccess: onDone("Divergência resolvida"), onError: onError("Não foi possível reconciliar"), onSettled })
    const sync = useMutation({
        mutationFn: () => post("sync"),
        onSuccess: (detail) => {
            queryClient.setQueryData(epicDetailKey(epicId), detail)
            if (detail.checkError) toast.error(`Não foi possível comparar com o GitHub: ${detail.checkError}`)
            else if (detail.divergences.length) toast.warning("Há divergências com o GitHub para decidir")
            else if (detail.sync === "error") toast.error("Alguns vínculos não foram enviados ao GitHub")
            else toast.success("Épico conferido com o GitHub")
        },
        onError: onError("Não foi possível sincronizar"),
        onSettled,
    })
    const importIssues = useMutation({
        mutationFn: async (input: { issues: string[]; transfer?: boolean }) => unwrapApi((await api.post<ApiResponse<{ imported: string[]; errors: { issue: string; error: string }[] }>>(`/epics/${epicId}/import`, input)).data),
        onSuccess: (result) => {
            for (const item of result.errors) toast.error(`${item.issue}: ${item.error}`)
            if (!result.errors.length) toast.success("Issues trazidas para o épico")
        },
        onError: onError("Não foi possível importar"),
        onSettled,
    })
    return { update, conclude, archive, reopen, reconcile, sync, importIssues }
}
