"use client"

import axios from "axios"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { ExportedCredential, OpencodeExportDto, OpencodeImportItemDto, OpencodeImportResultDto } from "../types"
import { OPENCODE_ACCOUNTS_QUERY_KEY } from "./useOpencodeAccounts"

/** Exportar / Importar das contas do OpenCode (OPE-237). Nada fica em cache: o JSON tem segredos. */

const BASE = "/ai/providers/opencode/accounts"
const MODELS_QUERY_KEY = ["ai", "models", "opencode"] as const

/** JSON do `opencode auth export`, buscado só quando o dono abre o Exportar. */
export const useExportOpencodeAccounts = () =>
    useMutation({
        mutationFn: async () => unwrapApi((await api.post<ApiResponse<OpencodeExportDto>>(`${BASE}/export`)).data),
    })

/** Situação de cada conta do arquivo, sem gravar. */
export const usePreviewOpencodeImport = () =>
    useMutation({
        mutationFn: async (entries: ExportedCredential[]) => unwrapApi((await api.post<ApiResponse<OpencodeImportItemDto[]>>(`${BASE}/import/preview`, { entries })).data),
    })

/** Grava as contas (sem as removidas); ao terminar, mesmo com falhas parciais, a lista da aba é relida. */
export function useImportOpencodeAccounts() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async ({ entries, renew }: { entries: ExportedCredential[]; renew: string[] }) => unwrapApi((await api.post<ApiResponse<OpencodeImportResultDto>>(`${BASE}/import`, { entries, renew })).data),
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: OPENCODE_ACCOUNTS_QUERY_KEY })
            void queryClient.invalidateQueries({ queryKey: MODELS_QUERY_KEY })
        },
    })
}

/** Resultado parcial de uma importação com falhas (502 `OPENCODE_IMPORT_FAILED`), quando houver. */
export function importFailureResult(error: unknown): OpencodeImportResultDto | null {
    if (!axios.isAxiosError(error)) return null
    const data = error.response?.data as { code?: string; details?: OpencodeImportResultDto } | undefined
    return data?.code === "OPENCODE_IMPORT_FAILED" && data.details && Array.isArray(data.details.failed) ? data.details : null
}
