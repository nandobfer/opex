"use client"

import { useQuery } from "@tanstack/react-query"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { EPICS_QUERY_KEY } from "../constants"
import type { EpicMetricsDto } from "../execution/types"

export const epicMetricsKey = (id: string) => [EPICS_QUERY_KEY, "metrics", id] as const

export function useEpicMetrics(id: string, enabled = true) {
    return useQuery({
        queryKey: epicMetricsKey(id),
        queryFn: async () => unwrapApi((await api.get<ApiResponse<EpicMetricsDto>>(`/epics/${id}/metrics`)).data),
        enabled,
        staleTime: 30_000,
    })
}
