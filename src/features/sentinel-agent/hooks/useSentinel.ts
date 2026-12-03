"use client"

import { useEffect, useRef } from "react"
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { appChannel } from "@/lib/pusher/channel-names"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import { AI_QUERY_KEY } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi"
import { agenticKey } from "@/features/agentic/hooks/useAgentic"
import type { WorkbenchDto } from "@/features/agentic/types"
import { SENTINEL_CALIBRATION_UPDATED_EVENT, SENTINEL_EXECUTION_LABELS, SENTINEL_FEATURE, SENTINEL_UPDATED_EVENT, type SentinelExecution } from "../constants"
import type { EvaluationListParams } from "../filters"
import type { CalibrationStartInput, DecisionAnswerInput, DeviationAnswerInput, SentinelSettings } from "../schemas"
import type { CalibrationDto, CalibrationEstimateDto, EvaluationListDto, SentinelReviewDto, SentinelSettingsDto, SentinelTriageDto, SentinelWorkbenchDto } from "../types"

/** Consultas e mutações do Agente Sentinela (OPE-232). */

/** Mesma chave das features de IA: o `useAiFeatureRealtime` da página recarrega ao mudar. */
const settingsKey = () => [AI_QUERY_KEY, "feature", SENTINEL_FEATURE] as const
export const SENTINEL_KEY = ["sentinel"] as const
export const sentinelWorkbenchKey = (workbenchId: string) => ["sentinel", "workbench", workbenchId] as const
const CALIBRATIONS_KEY = ["sentinel", "calibrations"] as const
const EVALUATIONS_KEY = ["sentinel", "evaluations"] as const

const get = async <T,>(path: string, params?: Record<string, unknown>) => unwrapApi((await api.get<ApiResponse<T>>(path, params ? { params } : undefined)).data)

export const useSentinelSettings = () => useQuery({ queryKey: settingsKey(), queryFn: () => get<SentinelSettingsDto>(`/ai/features/${SENTINEL_FEATURE}`) })

export function useSaveSentinelSettings() {
    const queryClient = useQueryClient()
    return useMutation({
        // A revisão que o formulário carregou vai junto: configuração mudada desde então é recusada (409).
        mutationFn: async ({ settings, revision }: { settings: SentinelSettings; revision: number | null }) => unwrapApi((await api.put<ApiResponse<SentinelSettingsDto>>(`/ai/features/${SENTINEL_FEATURE}`, { ...settings, revision })).data),
        onSuccess: (saved) => {
            queryClient.setQueryData(settingsKey(), saved)
            toast.success('Configuração do "Agente Sentinela" salva')
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível salvar a configuração")),
    })
}

/** Triagens, conferências e Revisão humana da mesa (aba Sentinela, plano e Saída da IA). */
export const useWorkbenchSentinel = (workbenchId: string, enabled = true) => useQuery({ queryKey: sentinelWorkbenchKey(workbenchId), queryFn: () => get<SentinelWorkbenchDto>(`/sentinel/workbenches/${workbenchId}`), enabled })

/** Avaliações mudaram (nova, concluída, resposta): relê a mesa (e o resumo do `WorkbenchDto`) e as listas. */
export function useSentinelRealtime(enabled = true): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!enabled || !isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        const handler = (payload: { workbenchId?: string } | undefined) => {
            void queryClient.invalidateQueries({ queryKey: EVALUATIONS_KEY })
            if (payload?.workbenchId) void queryClient.invalidateQueries({ queryKey: sentinelWorkbenchKey(payload.workbenchId) })
            void queryClient.invalidateQueries({ queryKey: agenticKey("workbench") })
        }
        const calibration = () => void queryClient.invalidateQueries({ queryKey: CALIBRATIONS_KEY })
        channel.bind(SENTINEL_UPDATED_EVENT, handler)
        channel.bind(SENTINEL_CALIBRATION_UPDATED_EVENT, calibration)
        return () => {
            channel.unbind(SENTINEL_UPDATED_EVENT, handler)
            channel.unbind(SENTINEL_CALIBRATION_UPDATED_EVENT, calibration)
            releaseChannel(name)
        }
    }, [enabled, queryClient])
}

/**
 * O resumo do Sentinela na mesa (`WorkbenchDto.sentinel`, vindo por `agentic-updated`) mudou: relê as avaliações da
 * mesa. Mantém os cards da Saída da IA e do plano atualizados mesmo sem o evento do Sentinela (revisão da prévia).
 */
export function useSentinelSummarySync(workbench: Pick<WorkbenchDto, "id" | "sentinel">): void {
    const queryClient = useQueryClient()
    const summary = workbench.sentinel
    const signature = summary ? JSON.stringify([summary.triage, summary.review]) : ""
    const previous = useRef(signature)
    useEffect(() => {
        if (previous.current === signature) return
        previous.current = signature
        void queryClient.invalidateQueries({ queryKey: sentinelWorkbenchKey(workbench.id) })
    }, [signature, workbench.id, queryClient])
}

/** Responde uma decisão do plano (otimista: o card muda na hora; reverte com toast na falha). */
export function useAnswerDecision(workbenchId: string) {
    const queryClient = useQueryClient()
    const key = sentinelWorkbenchKey(workbenchId)
    return useMutation({
        mutationFn: async (vars: { triageId: string; decisionId: string; answer: DecisionAnswerInput }) =>
            unwrapApi((await api.put<ApiResponse<SentinelTriageDto>>(`/sentinel/triages/${vars.triageId}/decisions/${vars.decisionId}`, vars.answer)).data),
        onMutate: async (vars) => {
            await queryClient.cancelQueries({ queryKey: key })
            const previous = queryClient.getQueryData<SentinelWorkbenchDto>(key)
            queryClient.setQueryData<SentinelWorkbenchDto>(key, (current) =>
                current
                    ? {
                          ...current,
                          triages: current.triages.map((triage) =>
                              triage.id !== vars.triageId
                                  ? triage
                                  : { ...triage, items: triage.items.map((item) => (item.decision?.id === vars.decisionId ? { ...item, decision: { ...item.decision, status: "answered", answer: { ...vars.answer, source: "owner", answeredAt: new Date().toISOString() } } } : item)) },
                          ),
                      }
                    : current,
            )
            return { previous }
        },
        onError: (error, _vars, context) => {
            if (context?.previous) queryClient.setQueryData(key, context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível salvar a resposta"))
        },
        onSuccess: (saved) => {
            queryClient.setQueryData<SentinelWorkbenchDto>(key, (current) => (current ? { ...current, triages: current.triages.map((triage) => (triage.id === saved.id ? saved : triage)) } : current))
            // O resumo da mesa (`WorkbenchDto.sentinel`: Implementar, Aplicar, contador da aba) não depende do Pusher.
            void queryClient.invalidateQueries({ queryKey: agenticKey("workbench") })
        },
    })
}

/** Responde um desvio (otimista, com reversão). */
export function useAnswerDeviation(workbenchId: string) {
    const queryClient = useQueryClient()
    const key = sentinelWorkbenchKey(workbenchId)
    return useMutation({
        mutationFn: async (vars: { reviewId: string; deviationId: string; answer: DeviationAnswerInput }) =>
            unwrapApi((await api.put<ApiResponse<SentinelReviewDto>>(`/sentinel/reviews/${vars.reviewId}/deviations/${vars.deviationId}`, vars.answer)).data),
        onMutate: async (vars) => {
            await queryClient.cancelQueries({ queryKey: key })
            const previous = queryClient.getQueryData<SentinelWorkbenchDto>(key)
            queryClient.setQueryData<SentinelWorkbenchDto>(key, (current) =>
                current
                    ? {
                          ...current,
                          reviews: current.reviews.map((review) =>
                              review.id !== vars.reviewId ? review : { ...review, hunks: review.hunks.map((hunk) => (hunk.id === vars.deviationId ? { ...hunk, answer: { answer: vars.answer.answer, text: vars.answer.text, answeredAt: new Date().toISOString() } } : hunk)) },
                          ),
                      }
                    : current,
            )
            return { previous }
        },
        onError: (error, _vars, context) => {
            if (context?.previous) queryClient.setQueryData(key, context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível salvar a resposta"))
        },
        onSuccess: (saved) => {
            queryClient.setQueryData<SentinelWorkbenchDto>(key, (current) => (current ? { ...current, reviews: current.reviews.map((review) => (review.id === saved.id ? saved : review)) } : current))
            // O resumo da mesa (Aprovar e seguir, Enviar ao planejador, contador da aba) não depende do Pusher.
            void queryClient.invalidateQueries({ queryKey: agenticKey("workbench") })
        },
    })
}

export type SentinelAction = { action: "sentinel-apply" } | { action: "sentinel-replan" } | { action: "sentinel-skip" } | { action: "sentinel-retriage" } | { action: "sentinel-approve"; deviationIds?: string[] }

const ACTION_TOASTS: Record<SentinelAction["action"], string> = {
    "sentinel-apply": "Decisões enviadas ao planejador",
    "sentinel-replan": "Decisões dos desvios enviadas ao planejador",
    "sentinel-skip": "Seguindo sem o Agente Sentinela",
    "sentinel-retriage": "Refazendo a triagem do Agente Sentinela",
    "sentinel-approve": "Desvios aprovados",
}

/** Ações da mesa do Sentinela (otimista: a mesa entra em "executando" na hora quando vai seguir). */
export function useSentinelWorkbenchAction(workbench: WorkbenchDto) {
    const queryClient = useQueryClient()
    const key = agenticKey("workbench", workbench.taskId)
    return useMutation({
        mutationFn: async (vars: SentinelAction) =>
            unwrapApi((await api.post<ApiResponse<WorkbenchDto>>(`/agentic/workbenches/${workbench.id}/actions/${vars.action}`, vars.action === "sentinel-approve" ? { deviationIds: vars.deviationIds } : {})).data),
        onMutate: async (vars) => {
            await queryClient.cancelQueries({ queryKey: key })
            // Aprovar só alguns desvios não tira a mesa da espera.
            if (vars.action !== "sentinel-approve" || !vars.deviationIds) queryClient.setQueryData<WorkbenchDto | null>(key, (current) => (current ? { ...current, runState: "running", error: null } : current))
            return { previous: workbench }
        },
        onError: (error, _vars, context) => {
            if (context?.previous) queryClient.setQueryData(key, context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível executar a ação"))
        },
        onSuccess: (saved, vars) => {
            queryClient.setQueryData(key, saved)
            void queryClient.invalidateQueries({ queryKey: agenticKey("workbenches", saved.centralId) })
            void queryClient.invalidateQueries({ queryKey: sentinelWorkbenchKey(saved.id) })
            if (saved.slotQueue) toast.info(`Limite de mesas da central atingido: aguardando vaga${saved.slotQueue.position ? ` (posição #${saved.slotQueue.position})` : ""}`)
            else toast.success(ACTION_TOASTS[vars.action])
        },
    })
}

const getEvaluations = (params: EvaluationListParams & { page?: number }) => get<EvaluationListDto>("/sentinel/evaluations", params)

/** Avaliações paginadas no recorte dos filtros (página do agente, rolagem infinita). */
export function useEvaluationPages(params: EvaluationListParams) {
    return useInfiniteQuery({
        queryKey: [...EVALUATIONS_KEY, params],
        queryFn: ({ pageParam }) => getEvaluations({ ...params, page: pageParam }),
        initialPageParam: 1,
        getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
        staleTime: 10_000,
    })
}

export const useCalibrations = () => useQuery({ queryKey: CALIBRATIONS_KEY, queryFn: () => get<CalibrationDto[]>("/sentinel/calibrations") })

export const useCalibrationEstimate = (params: CalibrationStartInput, enabled: boolean) =>
    useQuery({ queryKey: [...CALIBRATIONS_KEY, "estimate", params], queryFn: () => get<CalibrationEstimateDto>("/sentinel/calibrations/preview-count", { ...params }), enabled, staleTime: 30_000 })

export function useCalibrationAction() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (vars: { kind: "start"; input: CalibrationStartInput } | { kind: "cancel"; id: string } | { kind: "apply"; id: string; threshold: number; execution: SentinelExecution }) => {
            if (vars.kind === "start") return unwrapApi((await api.post<ApiResponse<CalibrationDto>>("/sentinel/calibrations", vars.input)).data)
            if (vars.kind === "cancel") return unwrapApi((await api.post<ApiResponse<CalibrationDto>>(`/sentinel/calibrations/${vars.id}/cancel`, {})).data)
            return unwrapApi((await api.post<ApiResponse<CalibrationDto>>(`/sentinel/calibrations/${vars.id}/apply-threshold`, { threshold: vars.threshold, execution: vars.execution })).data)
        },
        onSuccess: (_saved, vars) => {
            void queryClient.invalidateQueries({ queryKey: CALIBRATIONS_KEY })
            if (vars.kind === "apply") void queryClient.invalidateQueries({ queryKey: settingsKey() })
            toast.success(vars.kind === "start" ? "Calibração iniciada" : vars.kind === "cancel" ? "Cancelamento pedido" : `Limiar da ${SENTINEL_EXECUTION_LABELS[vars.execution].toLowerCase()} alterado para ${vars.threshold}%`)
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível concluir a ação")),
    })
}
