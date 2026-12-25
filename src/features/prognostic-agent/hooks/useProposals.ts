"use client"

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { EPICS_QUERY_KEY } from "@/features/epics/constants"
import { epicOperationKey } from "@/features/epics/hooks/useEpics"
import type { EpicOperationDto } from "@/features/epics/types"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { PROGNOSTIC_QUERY_KEY } from "../constants"
import type { ApproveProposalsInput, ProposalContent } from "../schemas"
import type { ProposalDetailDto } from "../types"
import { refreshProposals } from "./usePrognostic"

/** Decisões do dono sobre as propostas (OPE-278). */

const path = (id: string, action = "") => `/prognostic-agent/proposals/${id}${action}`

/** A descrição muda com as dependências marcadas: enquanto a nova não chega, vale a anterior. */
export const proposalQuery = (id: string, dependencies: readonly string[] = []) => ({
    queryKey: [PROGNOSTIC_QUERY_KEY, "proposal", id, [...dependencies].sort()] as const,
    queryFn: async () => unwrapApi((await api.get<ApiResponse<ProposalDetailDto>>(path(id), dependencies.length ? { params: { dependencies: dependencies.join(",") } } : undefined)).data),
})
export const useProposal = (id: string, dependencies: readonly string[] = []) => useQuery({ ...proposalQuery(id, dependencies), placeholderData: keepPreviousData })

export function useProposalActions(id: string) {
    const queryClient = useQueryClient()
    const refresh = () => {
        refreshProposals(queryClient)
        void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY, "graph"] })
    }
    // Recusada porque a proposta mudou: a tela mostra a versão nova.
    const fail = (message: string) => (error: unknown) => {
        refresh()
        toast.error(apiErrorMessage(error, message))
    }
    const edit = useMutation({
        mutationFn: async (input: { version: string; content: ProposalContent }) => unwrapApi((await api.patch<ApiResponse<unknown>>(path(id), input)).data),
        onSuccess: () => {
            refresh()
            toast.success("Proposta atualizada")
        },
        onError: fail("Não foi possível salvar a proposta"),
    })
    const discard = useMutation({
        mutationFn: async (input: { version: string; reason: string }) => unwrapApi((await api.post<ApiResponse<unknown>>(path(id, "/discard"), input)).data),
        onSuccess: () => {
            refresh()
            toast.success("Proposta descartada")
        },
        onError: fail("Não foi possível descartar a proposta"),
    })
    const reopen = useMutation({
        mutationFn: async (version: string) => unwrapApi((await api.post<ApiResponse<unknown>>(path(id, "/reopen"), { version })).data),
        onSuccess: () => {
            refresh()
            toast.success("Proposta reaberta")
        },
        onError: fail("Não foi possível reabrir a proposta"),
    })
    return { edit, discard, reopen }
}

export function useApproveProposals(epicId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (input: ApproveProposalsInput) => unwrapApi((await api.post<ApiResponse<EpicOperationDto>>(`/prognostic-agent/epics/${epicId}/proposals/approve`, input)).data),
        onSuccess: (operation) => queryClient.setQueryData(epicOperationKey(operation.key), operation),
        onSettled: () => {
            refreshProposals(queryClient)
            void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY, "graph"] })
        },
    })
}
