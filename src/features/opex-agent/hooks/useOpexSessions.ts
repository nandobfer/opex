"use client"

import { useEffect, useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { AxiosInstance } from "axios"
import { toast } from "sonner"
import { apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import type { OpexConfirmationDto, OpexFileDto, OpexMessageDto, OpexSessionDetailDto, OpexSessionDto } from "../types"
import { useOpexScope } from "../components/OpexScopeProvider"
import { isDenyChoice } from "../mcp-approval"

/**
 * Consultas e mutações das sessões dos agentes de chat (Opex e Maddox). Tudo passa pelo escopo da
 * interface: o dono usa `/opex` ou `/maddox` e `private-app`; o portal usa `/cliente/opex` ou
 * `/cliente/maddox` (axios com `x-client-id`) e o canal privado do próprio usuário. As chaves do cache
 * e os eventos do Pusher também são separados por agente e escopo.
 */

export const OPEX_QUERY_KEY = "opex-agent"
export const opexSessionsKey = (prefix: string) => [prefix, "sessions"] as const
export const opexSessionKey = (prefix: string, id: string) => [prefix, "session", id] as const

const get = async <T,>(http: AxiosInstance, path: string) => unwrapApi((await http.get<ApiResponse<T>>(path)).data)

export const useOpexSessions = (enabled = true) => {
    const { http, apiBase, queryPrefix } = useOpexScope()
    return useQuery({ queryKey: opexSessionsKey(queryPrefix), queryFn: () => get<OpexSessionDto[]>(http, `${apiBase}/sessions`), enabled, staleTime: 30_000 })
}

export const useOpexSession = (id: string | null) => {
    const { http, apiBase, queryPrefix } = useOpexScope()
    return useQuery({
        queryKey: opexSessionKey(queryPrefix, id ?? ""),
        queryFn: () => get<OpexSessionDetailDto>(http, `${apiBase}/sessions/${id}`),
        enabled: Boolean(id),
        staleTime: 30_000,
    })
}

function patchSessionInList(list: OpexSessionDto[] | undefined, session: OpexSessionDto): OpexSessionDto[] {
    if (!list) return [session]
    const exists = list.some((item) => item.id === session.id)
    const next = exists ? list.map((item) => (item.id === session.id ? session : item)) : [session, ...list]
    return [...next].sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))
}

/** Nova sessão: texto da primeira mensagem e, no Agente Maddox, o modelo escolhido na "Nova sessão". */
export interface OpexCreateSessionInput {
    text?: string
    model?: { model: string; variant: string | null } | null
}

export function useCreateOpexSession() {
    const queryClient = useQueryClient()
    const { http, apiBase, queryPrefix } = useOpexScope()
    return useMutation({
        mutationFn: async (input?: string | OpexCreateSessionInput) => {
            const { text, model } = typeof input === "string" ? { text: input, model: null } : (input ?? {})
            const body = { ...(text ? { text } : {}), ...(model ? { model: model.model, variant: model.variant } : {}) }
            return unwrapApi((await http.post<ApiResponse<{ session: OpexSessionDto; message: OpexMessageDto | null }>>(`${apiBase}/sessions`, body)).data)
        },
        onSuccess: ({ session, message }) => {
            queryClient.setQueryData<OpexSessionDto[]>(opexSessionsKey(queryPrefix), (list) => patchSessionInList(list, message ? { ...session, status: "running", messageCount: 2 } : session))
            queryClient.setQueryData<OpexSessionDetailDto>(opexSessionKey(queryPrefix, session.id), { session: message ? { ...session, status: "running" } : session, messages: message ? [message] : [] })
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível criar a sessão")),
    })
}

const OPTIMISTIC_PREFIX = "optimistic-"

export interface OpexSendInput {
    text: string
    files?: OpexFileDto[]
    /** Turno em andamento na hora do envio: a mensagem entra nele (steer, OPE-280). */
    turnId?: string | null
}

interface FailedSend {
    signature: string
    clientId: string
}

const sendSignature = ({ text, files = [] }: OpexSendInput) => JSON.stringify([text, files.map((file) => file.id)])

/**
 * Envia a mensagem com resposta otimista: aparece na hora e, se falhar, some (com toast) e volta para `onFailed`. Repetir
 * o mesmo conteúdo depois de uma falha usa a mesma chave de envio: se o servidor já tinha aceitado, não duplica.
 * `onSent` e `onFailed` rodam mesmo com o chat desmontado (as opções do `mutate` não).
 */
export function useSendOpexMessage(sessionId: string, options: { onSent?: (input: OpexSendInput) => void; onFailed?: (text: string) => void } = {}) {
    const queryClient = useQueryClient()
    const { http, apiBase, queryPrefix } = useOpexScope()
    const key = opexSessionKey(queryPrefix, sessionId)
    const failed = useRef<FailedSend | null>(null)
    const clientIds = useRef(new WeakMap<OpexSendInput, string>())
    const clientIdOf = (input: OpexSendInput): string => {
        const current = clientIds.current.get(input)
        if (current) return current
        const id = failed.current?.signature === sendSignature(input) ? failed.current.clientId : randomId()
        clientIds.current.set(input, id)
        return id
    }
    return useMutation({
        mutationFn: async (input: OpexSendInput) =>
            unwrapApi((await http.post<ApiResponse<OpexMessageDto>>(`${apiBase}/sessions/${sessionId}/messages`, { text: input.text, fileIds: (input.files ?? []).map((file) => file.id), clientId: clientIdOf(input) })).data),
        onMutate: async (input) => {
            const { text, files = [], turnId } = input
            await queryClient.cancelQueries({ queryKey: key })
            const previous = queryClient.getQueryData<OpexSessionDetailDto>(key)
            const optimistic: OpexMessageDto = {
                id: `${OPTIMISTIC_PREFIX}${randomId()}`,
                role: "user",
                kind: "message",
                job: null,
                watch: null,
                text,
                files,
                parts: [],
                status: "complete",
                error: null,
                usage: null,
                durationMs: null,
                model: null,
                ...(turnId ? { steer: { turnId, state: "pending" as const, error: null } } : {}),
                clientId: clientIdOf(input),
                createdAt: new Date().toISOString(),
            }
            // Com um turno em andamento, a situação da sessão é a dele (ex.: aguardando confirmação).
            if (previous) queryClient.setQueryData<OpexSessionDetailDto>(key, { session: turnId ? previous.session : { ...previous.session, status: "running", lastError: null }, messages: [...previous.messages, optimistic] })
            return { previous, optimisticId: optimistic.id }
        },
        onSuccess: (message, input, context) => {
            failed.current = null
            options.onSent?.(input)
            queryClient.setQueryData<OpexSessionDetailDto>(key, (current) => {
                if (!current) return current
                // Uma releitura no meio do envio pode já ter trazido a mensagem gravada (ou apagado a otimista).
                const others = current.messages.filter((item) => item.id !== message.id)
                const index = others.findIndex((item) => item.id === context?.optimisticId)
                // Entregue e já gravada dentro da resposta: a avulsa seria uma segunda cópia.
                if (others.some((item) => item.parts?.some((part) => part.type === "steer" && part.id === message.id))) {
                    return { ...current, messages: others.filter((_item, position) => position !== index) }
                }
                if (index < 0) return others.length < current.messages.length ? current : { ...current, messages: [...others, message] }
                return { ...current, messages: others.map((item, position) => (position === index ? message : item)) }
            })
        },
        onError: (error, input, context) => {
            failed.current = { signature: sendSignature(input), clientId: clientIdOf(input) }
            queryClient.setQueryData<OpexSessionDetailDto>(key, (current) =>
                current ? { session: input.turnId ? current.session : (context?.previous?.session ?? current.session), messages: current.messages.filter((item) => item.id !== context?.optimisticId) } : current,
            )
            options.onFailed?.(input.text)
            toast.error(apiErrorMessage(error, "Não foi possível enviar a mensagem"))
            void queryClient.invalidateQueries({ queryKey: key })
        },
    })
}

export function useUpdateOpexSession() {
    const queryClient = useQueryClient()
    const { http, apiBase, queryPrefix } = useOpexScope()
    return useMutation({
        mutationFn: async ({ id, ...input }: { id: string; title?: string; archived?: boolean; model?: string | null; variant?: string | null }) =>
            unwrapApi((await http.patch<ApiResponse<OpexSessionDto>>(`${apiBase}/sessions/${id}`, input)).data),
        onMutate: async ({ id, ...input }) => {
            await queryClient.cancelQueries({ queryKey: opexSessionsKey(queryPrefix) })
            const previous = queryClient.getQueryData<OpexSessionDto[]>(opexSessionsKey(queryPrefix))
            queryClient.setQueryData<OpexSessionDto[]>(opexSessionsKey(queryPrefix), (list) =>
                list?.map((item) => {
                    if (item.id !== id) return item
                    const { model, variant, ...rest } = input
                    const next = { ...item, ...rest, titleSource: input.title !== undefined ? ("manual" as const) : item.titleSource }
                    return model === undefined ? next : { ...next, modelOverride: model ? { model, variant: variant ?? null } : null }
                }),
            )
            return { previous }
        },
        onSuccess: (session) => {
            queryClient.setQueryData<OpexSessionDto[]>(opexSessionsKey(queryPrefix), (list) => list?.map((item) => (item.id === session.id ? session : item)))
            queryClient.setQueryData<OpexSessionDetailDto>(opexSessionKey(queryPrefix, session.id), (current) => (current ? { ...current, session } : current))
        },
        onError: (error, _input, context) => {
            if (context?.previous) queryClient.setQueryData(opexSessionsKey(queryPrefix), context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível alterar a sessão"))
        },
    })
}

export function useDeleteOpexSession() {
    const queryClient = useQueryClient()
    const { http, apiBase, queryPrefix } = useOpexScope()
    return useMutation({
        mutationFn: async (id: string) => unwrapApi((await http.delete<ApiResponse<{ id: string }>>(`${apiBase}/sessions/${id}`)).data),
        onMutate: async (id) => {
            await queryClient.cancelQueries({ queryKey: opexSessionsKey(queryPrefix) })
            const previous = queryClient.getQueryData<OpexSessionDto[]>(opexSessionsKey(queryPrefix))
            queryClient.setQueryData<OpexSessionDto[]>(opexSessionsKey(queryPrefix), (list) => list?.filter((item) => item.id !== id))
            return { previous }
        },
        onSuccess: (_data, id) => {
            queryClient.removeQueries({ queryKey: opexSessionKey(queryPrefix, id) })
            toast.success("Sessão excluída")
        },
        onError: (error, _id, context) => {
            if (context?.previous) queryClient.setQueryData(opexSessionsKey(queryPrefix), context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível excluir a sessão"))
        },
    })
}

export function useInterruptOpex(sessionId: string) {
    const { http, apiBase } = useOpexScope()
    return useMutation({
        mutationFn: async () => unwrapApi((await http.post<ApiResponse<{ id: string }>>(`${apiBase}/sessions/${sessionId}/interrupt`, {})).data),
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível parar a resposta")),
    })
}

/** Confirmar com a escolha do card de aprovação do servidor (OPE-259): a opção que nega vale como Cancelar. */
export function decisionOfChoice(choice: string): "confirm" | "cancel" {
    return isDenyChoice(choice) ? "cancel" : "confirm"
}

/**
 * Confirma ou cancela a ação pendente (o card muda na hora; volta se falhar). `choice`: opção do card de aprovação
 * do servidor MCP (OPE-259).
 */
export function useDecideOpexAction(sessionId: string) {
    const queryClient = useQueryClient()
    const { http, apiBase, queryPrefix } = useOpexScope()
    const key = opexSessionKey(queryPrefix, sessionId)
    const withChoice = (confirmation: OpexConfirmationDto, choice: string | null | undefined): OpexConfirmationDto =>
        confirmation.approval && choice !== undefined ? { ...confirmation, approval: { ...confirmation.approval, choice } } : confirmation
    const setStatus = (actionId: string, status: OpexConfirmationDto["status"], choice?: string | null) =>
        queryClient.setQueryData<OpexSessionDetailDto>(key, (current) =>
            current
                ? {
                      ...current,
                      messages: current.messages.map((message) => ({
                          ...message,
                          parts: message.parts.map((part) => (part.type === "tool" && part.confirmation?.actionId === actionId ? { ...part, confirmation: withChoice({ ...part.confirmation, status }, choice) } : part)),
                      })),
                  }
                : current,
        )
    return useMutation({
        mutationFn: async ({ actionId, decision, choice }: { actionId: string; decision: "confirm" | "cancel"; choice?: string }) =>
            unwrapApi((await http.post<ApiResponse<OpexConfirmationDto>>(`${apiBase}/actions/${actionId}`, { decision, ...(choice ? { choice } : {}) })).data),
        onMutate: ({ actionId, decision, choice }) => {
            setStatus(actionId, decision === "confirm" ? "confirmed" : "cancelled", choice)
            return { actionId }
        },
        onSuccess: (confirmation) => {
            setStatus(confirmation.actionId, confirmation.status)
            void queryClient.invalidateQueries({ queryKey: key })
        },
        onError: (error, { actionId }) => {
            setStatus(actionId, "pending", null)
            toast.error(apiErrorMessage(error, "Não foi possível registrar a decisão"))
            void queryClient.invalidateQueries({ queryKey: key })
        },
    })
}

/** Título, resumo e situação das sessões ao vivo (Pusher), no canal do escopo. */
export function useOpexRealtime(enabled: boolean): void {
    const queryClient = useQueryClient()
    const { channel: name, queryPrefix, agent } = useOpexScope()
    const { updated: updatedEvent, deleted: deletedEvent } = agent.events
    useEffect(() => {
        if (!enabled || !isPusherClientAvailable()) return
        const channel = acquireChannel(name)
        const onUpdated = (payload: { id?: string }) => {
            void queryClient.invalidateQueries({ queryKey: opexSessionsKey(queryPrefix) })
            if (payload?.id) void queryClient.invalidateQueries({ queryKey: opexSessionKey(queryPrefix, payload.id) })
        }
        const onDeleted = (payload: { id?: string }) => {
            queryClient.setQueryData<OpexSessionDto[]>(opexSessionsKey(queryPrefix), (list) => list?.filter((item) => item.id !== payload?.id))
            if (payload?.id) queryClient.removeQueries({ queryKey: opexSessionKey(queryPrefix, payload.id) })
        }
        channel.bind(updatedEvent, onUpdated)
        channel.bind(deletedEvent, onDeleted)
        return () => {
            channel.unbind(updatedEvent, onUpdated)
            channel.unbind(deletedEvent, onDeleted)
            releaseChannel(name)
        }
    }, [enabled, queryClient, name, queryPrefix, updatedEvent, deletedEvent])
}

/** Responde (ou dispensa) a pergunta do OpenCode no chat do Agente Maddox; a situação chega pelo stream. */
export function useReplyAgentForm() {
    const { http, apiBase } = useOpexScope()
    return useMutation({
        mutationFn: async ({ formId, answer, cancel }: { formId: string; answer?: Record<string, string | number | boolean | string[]>; cancel?: boolean }) =>
            unwrapApi((await http.post<ApiResponse<{ id: string; status: string }>>(`${apiBase}/forms/${formId}`, cancel ? { cancel: true } : { answer: answer ?? {} })).data),
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível responder a pergunta")),
    })
}
