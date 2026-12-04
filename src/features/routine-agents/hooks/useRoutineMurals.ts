"use client"

import { useQuery } from "@tanstack/react-query"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { MuralDataDto, MuralDetailDto, MuralSummaryDto } from "../murals/types"
import type { MuralPatchOp } from "../murals/patch"
import { routineKeys } from "./keys"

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

export function isNotFound(error: unknown): boolean {
    return (error as { response?: { status?: number } } | null)?.response?.status === 404
}
