"use client"

import { useCallback, useEffect, useRef } from "react"
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { appChannel } from "@/lib/pusher/channel-names"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import { TASKS_UPDATED_EVENT } from "@/features/tasks/constants"
import { AGENTIC_UPDATED_EVENT, WORKBENCH_MODEL_ROLE_LABELS } from "../constants"
import type { DockerBuildersDto } from "../docker-builders"
import { isOtherWorkbenchQuery, workbenchEventTarget } from "../realtime-invalidation"
import { dropTimelineCache } from "../timeline-cache"
import { optimisticModelChoice, type WorkbenchAction } from "../logic"
import type { AgenticSettings, CentralConfig, CreateCentralInput, FormReplyInput, PermissionReplyInput, SetWorkbenchStageInput, StartWorkbenchModelsInput, WorkbenchModelInput } from "../schemas"
import type { AgenticSettingsDto, CentralDto, CentralTestOutcome, InProgressWorkbenchDto, PrWatchScheduleDto, QueueItemDto, RefineWorkbenchResultDto, WorkbenchDto, WorkbenchSummaryDto } from "../types"

/** Consultas e mutações do desenvolvimento agêntico. */

export const AGENTIC_QUERY_KEY = "agentic"
export const agenticKey = (...parts: unknown[]) => [AGENTIC_QUERY_KEY, ...parts] as const
const get = async <T,>(path: string) => unwrapApi((await api.get<ApiResponse<T>>(path)).data)

export const useAgenticSettings = () => useQuery({ queryKey: agenticKey("settings"), queryFn: () => get<AgenticSettingsDto>("/agentic/settings") })

export function useSaveAgenticSettings() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (input: AgenticSettings) => unwrapApi((await api.put<ApiResponse<AgenticSettingsDto>>("/agentic/settings", input)).data),
        onSuccess: (saved) => {
            queryClient.setQueryData(agenticKey("settings"), saved)
            toast.success("Configuração do desenvolvimento agêntico salva")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível salvar a configuração")),
    })
}

export const useCentrals = (enabled = true) => useQuery({ queryKey: agenticKey("centrals"), queryFn: () => get<CentralDto[]>("/agentic/centrals"), enabled })

export const useCentral = (id: string) => useQuery({ queryKey: agenticKey("central", id), queryFn: () => get<CentralDto>(`/agentic/centrals/${id}`) })

export function useCreateCentral() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (input: CreateCentralInput) => unwrapApi((await api.post<ApiResponse<CentralDto>>("/agentic/centrals", input)).data),
        onSuccess: (central) => {
            void queryClient.invalidateQueries({ queryKey: agenticKey("centrals") })
            toast.success(`Central de ${central.projectName} criada`)
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível criar a central")),
    })
}

export function useUpdateCentral(id: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (config: CentralConfig) => unwrapApi((await api.put<ApiResponse<CentralDto>>(`/agentic/centrals/${id}`, config)).data),
        onSuccess: (central) => {
            queryClient.setQueryData(agenticKey("central", id), central)
            void queryClient.invalidateQueries({ queryKey: agenticKey("centrals") })
            toast.success("Central salva")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível salvar a central")),
    })
}

export function useDeleteCentral() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (id: string) => unwrapApi((await api.delete<ApiResponse<{ deleted: boolean }>>(`/agentic/centrals/${id}`)).data),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: agenticKey("centrals") })
            toast.success("Central excluída")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível excluir a central")),
    })
}

/** Builders do Docker da máquina do OpenCode (aba Ambiente); só consulta de novo ao pedir. */
export const useDockerBuilders = (centralId: string) =>
    useQuery({ queryKey: agenticKey("docker-builders", centralId), queryFn: () => get<DockerBuildersDto>(`/agentic/centrals/${centralId}/docker-builders`), staleTime: 5 * 60_000, retry: false })

export function useTestCentral(id: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async () => unwrapApi((await api.post<ApiResponse<CentralTestOutcome>>(`/agentic/centrals/${id}/test`)).data),
        onSuccess: (result) => {
            void queryClient.invalidateQueries({ queryKey: agenticKey("central", id) })
            if (result.ok) toast.success(result.message)
            else toast.error(result.message)
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível testar a central")),
    })
}

export const useCentralWorkbenches = (centralId: string | null) =>
    useQuery({ queryKey: agenticKey("workbenches", centralId), queryFn: () => get<WorkbenchSummaryDto[]>(`/agentic/centrals/${centralId}/workbenches`), enabled: Boolean(centralId) })

/** Fila da central: tarefas na coluna da fila ainda sem mesa, na ordem do kanban. */
export const useCentralQueue = (centralId: string | null) =>
    useQuery({ queryKey: agenticKey("queue", centralId), queryFn: () => get<QueueItemDto[]>(`/agentic/centrals/${centralId}/queue`), enabled: Boolean(centralId) })

/**
 * Mesas e fila de várias centrais ("Todos os projetos" na Central de desenvolvimento), juntadas numa
 * lista só. Usa as mesmas chaves de `useCentralWorkbenches`/`useCentralQueue` (cache e tempo real).
 */
export function useCentralsTaskState(centralIds: readonly string[]): { workbenches: WorkbenchSummaryDto[]; queue: QueueItemDto[] } {
    const workbenches = useQueries({
        queries: centralIds.map((id) => ({ queryKey: agenticKey("workbenches", id), queryFn: () => get<WorkbenchSummaryDto[]>(`/agentic/centrals/${id}/workbenches`) })),
        combine: flattenResults<WorkbenchSummaryDto>,
    })
    const queue = useQueries({
        queries: centralIds.map((id) => ({ queryKey: agenticKey("queue", id), queryFn: () => get<QueueItemDto[]>(`/agentic/centrals/${id}/queue`) })),
        combine: flattenResults<QueueItemDto>,
    })
    return { workbenches, queue }
}

// Fora do componente: com referência estável, o TanStack Query só recalcula o `combine` quando os dados mudam.
function flattenResults<T>(results: readonly { data?: T[] }[]): T[] {
    return results.flatMap((result) => result.data ?? [])
}

/** Mesas em andamento (executando ou aguardando ação humana) — lista "Trabalhos em andamento". */
export const useWorkbenchesInProgress = (enabled = true) =>
    useQuery({ queryKey: agenticKey("workbenches", "in-progress"), queryFn: () => get<InProgressWorkbenchDto[]>("/agentic/workbenches/in-progress"), enabled, staleTime: 15_000 })

/** Agendamento do acompanhamento do PR (contagem até a próxima verificação na mesa em PR aberto). */
export const usePrWatchSchedule = (enabled: boolean) =>
    useQuery({ queryKey: agenticKey("pr-watch"), queryFn: () => get<PrWatchScheduleDto>("/agentic/pr-watch"), enabled, refetchInterval: enabled ? 30_000 : false })

const workbenchByTaskQuery = (taskId: string | null) => ({ queryKey: agenticKey("workbench", taskId), queryFn: () => get<WorkbenchDto | null>(`/agentic/workbenches/by-task/${taskId}`) })

export const useWorkbenchByTask = (taskId: string | null) => useQuery({ ...workbenchByTaskQuery(taskId), enabled: Boolean(taskId) })

/** Atraso da pré-busca ao passar o mouse numa tarefa (só quem para em cima busca). */
export const PREFETCH_WORKBENCH_DELAY_MS = 120

/**
 * Pré-busca da mesa de uma tarefa (OPE-188): `schedule` ao passar o mouse (com atraso) ou focar a linha;
 * `cancel` ao sair. Respeita o `staleTime` (mesa fresca no cache não é buscada de novo).
 */
export function usePrefetchWorkbench() {
    const queryClient = useQueryClient()
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const cancel = useCallback(() => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = null
    }, [])
    const prefetch = useCallback((taskId: string) => void queryClient.prefetchQuery(workbenchByTaskQuery(taskId)), [queryClient])
    const schedule = useCallback(
        (taskId: string) => {
            cancel()
            timer.current = setTimeout(() => prefetch(taskId), PREFETCH_WORKBENCH_DELAY_MS)
        },
        [cancel, prefetch],
    )
    useEffect(() => cancel, [cancel])
    return { schedule, prefetch, cancel }
}

function useSetWorkbench() {
    const queryClient = useQueryClient()
    return (workbench: WorkbenchDto) => {
        queryClient.setQueryData(agenticKey("workbench", workbench.taskId), workbench)
        void queryClient.invalidateQueries({ queryKey: agenticKey("workbenches", workbench.centralId) })
    }
}

export function useStartWorkbench() {
    const setWorkbench = useSetWorkbench()
    return useMutation({
        mutationFn: async (input: { centralId: string; taskId: string; text?: string; fileIds?: string[]; modelOverrides?: StartWorkbenchModelsInput }) => unwrapApi((await api.post<ApiResponse<WorkbenchDto>>("/agentic/workbenches", input)).data),
        onSuccess: (workbench) => {
            setWorkbench(workbench)
            toast.success("Mesa aberta: o planejamento começou")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível abrir a mesa")),
    })
}

/**
 * "Refinar tarefa" na tela inicial (OPE-137): abre a mesa em "Refinando" (ou "Especificação pronta") ou,
 * sem vaga, põe a tarefa na fila da central (`queue.position`).
 */
export function useRefineWorkbench() {
    const setWorkbench = useSetWorkbench()
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (input: { centralId: string; taskId: string; text?: string; fileIds?: string[]; modelOverrides?: StartWorkbenchModelsInput }) =>
            unwrapApi((await api.post<ApiResponse<RefineWorkbenchResultDto>>("/agentic/workbenches/refine", input)).data),
        onSuccess: (result, input) => {
            if (result.workbench) {
                setWorkbench(result.workbench)
                toast.success(result.workbench.stage === "spec_ready" ? "Mesa aberta: a especificação já está pronta" : "Mesa aberta: o refinamento começou")
                return
            }
            void queryClient.invalidateQueries({ queryKey: agenticKey("queue", input.centralId) })
            toast.info(`Sem vaga na central: a tarefa entrou na fila${result.queue?.position ? ` (posição ${result.queue.position})` : ""}. A mesa abre em Refinando quando uma vaga liberar.`)
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível refinar a tarefa")),
    })
}

/** Switch "Gerar plano após refinar" da barra da mesa (resposta otimista com reversão). */
export function useSetWorkbenchPlanAfterRefinement(workbench: WorkbenchDto) {
    const queryClient = useQueryClient()
    const setWorkbench = useSetWorkbench()
    const key = agenticKey("workbench", workbench.taskId)
    return useMutation({
        mutationFn: async (enabled: boolean) => unwrapApi((await api.put<ApiResponse<WorkbenchDto>>(`/agentic/workbenches/${workbench.id}/refinement-plan`, { enabled })).data),
        onMutate: async (enabled) => {
            await queryClient.cancelQueries({ queryKey: key })
            const previous = queryClient.getQueryData<WorkbenchDto | null>(key) ?? workbench
            queryClient.setQueryData<WorkbenchDto | null>(key, (current) => (current ? { ...current, planAfterRefinement: enabled } : current))
            return { previous }
        },
        onError: (error, _enabled, context) => {
            if (context?.previous) queryClient.setQueryData(key, context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível trocar o Gerar plano após refinar"))
        },
        onSuccess: (saved, enabled) => {
            setWorkbench(saved)
            toast.success(enabled ? "A mesa vai gerar o plano quando a especificação ficar pronta" : "A mesa vai parar em Especificação pronta")
        },
    })
}

const ACTION_TOASTS: Partial<Record<WorkbenchAction, string>> = {
    "generate-plan": "Planejamento iniciado",
    "continue-refinement": "Refinamento retomado",
    "restart-refinement": "Refinamento recomeçado",
    "revise-plan": "Correção enviada ao planejador",
    implement: "Implementação iniciada",
    "request-correction": "Correção enviada ao planejador",
    approve: "Abrindo o Pull Request",
    "submit-pr-feedback": "Mudanças enviadas ao planejador",
    reopen: "Mesa reaberta",
    reconnect: "Reconectando à sessão do agente",
    interrupt: "Interrompendo o agente",
    "cancel-wait": "Espera por vaga cancelada",
    "rebuild-preview": "Gerando nova prévia (fila do build)",
}

/** Ações da mesa com resposta otimista (a mesa entra em "executando" na hora). */
export function useWorkbenchAction(workbench: WorkbenchDto | null | undefined) {
    const queryClient = useQueryClient()
    const setWorkbench = useSetWorkbench()
    return useMutation({
        mutationFn: async ({ action, text, fileIds,approval }: { action: WorkbenchAction; text?: string; fileIds?: string[];approval?:{id:string;sha:string;force:boolean} }) =>
            unwrapApi((await api.post<ApiResponse<WorkbenchDto>>(`/agentic/workbenches/${workbench!.id}/actions/${action}`, { ...(approval?{approval}:{}),...(text === undefined ? {} : { text }), ...(fileIds?.length ? { fileIds } : {}) })).data),
        onMutate: async ({ action }) => {
            // Reconectar e interromper não marcam "executando" otimista: quem decide é o estado remoto.
            // Nova prévia não é turno: a mesa vai otimista para a fila do build.
            if (!workbench || action === "interrupt" || action === "reconnect") return { previous: workbench }
            const key = agenticKey("workbench", workbench.taskId)
            await queryClient.cancelQueries({ queryKey: key })
            // Cancelar a espera só tira o aviso de vaga; as demais ações marcam "executando" (a resposta corrige se a mesa ficar aguardando vaga).
            queryClient.setQueryData<WorkbenchDto | null>(key, (current) =>
                current
                    ? action === "cancel-wait"
                        ? { ...current, slotQueue: null }
                        : action === "rebuild-preview"
                          ? { ...current, stage: "build_queued", error: null }
                          : action === "continue-refinement" || action === "restart-refinement"
                            ? { ...current, stage: "refining", runState: "running", error: null }
                            : { ...current, runState: "running", error: null }
                    : current,
            )
            return { previous: workbench }
        },
        onError: (error, _vars, context) => {
            if (context?.previous) queryClient.setQueryData(agenticKey("workbench", context.previous.taskId), context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível executar a ação"))
        },
        onSuccess: (saved, { action }) => {
            setWorkbench(saved)
            if (saved.slotQueue && action !== "cancel-wait") {
                toast.info(`Limite de mesas da central atingido: aguardando vaga${saved.slotQueue.position ? ` (posição #${saved.slotQueue.position})` : ""}`)
                return
            }
            const message = ACTION_TOASTS[action]
            if (message) toast.success(message)
        },
    })
}

/** Chat durante a execução: mensagem que entra no turno em andamento da mesa (a saída mostra pelo stream). */
export function useSendWorkbenchLiveMessage(workbenchId: string) {
    const setWorkbench = useSetWorkbench()
    return useMutation({
        mutationFn: async ({ text, fileIds }: { text: string; fileIds?: string[] }) => unwrapApi((await api.post<ApiResponse<WorkbenchDto>>(`/agentic/workbenches/${workbenchId}/messages`, { text, ...(fileIds?.length ? { fileIds } : {}) })).data),
        onSuccess: (saved) => {
            setWorkbench(saved)
            toast.success("Mensagem enviada ao agente")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível enviar a mensagem ao agente")),
    })
}

/** Troca o modelo de um papel da mesa (resposta otimista; reverte e avisa em caso de falha). */
/** Chave "Gerar prévia" da mesa (resposta otimista; reverte e avisa em caso de falha). */
export function useSetWorkbenchPreview(workbench: WorkbenchDto) {
    const queryClient = useQueryClient()
    const setWorkbench = useSetWorkbench()
    const key = agenticKey("workbench", workbench.taskId)
    return useMutation({
        mutationFn: async (enabled: boolean) => unwrapApi((await api.put<ApiResponse<WorkbenchDto>>(`/agentic/workbenches/${workbench.id}/preview`, { enabled })).data),
        onMutate: async (enabled) => {
            await queryClient.cancelQueries({ queryKey: key })
            const previous = queryClient.getQueryData<WorkbenchDto | null>(key) ?? workbench
            queryClient.setQueryData<WorkbenchDto | null>(key, (current) => (current ? { ...current, agenticFlow: enabled ? "preview" : "auto_pr" } : current))
            return { previous }
        },
        onError: (error, _enabled, context) => {
            if (context?.previous) queryClient.setQueryData(key, context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível trocar a geração de prévia"))
        },
        onSuccess: (saved, enabled) => {
            setWorkbench(saved)
            toast.success(enabled ? "Geração de prévia ligada" : "Geração de prévia desligada: a mesa publica direto no PR")
        },
    })
}

export function useSetWorkbenchModel(workbench: WorkbenchDto) {
    const queryClient = useQueryClient()
    const setWorkbench = useSetWorkbench()
    const key = agenticKey("workbench", workbench.taskId)
    return useMutation({
        mutationFn: async (input: WorkbenchModelInput) => unwrapApi((await api.put<ApiResponse<WorkbenchDto>>(`/agentic/workbenches/${workbench.id}/model`, input)).data),
        onMutate: async (input) => {
            await queryClient.cancelQueries({ queryKey: key })
            const previous = queryClient.getQueryData<WorkbenchDto | null>(key) ?? workbench
            queryClient.setQueryData<WorkbenchDto | null>(key, (current) => {
                const models = (current ?? workbench).models
                if (!models) return current
                const previousChoice = models[input.role]
                if (!previousChoice) return current
                const choice = optimisticModelChoice(previousChoice, input, "workbench")
                return { ...(current ?? workbench), models: { ...models, [input.role]: choice } }
            })
            return { previous }
        },
        onError: (error, _input, context) => {
            if (context?.previous) queryClient.setQueryData(key, context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível trocar o modelo"))
        },
        onSuccess: (saved, input) => {
            setWorkbench(saved)
            const title = WORKBENCH_MODEL_ROLE_LABELS[input.role]
            const when = input.role === "fork" ? "vale a partir da próxima mensagem dos forks" : "vale a partir do próximo turno"
            const inherited = input.role === "adversarial" ? "padrão do Agente Adversário" : "padrão da central"
            toast.success(input.model ? `${title} trocado: ${when}` : `${title} de volta ao ${inherited}: ${when}`)
        },
    })
}

export function useReplyPermission(workbench: WorkbenchDto) {
    const setWorkbench = useSetWorkbench()
    return useMutation({
        mutationFn: async ({ requestId, ...input }: PermissionReplyInput & { requestId: string }) =>
            unwrapApi((await api.post<ApiResponse<WorkbenchDto>>(`/agentic/workbenches/${workbench.id}/permissions/${encodeURIComponent(requestId)}`, input)).data),
        onSuccess: setWorkbench,
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível responder ao pedido")),
    })
}

/**
 * Definir a etapa da mesa (ou concluí-la sem PR). Resposta otimista: a mesa vai para a etapa
 * escolhida e fica parada; a conclusão mostra "Concluindo" até o servidor responder (pode haver limpeza).
 * Em falha, reverte e avisa.
 */
export function useSetWorkbenchStage(workbench: WorkbenchDto) {
    const queryClient = useQueryClient()
    const setWorkbench = useSetWorkbench()
    const key = agenticKey("workbench", workbench.taskId)
    return useMutation({
        mutationFn: async (input: SetWorkbenchStageInput) => unwrapApi((await api.post<ApiResponse<WorkbenchDto>>(`/agentic/workbenches/${workbench.id}/actions/set-stage`, input)).data),
        onMutate: async (input) => {
            await queryClient.cancelQueries({ queryKey: key })
            const previous = queryClient.getQueryData<WorkbenchDto | null>(key) ?? workbench
            const stage = input.stage === "done" ? "finishing" : input.stage
            queryClient.setQueryData<WorkbenchDto | null>(key, (current) => (current ? { ...current, stage, runState: "idle", error: null, slotQueue: null, buildQueuePosition: null } : current))
            return { previous }
        },
        onError: (error, _input, context) => {
            if (context?.previous) queryClient.setQueryData(key, context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível definir a etapa da mesa"))
        },
        onSuccess: (saved, input) => {
            setWorkbench(saved)
            if (input.stage !== "done") toast.success("Etapa da mesa definida")
            else if (saved.stage === "done") toast.success("Mesa concluída")
            else toast.info("Concluindo a mesa: o ambiente registrado está sendo limpo")
        },
    })
}

export function useReplyForm(workbench: WorkbenchDto) {
    const setWorkbench = useSetWorkbench()
    return useMutation({
        mutationFn: async ({ formId, ...input }: FormReplyInput & { formId: string }) =>
            unwrapApi((await api.post<ApiResponse<WorkbenchDto>>(`/agentic/workbenches/${workbench.id}/forms/${encodeURIComponent(formId)}`, input)).data),
        onSuccess: setWorkbench,
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível enviar a resposta")),
    })
}

export function useDeleteWorkbench() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (workbench: WorkbenchDto) => {
            const result = unwrapApi((await api.delete<ApiResponse<{ deleted: boolean }>>(`/agentic/workbenches/${workbench.id}`)).data)
            return { workbench, deleted: result.deleted }
        },
        onSuccess: ({ workbench, deleted }) => {
            if (deleted) {
                dropTimelineCache(workbench.id)
                queryClient.setQueryData(agenticKey("workbench", workbench.taskId), null)
                void queryClient.invalidateQueries({ queryKey: agenticKey("workbenches", workbench.centralId) })
                toast.success("Mesa excluída")
                return
            }
            // A mesa ainda vai sair: o ambiente é limpo antes de o registro ser apagado.
            void queryClient.invalidateQueries({ queryKey: [AGENTIC_QUERY_KEY] })
            toast.info("Excluindo a mesa: o ambiente é limpo antes de remover o registro")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível excluir a mesa")),
    })
}

/**
 * Reconectar à sessão do agente (mesa). Sem toast próprio: as tentativas automáticas do ciclo de
 * reconexão são silenciosas (o feedback fica no indicador "Reconectando…" do botão compartilhado).
 */
export function useWorkbenchReconnect(workbenchId: string) {
    const setWorkbench = useSetWorkbench()
    return useMutation({
        mutationFn: async () => unwrapApi((await api.post<ApiResponse<WorkbenchDto>>(`/agentic/workbenches/${workbenchId}/actions/reconnect`)).data),
        onSuccess: setWorkbench,
    })
}

/** Mesas em andamento mudaram no servidor: recarrega só a lista de trabalhos em andamento. */
export function useWorkbenchProgressRealtime(): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        const handler = () => void queryClient.invalidateQueries({ queryKey: agenticKey("workbenches", "in-progress") })
        channel.bind(AGENTIC_UPDATED_EVENT, handler)
        return () => {
            channel.unbind(AGENTIC_UPDATED_EVENT, handler)
            releaseChannel(name)
        }
    }, [queryClient])
}

/**
 * Evento `agentic-updated` que muda a configuração de uma central (criar, salvar, excluir:
 * `{ centralId }`). Avanços de mesa trazem `workbenchId` e as configurações globais trazem `scope`:
 * nenhum dos dois muda a cor da central.
 */
export function isCentralConfigEvent(payload: unknown): boolean {
    if (typeof payload !== "object" || payload === null) return false
    const data = payload as Record<string, unknown>
    return typeof data.centralId === "string" && data.workbenchId === undefined && data.scope === undefined
}

/** Centrais alteradas no servidor (ex.: cor do projeto): recarrega só a lista de centrais, nunca nos eventos de mesa. */
export function useCentralsRealtime(): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        const handler = (payload: unknown) => {
            if (isCentralConfigEvent(payload)) void queryClient.invalidateQueries({ queryKey: agenticKey("centrals") })
        }
        channel.bind(AGENTIC_UPDATED_EVENT, handler)
        return () => {
            channel.unbind(AGENTIC_UPDATED_EVENT, handler)
            releaseChannel(name)
        }
    }, [queryClient])
}

/** Centrais, mesas ou configuração alteradas no servidor: recarrega. */
export function useAgenticRealtime(): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        // `cancelRefetch: false`: um evento não cancela (e reinicia) a busca em andamento — ex.: a mesa que
        // está abrindo. Consultas de OUTRA mesa só ficam desatualizadas (buscadas na próxima visita) (OPE-188).
        const handler = (payload: unknown) => {
            const target = workbenchEventTarget(payload)
            if (!target) {
                void queryClient.invalidateQueries({ queryKey: [AGENTIC_QUERY_KEY] }, { cancelRefetch: false })
                return
            }
            void queryClient.invalidateQueries({ queryKey: [AGENTIC_QUERY_KEY], predicate: (query) => !isOtherWorkbenchQuery(query.queryKey, target, query.state.data) }, { cancelRefetch: false })
            void queryClient.invalidateQueries({ queryKey: [AGENTIC_QUERY_KEY], predicate: (query) => isOtherWorkbenchQuery(query.queryKey, target, query.state.data), refetchType: "none" })
        }
        // A fila muda quando tarefas mudam de coluna (mesmo sem abrir mesa): recarrega só a fila.
        const queueHandler = () => void queryClient.invalidateQueries({ queryKey: agenticKey("queue") }, { cancelRefetch: false })
        channel.bind(AGENTIC_UPDATED_EVENT, handler)
        channel.bind(TASKS_UPDATED_EVENT, queueHandler)
        return () => {
            channel.unbind(AGENTIC_UPDATED_EVENT, handler)
            channel.unbind(TASKS_UPDATED_EVENT, queueHandler)
            releaseChannel(name)
        }
    }, [queryClient])
}
