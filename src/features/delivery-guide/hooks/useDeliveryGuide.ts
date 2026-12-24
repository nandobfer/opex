"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { agenticKey } from "@/features/agentic/hooks/useAgentic"
import type { DeliveryGuideDto } from "../types"

/** Guia da entrega da mesa. A chave fica em `agentic`: o `agentic-updated` da mesa já atualiza a consulta. */

export const deliveryGuideKey = (workbenchId: string) => agenticKey("delivery-guide", workbenchId)
const path = (workbenchId: string) => `/agentic/workbenches/${workbenchId}/delivery-guide`

export const useDeliveryGuide = (workbenchId: string) => useQuery({ queryKey: deliveryGuideKey(workbenchId), queryFn: async () => unwrapApi((await api.get<ApiResponse<DeliveryGuideDto>>(path(workbenchId))).data) })

export function useGenerateDeliveryGuide(workbenchId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async () => unwrapApi((await api.post<ApiResponse<DeliveryGuideDto>>(path(workbenchId))).data),
        onSuccess: (guide) => queryClient.setQueryData(deliveryGuideKey(workbenchId), guide),
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível gerar o guia")),
    })
}
