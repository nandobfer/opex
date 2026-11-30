"use client"

import { useCallback, useMemo } from "react"
import { api, unwrapApi } from "@/lib/api"
import { createChatUploads, uploadsBlockReason, type ChatUploadItem } from "@/hooks/useChatUploads"
import type { ChatFileDto, ChatFileReservationDto } from "@/lib/chat-files/kind"
import type { ApiResponse } from "@/lib/types/api"
import { BOOTSTRAP_FILES_LIMITS, BOOTSTRAP_FILES_SCOPE } from "../files"

/**
 * Arquivos de referência da etapa 1 (OPE-231): a mesma fila de envio do chat e da mesa (reserva → PUT
 * direto no Storage S3 → confirmação), sem teto de quantidade (D2). O provider fica na página nova.
 */
const bootstrapUploads = createChatUploads(
    {
        reserve: async (_scope, input, signal) => unwrapApi((await api.post<ApiResponse<ChatFileReservationDto>>("/project-bootstraps/files", input, { signal })).data),
        complete: async (id, signal) => unwrapApi((await api.post<ApiResponse<ChatFileDto>>(`/project-bootstraps/files/${id}/complete`, {}, { signal })).data),
        remove: (id) => api.delete(`/project-bootstraps/files/${id}`),
    },
    "ProjectBootstrap",
)

export const ProjectBootstrapUploadsProvider = bootstrapUploads.Provider

export interface BootstrapFilesField {
    items: ChatUploadItem[]
    onFiles: (files: File[]) => void
    onRetry: (localId: string) => void
    onRemove: (localId: string) => void
    /** Ids dos arquivos confirmados, para o corpo do envio da etapa 1. */
    fileIds: string[]
    /** Envio em andamento ou com erro bloqueia o envio da etapa 1 (`null` = pode enviar). */
    blockReason: string | null
    /** Tira da fila os arquivos que foram com o bootstrap. */
    clearSent: () => void
}

export function useBootstrapFiles(): BootstrapFilesField {
    const uploads = bootstrapUploads.useScope(BOOTSTRAP_FILES_SCOPE)
    const { enqueue, clearSent, ready } = uploads
    const onFiles = useCallback((files: File[]) => enqueue(BOOTSTRAP_FILES_SCOPE, files, BOOTSTRAP_FILES_LIMITS), [enqueue])
    const fileIds = useMemo(() => ready.flatMap((item) => (item.uploaded ? [item.uploaded.id] : [])), [ready])
    const clear = useCallback(() => clearSent(ready.map((item) => item.localId)), [clearSent, ready])
    return { items: uploads.items, onFiles, onRetry: uploads.retry, onRemove: uploads.remove, fileIds, blockReason: uploadsBlockReason(uploads), clearSent: clear }
}
