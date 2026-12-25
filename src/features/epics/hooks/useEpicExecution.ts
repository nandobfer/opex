"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import { appChannel } from "@/lib/pusher/channel-names"
import { epicGraphPath, EPICS_QUERY_KEY } from "../constants"
import { EPIC_EXECUTION_UPDATED_EVENT } from "../execution/constants"
import type { EpicTaskExecutionAction, UpdateEpicExecutionInput } from "../execution/schemas"
import type { EpicExecutionDto, EpicExecutionEvent } from "../execution/types"
import type { EpicGraphDto } from "../graph/types"
import { refreshEpics } from "./useEpics"

/** Execução do épico: leitura, comandos e avisos. A releitura por evento fica em `useEpicGraphRealtime`. */

export const epicExecutionKey = (id: string) => [EPICS_QUERY_KEY, "execution", id] as const

const readExecution = async (id: string) => unwrapApi((await api.get<ApiResponse<EpicExecutionDto>>(`/epics/${id}/execution`)).data)

export function useEpicExecution(id: string, enabled = true) {
    return useQuery({ queryKey: epicExecutionKey(id), queryFn: () => readExecution(id), enabled, staleTime: 15_000 })
}

export function useEpicExecutionMutations(epicId: string) {
    const queryClient = useQueryClient()
    const key = epicExecutionKey(epicId)
    const save = (execution: EpicExecutionDto) => queryClient.setQueryData(key, execution)
    const post = async (action: string, body?: unknown) => unwrapApi((await api.post<ApiResponse<EpicExecutionDto>>(`/epics/${epicId}/execution/${action}`, body ?? {})).data)
    const onSettled = () => refreshEpics(queryClient)
    /** Mostra a mudança na hora; `undo` devolve o que estava antes. */
    const optimistic = async (change: Partial<EpicExecutionDto>) => {
        await queryClient.cancelQueries({ queryKey: key })
        const before = queryClient.getQueryData<EpicExecutionDto>(key)
        if (before) save({ ...before, ...change })
        return before
    }
    const failed = (fallback: string) => (error: unknown, _input: unknown, before: EpicExecutionDto | undefined) => {
        if (before) save(before)
        toast.error(apiErrorMessage(error, fallback))
    }

    const configure = useMutation<EpicExecutionDto, unknown, UpdateEpicExecutionInput, EpicExecutionDto | undefined>({
        mutationFn: async (input) => unwrapApi((await api.patch<ApiResponse<EpicExecutionDto>>(`/epics/${epicId}/execution`, input)).data),
        onMutate: (input) => {
            const running = queryClient.getQueryData<EpicExecutionDto>(key)?.state === "running"
            return optimistic({ ...(Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as Partial<EpicExecutionDto>), ...(running && input.mode && input.mode !== "automatic" ? { state: "paused" as const } : {}) })
        },
        onSuccess: (execution) => {
            save(execution)
            toast.success("Execução do épico atualizada")
        },
        onError: failed("Não foi possível salvar a execução"),
        onSettled,
    })
    const pause = useMutation<EpicExecutionDto, unknown, string | null, EpicExecutionDto | undefined>({
        mutationFn: (reason) => post("pause", reason ? { reason } : {}),
        onMutate: (reason) => optimistic({ state: "paused", reason }),
        onSuccess: (execution) => {
            save(execution)
            toast.success("Épico pausado: as mesas em andamento continuam")
        },
        onError: failed("Não foi possível pausar o épico"),
        onSettled,
    })
    // Iniciar e retomar esperam o servidor: a tela não anuncia mesas que ainda não foram encaminhadas.
    const resume = useMutation<EpicExecutionDto, unknown, void>({
        mutationFn: () => post("resume"),
        onSuccess: (execution) => {
            save(execution)
            toast.success("Execução retomada")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível retomar o épico")),
        onSettled,
    })
    const start = useMutation<EpicExecutionDto, unknown, void>({
        mutationFn: () => post("start"),
        onSuccess: (execution) => {
            save(execution)
            toast.success("Épico em execução")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível iniciar o épico")),
        onSettled,
    })
    const startTasks = useMutation<EpicExecutionDto, unknown, string[]>({
        mutationFn: (taskIds) => post("selection", { taskIds }),
        onSuccess: (execution, taskIds) => {
            save(execution)
            toast.success(taskIds.length === 1 ? "Entrega encaminhada: a mesa abre quando houver vaga" : `${taskIds.length} entregas encaminhadas: as mesas abrem conforme as vagas`)
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível iniciar as entregas")),
        onSettled,
    })
    const changeTask = useMutation<EpicExecutionDto, unknown, { taskId: string; action: EpicTaskExecutionAction }>({
        mutationFn: ({ taskId, action }) => post(`tasks/${taskId}`, { action }),
        onSuccess: (execution, { action }) => {
            save(execution)
            toast.success(action === "release" ? "Tarefa liberada para o automático" : action === "return" ? "Tarefa devolvida à automação" : "Nova tentativa de abrir a mesa")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível alterar a tarefa")),
        onSettled,
    })
    return { configure, pause, resume, start, startTasks, changeTask }
}

export interface ExecutionToast {
    kind: "success" | "info" | "error"
    message: string
    action: string
    /** Entrega em que o aviso abre o grafo; `null` = o épico. */
    taskCode: string | null
}

/** Aviso de liberação, falha ou término; os outros eventos só atualizam a tela. */
export function executionToast(kind: EpicExecutionEvent["kind"], graph: Pick<EpicGraphDto, "epic" | "nodes">, execution: Pick<EpicExecutionDto, "eligible" | "tasks">): ExecutionToast | null {
    const { code } = graph.epic
    const codeOf = (id: string | undefined) => graph.nodes.find((node) => node.task?.id === id)?.label ?? null
    if (kind === "completed") return { kind: "success", message: `${code}: todas as entregas terminaram`, action: "Ver épico", taskCode: null }
    if (kind === "failed") {
        const taskCode = codeOf(execution.tasks.find((task) => task.ineligible === "failed")?.taskId)
        return { kind: "error", message: `${code}: ${taskCode ? `a mesa de ${taskCode} não abriu` : "uma mesa não abriu"}`, action: "Ver entrega", taskCode }
    }
    if (kind !== "released" || !execution.eligible.length) return null
    const taskCode = codeOf(execution.eligible[0])
    const others = execution.eligible.length - 1
    return { kind: "info", message: `${code}: ${taskCode ?? "uma entrega"}${others ? ` e mais ${others} já podem` : " já pode"} começar`, action: "Ver entrega", taskCode }
}

const NOTIFIED: ReadonlySet<EpicExecutionEvent["kind"]> = new Set(["released", "failed", "completed"])

async function readForToast(queryClient: QueryClient, epicId: string) {
    const [graph, execution] = await Promise.all([
        queryClient.fetchQuery({ queryKey: [EPICS_QUERY_KEY, "graph", epicId], queryFn: async () => unwrapApi((await api.get<ApiResponse<EpicGraphDto>>(`/epics/${epicId}/graph`)).data) }),
        queryClient.fetchQuery({ queryKey: epicExecutionKey(epicId), queryFn: () => readExecution(epicId) }),
    ])
    return { graph, execution }
}

/** Aviso em qualquer tela (montado no `AppLayoutShell`), com link para a entrega no grafo. */
export function useEpicExecutionToasts(): void {
    const router = useRouter()
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        const seen = new Set<string>()
        const handler = async (event: EpicExecutionEvent) => {
            if (!event?.epicId || !NOTIFIED.has(event.kind)) return
            // O servidor repete o aviso que não conseguiu dar por entregue.
            if (event.key && seen.has(event.key)) return
            if (event.key) seen.add(event.key)
            // Sem a leitura não há o que dizer com precisão; a tela do épico mostra o estado de qualquer forma.
            const data = await readForToast(queryClient, event.epicId).catch(() => null)
            // Não apareceu: a repetição ainda vale.
            if (!data && event.key) seen.delete(event.key)
            const notice = data && executionToast(event.kind, data.graph, data.execution)
            if (!data || !notice) return
            const href = epicGraphPath(data.graph.epic, notice.taskCode ? { task: notice.taskCode } : undefined)
            toast[notice.kind](notice.message, { id: `epic-execution-${event.epicId}-${event.kind}`, action: { label: notice.action, onClick: () => router.push(href) } })
        }
        channel.bind(EPIC_EXECUTION_UPDATED_EVENT, handler)
        return () => {
            channel.unbind(EPIC_EXECUTION_UPDATED_EVENT, handler)
            releaseChannel(name)
        }
    }, [queryClient, router])
}
