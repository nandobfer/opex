"use client"

import axios from "axios"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { RoutineAgentsFile, RoutineExportDto, RoutineImportBody, RoutineImportPreviewDto, RoutineImportResultDto } from "../transfer"
import { routineKeys } from "./keys"

/**
 * Exportar / Importar dos agentes rotineiros em JSON (OPE-257). A chave do Exportar fica fora de `routineKeys.all`: o
 * tempo real dos agentes não refaz a exportação (cada leitura é auditada) e nada fica em cache depois de fechar.
 */

export const routineExportKey = (ids: readonly string[]) => ["routine-agents-export", [...ids].sort().join(",")] as const

/** JSON dos agentes escolhidos; trocar a escolha mantém o JSON anterior visível até o novo chegar. */
export function useRoutineAgentsExport(ids: readonly string[], enabled: boolean) {
    return useQuery({
        queryKey: routineExportKey(ids),
        queryFn: async () => unwrapApi((await api.post<ApiResponse<RoutineExportDto>>("/routine-agents/export", { ids })).data),
        enabled: enabled && ids.length > 0,
        gcTime: 0,
        staleTime: Infinity,
        retry: false,
        placeholderData: keepPreviousData,
    })
}

/** Situação, nome final e avisos de cada agente do arquivo, sem gravar. */
export const usePreviewRoutineImport = () =>
    useMutation({
        mutationFn: async (file: RoutineAgentsFile) => unwrapApi((await api.post<ApiResponse<RoutineImportPreviewDto>>("/routine-agents/import/preview", file)).data),
    })

/** Cria os agentes marcados; ao terminar, mesmo com falha parcial, a lista é relida. */
export function useImportRoutineAgents() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (body: RoutineImportBody) => unwrapApi((await api.post<ApiResponse<RoutineImportResultDto>>("/routine-agents/import", body)).data),
        onSettled: () => void queryClient.invalidateQueries({ queryKey: routineKeys.all }),
    })
}

/** Código do erro da API (`ROUTINE_IMPORT_NAMES_CHANGED`, `ROUTINE_IMPORT_PARTIAL`…). */
export function importErrorCode(error: unknown): string | null {
    if (!axios.isAxiosError(error)) return null
    const data = error.response?.data as { code?: string } | undefined
    return data?.code ?? null
}

/** Resultado parcial de uma importação com falhas (409 `ROUTINE_IMPORT_PARTIAL`), quando houver. */
export function importPartialResult(error: unknown): RoutineImportResultDto | null {
    if (!axios.isAxiosError(error)) return null
    const data = error.response?.data as { code?: string; details?: RoutineImportResultDto } | undefined
    return data?.code === "ROUTINE_IMPORT_PARTIAL" && data.details && Array.isArray(data.details.failed) ? data.details : null
}
