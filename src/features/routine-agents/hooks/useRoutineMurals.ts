"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { MuralOwnerFormInput } from "../murals/schemas"
import type { MuralDataDto, MuralDetailDto, MuralRevisionDto, MuralSummaryDto } from "../murals/types"
import type { MuralPatchOp } from "../murals/patch"
import { routineKeys } from "./keys"
import { markMuralDeleted } from "./mural-deleted"

/** Murais do agente rotineiro (OPE-255): lista das abas, detalhe (layout + CSS) e dados. */

const base = (agentId: string) => `/routine-agents/${agentId}/murals`

export function useRoutineMurals(agentId: string) {
    return useQuery({ queryKey: routineKeys.murals(agentId), queryFn: async () => unwrapApi((await api.get<ApiResponse<MuralSummaryDto[]>>(base(agentId))).data) })
}

export function useRoutineMural(agentId: string, muralId: string) {
    return useQuery({ queryKey: routineKeys.mural(agentId, muralId), queryFn: async () => unwrapApi((await api.get<ApiResponse<MuralDetailDto>>(`${base(agentId)}/${muralId}`)).data), retry: (count, error) => !isNotFound(error) && count < 2 })
}

export function useRoutineMuralData(agentId: string, muralId: string) {
    return useQuery({ queryKey: routineKeys.muralData(agentId, muralId), queryFn: () => fetchMuralData(agentId, muralId), retry: (count, error) => !isNotFound(error) && count < 2 })
}

export async function fetchMuralData(agentId: string, muralId: string): Promise<MuralDataDto> {
    return unwrapApi((await api.get<ApiResponse<MuralDataDto>>(`${base(agentId)}/${muralId}/data`)).data)
}

export async function postMuralOps(agentId: string, muralId: string, ops: MuralPatchOp[]): Promise<MuralDataDto> {
    return unwrapApi((await api.post<ApiResponse<MuralDataDto>>(`${base(agentId)}/${muralId}/data`, { ops })).data)
}

export async function postMuralError(agentId: string, muralId: string, report: { kind: "error" | "unhandledrejection"; message: string; source?: string | null; line?: number | null; column?: number | null; stack?: string | null; layoutRevision: number }): Promise<void> {
    await api.post(`${base(agentId)}/${muralId}/errors`, report)
}

// ---------------------------------------------------------------------------------------------------------------
// Gestão pelo dono (OPE-256): seção Murais do editor do agente. Cada ação salva na hora, com toast.

/** Só os campos alterados; com `agentIds`, o acesso visto ao abrir a edição (`agentIdsEsperados`). */
export type MuralOwnerPatch = Partial<MuralOwnerFormInput> & { agentIdsEsperados?: string[] }

export const isAccessChanged = (error: unknown) => apiErrorCode(error) === "MURAL_ACCESS_CHANGED"

/** Acesso atual devolvido pelo próprio 409 `MURAL_ACCESS_CHANGED` (`details.agentIds`): o estado do servidor naquele instante. */
export function accessChangedAgentIds(error: unknown): string[] | null {
    if (!isAccessChanged(error)) return null
    const ids = ((error as { response?: { data?: { details?: { agentIds?: unknown } } } }).response?.data?.details?.agentIds ?? null) as unknown
    return Array.isArray(ids) && ids.every((id) => typeof id === "string") ? (ids as string[]) : null
}

const invalidateLists = (queryClient: ReturnType<typeof useQueryClient>) => queryClient.invalidateQueries({ queryKey: [routineKeys.all[0], "murals"] })

export function useCreateRoutineMural(agentId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (input: MuralOwnerFormInput) => unwrapApi((await api.post<ApiResponse<MuralSummaryDto>>(base(agentId), input)).data),
        onSuccess: (mural) => {
            toast.success(`Mural "${mural.name}" criado`)
            void invalidateLists(queryClient)
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível criar o mural")),
    })
}

export function useUpdateRoutineMural(agentId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async ({ muralId, input }: { muralId: string; input: MuralOwnerPatch }) => unwrapApi((await api.patch<ApiResponse<MuralSummaryDto>>(`${base(agentId)}/${muralId}`, input)).data),
        onSuccess: (mural) => {
            toast.success(mural.access.some((agent) => agent.agentId === agentId) ? `Mural "${mural.name}" salvo` : `Mural "${mural.name}" saiu deste agente (continua nos outros)`)
            void invalidateLists(queryClient)
        },
        onError: (error) => {
            // Acesso mudou em outra sessão: o rascunho fica aberto e a lista é relida para o dono conferir.
            if (isAccessChanged(error)) void invalidateLists(queryClient)
            toast.error(apiErrorMessage(error, "Não foi possível salvar o mural"))
        },
    })
}

export function useDeleteRoutineMural(agentId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async ({ muralId, agentIdsEsperados }: { muralId: string; agentIdsEsperados: string[] }) =>
            unwrapApi((await api.delete<ApiResponse<{ id: string; name: string; agentIds: string[] }>>(`${base(agentId)}/${muralId}`, { data: { agentIdsEsperados } })).data),
        onSuccess: (result) => {
            markMuralDeleted(result.id)
            toast.success(`Mural "${result.name}" excluído`)
            void invalidateLists(queryClient)
        },
        onError: (error) => {
            if (isAccessChanged(error)) void invalidateLists(queryClient)
            toast.error(apiErrorMessage(error, "Não foi possível excluir o mural"))
        },
    })
}

/** Reordenar as abas deste agente: resposta otimista, com reversão (a lista volta animada) e toast na falha. */
export function useReorderRoutineMurals(agentId: string) {
    const queryClient = useQueryClient()
    const key = routineKeys.murals(agentId)
    return useMutation({
        mutationFn: async (ids: string[]) => unwrapApi((await api.put<ApiResponse<MuralSummaryDto[]>>(`${base(agentId)}/order`, { ids })).data),
        onMutate: async (ids) => {
            await queryClient.cancelQueries({ queryKey: key })
            const previous = queryClient.getQueryData<MuralSummaryDto[]>(key)
            if (previous) {
                const byId = new Map(previous.map((mural) => [mural.id, mural]))
                queryClient.setQueryData(
                    key,
                    ids.flatMap((id, order) => {
                        const mural = byId.get(id)
                        return mural ? [{ ...mural, order }] : []
                    }),
                )
            }
            return { previous }
        },
        onError: (error, _ids, context) => {
            if (context?.previous) queryClient.setQueryData(key, context.previous)
            toast.error(apiErrorMessage(error, "Não foi possível reordenar os murais"))
        },
        onSuccess: (murals) => queryClient.setQueryData(key, murals),
    })
}

export function useRoutineMuralRevisions(agentId: string, muralId: string | null) {
    return useQuery({
        queryKey: routineKeys.muralRevisions(muralId ?? ""),
        queryFn: async () => unwrapApi((await api.get<ApiResponse<MuralRevisionDto[]>>(`${base(agentId)}/${muralId}/revisions`)).data),
        enabled: Boolean(muralId),
    })
}

export function useRestoreRoutineMuralRevision(agentId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async ({ muralId, revision }: { muralId: string; revision: number }) => unwrapApi((await api.post<ApiResponse<{ revision: number; layoutRevision: number }>>(`${base(agentId)}/${muralId}/revisions/${revision}/restore`)).data),
        onSuccess: (_result, { muralId, revision }) => {
            toast.success(`Layout voltou à versão ${revision}`)
            void queryClient.invalidateQueries({ queryKey: routineKeys.muralRevisions(muralId) })
            void invalidateLists(queryClient)
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível voltar o layout")),
    })
}

export function isNotFound(error: unknown): boolean {
    return (error as { response?: { status?: number } } | null)?.response?.status === 404
}
